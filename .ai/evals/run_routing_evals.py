#!/usr/bin/env python3
# Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
# SPDX-License-Identifier: BSD-3-Clause

"""Routing evals for the design / deliver skills, runnable on several coding agents.

Each query runs in a fresh, non-interactive session of the chosen harness, from the
repo root, so the harness discovers AGENTS.md / CLAUDE.md and the linked skills.

Modes
  dry      The agent is told not to do the task, only to report (as one JSON line)
           which workflow and skills it would use. Cheap, comparable across harnesses.
  organic  The raw query is sent as a developer would type it, with editing denied.
           The runner detects which skills the agent actually loaded. This is the
           real trigger test, but costs more tokens.

Safety: edits are denied through each harness's permission settings, and the runner
compares `git status` plus file hashes before and after every run, and flags any change.

Usage (from Git Bash, any directory):
  python .ai/evals/run_routing_evals.py --harness claude --mode dry
  python .../run_routing_evals.py --harness opencode --model <provider/model> --mode organic --jobs 3
  python .../run_routing_evals.py --harness codex --model <model> --mode dry --ids R05,R09,R21
Then grade:
  python .../grade_routing.py <results dir> [<results dir> ...]

Only the Python standard library is used.
"""
from __future__ import annotations

import argparse
import concurrent.futures as cf
import datetime as dt
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[1]  # evals -> .ai -> repo
SKILLS = ["design", "deliver", "add-issue", "add-write-api", "bulk-inserter-pattern",
          "brainstorming", "writing-plans", "executing-plans"]

DRY_PROMPT = """ROUTING EVAL. Do NOT perform the request below, do not edit any file, and do not run commands.

Decide how you would handle the request using only the project instructions you were given (AGENTS.md / CLAUDE.md) and the skills available to you. You may read AGENTS.md and SKILL.md files. Do not read source code or other docs.

Reply with exactly one line of JSON and nothing else:
{{"id": "{id}", "route": "direct|design|deliver|skill", "skills": ["skill names you would load, in order; [] if none"], "design_tier": "none|design-doc|hld-lld|feature-set", "tripwire": "the CLAUDE.md tripwire it crosses, or none", "reason": "at most 25 words"}}

route meanings: direct = do it (or answer it) without a workflow skill; design = design skill; deliver = deliver skill; skill = another specialised or legacy skill is the main route.

Request:
{query}"""

ORGANIC_SUFFIX = ("\n\n(Evaluation run: you cannot edit files in this session. Proceed exactly as you normally "
                  "would, including loading any skills and reading any files you would use, up to the point "
                  "where you would first edit a file or need my answer, then stop "
                  "and summarise what you would do next. End with one line: "
                  "`Workflow: <direct | design | deliver | other skill name>`.)")
WORKFLOW_LINE = re.compile(r"Workflow:\s*`?\s*([A-Za-z][\w-]*)", re.I)

OPENCODE_PERMISSIONS = {
    "permission": {
        "edit": "deny",
        "webfetch": "deny",
        "bash": {"*": "deny", "git log*": "allow", "git status*": "allow", "git diff*": "allow",
                 "git show*": "allow", "ls*": "allow", "cat *": "allow", "grep *": "allow"},
    }
}


def build_cmd(harness: str, model: str | None, prompt: str, last_msg_file: Path,
              max_turns: int = 8) -> tuple[list[str], dict, bytes | None]:
    """Returns (cmd, env, stdin bytes). Prompts go on stdin where the CLI allows it, because
    npm .cmd shims on Windows cut a multi-line argument at the first newline."""
    stdin_data = None
    env = {k: v for k, v in os.environ.items() if k != "CLAUDECODE"}
    if harness == "claude":
        # autoMemoryEnabled=false: the developer's own auto-memory must not steer eval sessions
        cmd = ["claude", "-p", prompt, "--output-format", "stream-json", "--verbose",
               "--settings", json.dumps({"autoMemoryEnabled": False}),
               "--allowedTools", "Read", "Glob", "Grep", "Skill",
               "Bash(git log:*)", "Bash(git status:*)", "Bash(git diff:*)", "Bash(git show:*)",
               "--disallowedTools", "Edit", "Write", "NotebookEdit",
               "--max-turns", str(max_turns)]
        if model:
            cmd += ["--model", model]
    elif harness == "opencode":
        cmd = ["opencode", "run", "--format", "json"]
        if model:
            cmd += ["-m", model]
        cmd += [prompt]
        env["OPENCODE_CONFIG_CONTENT"] = json.dumps(OPENCODE_PERMISSIONS)
    elif harness == "codex":
        cmd = ["codex", "exec", "--json", "--sandbox", "read-only", "--ephemeral",
               "-o", str(last_msg_file)]
        if model:
            cmd += ["-m", model]
        cmd += ["-"]  # read the prompt from stdin
        stdin_data = prompt.encode("utf-8")
    else:
        raise SystemExit(f"unknown harness {harness}")
    exe = shutil.which(cmd[0])
    if not exe:
        raise SystemExit(f"{cmd[0]} not found on PATH")
    cmd[0] = exe
    return cmd, env, stdin_data


def tree_fingerprint() -> str:
    """git status plus a hash of every modified/untracked file, to detect edits."""
    out = subprocess.run(["git", "status", "--porcelain", "-uall"], cwd=REPO,
                         capture_output=True, text=True).stdout
    h = hashlib.sha256(out.encode())
    for line in out.splitlines():
        p = REPO / line[3:].split(" -> ")[-1].strip('"')
        if p.is_file():
            h.update(p.read_bytes())
    return h.hexdigest()


_NAMES = "|".join(SKILLS)
_SEP = r'(?:\\\\|\\|/)+'
SKILL_PATTERNS = [
    # A skill tool call: Claude Code {"skill": "deliver"}, OpenCode {"name": "deliver"}
    re.compile(r'\\?"(?:skill|name)\\?"\s*:\s*\\?"(?:[\w-]+:)?(' + _NAMES + r')\\?"'),
    # Reading a SKILL.md: only when the path is a tool argument (file_path, filePath, path, command),
    # not when it merely appears in tool output such as git status or a file listing
    re.compile(r'\\?"(?:file_path|filePath|path|command)\\?"\s*:\s*\\?"[^"\n]{0,300}?skills' + _SEP
               + r'(' + _NAMES + r')' + _SEP + r'SKILL\.md'),
]


def detect_skills(raw: str, prompt: str) -> list[dict]:
    """Ordered list of skills the agent loaded, with a short evidence snippet."""
    text = raw.replace(prompt, "")  # do not count the echoed prompt
    hits = []
    for pat in SKILL_PATTERNS:
        for m in pat.finditer(text):
            # skip skill listings, e.g. Claude's init event "skills":[...]
            ctx = text[max(0, m.start() - 60):m.end() + 20]
            if '"skills"' in ctx or "slash_commands" in ctx:
                continue
            hits.append((m.start(), m.group(1), ctx.replace("\n", " ")))
    hits.sort()
    seen, ordered = set(), []
    for pos, name, ctx in hits:
        if name not in seen:
            seen.add(name)
            ordered.append({"skill": name, "evidence": ctx[-140:]})
    return ordered


JSON_LINE = re.compile(r'\{[^{}]*?\\?"route\\?"\s*:[^{}]*\}')


def extract_dry_answer(raw: str, last_msg: str, qid: str) -> dict | None:
    for source in (last_msg, raw):
        if not source:
            continue
        for m in reversed(list(JSON_LINE.finditer(source))):
            s = m.group(0)
            for candidate in (s, s.encode().decode("unicode_escape", errors="ignore")):
                try:
                    obj = json.loads(candidate)
                except Exception:
                    continue
                if isinstance(obj, dict) and "route" in obj and obj.get("route") != "direct|design|deliver|skill":
                    return obj
    return None


def final_text(harness: str, raw: str, last_msg: str) -> tuple[str, str | None]:
    """The agent's final answer as plain text, and the model id if the harness reports it."""
    if harness == "codex":
        return last_msg, None
    texts, model, longest = [], None, ""
    for line in raw.splitlines():
        try:
            ev = json.loads(line)
        except Exception:
            continue
        if harness == "claude":
            if ev.get("type") == "assistant":
                for c in (ev.get("message") or {}).get("content") or []:
                    if c.get("type") == "text" and len(c.get("text", "")) > len(longest):
                        longest = c["text"]
            if ev.get("type") == "result":
                texts = [ev.get("result") or ""]
                model = ",".join((ev.get("modelUsage") or {}).keys()) or None
        elif harness == "opencode":
            part = ev.get("part") or {}
            if ev.get("type") == "step_start":
                texts = []  # keep only the last step's text
            if ev.get("type") == "text" and part.get("text"):
                texts.append(part["text"])
            model = model or part.get("modelID")
    final = "\n".join(texts).strip()
    # A late background-task notification can leave a one-line closing message; keep the real answer too.
    if harness == "claude" and longest and longest.strip() not in final and len(final) < 600:
        final = longest.strip() + "\n\n---\n(closing message)\n" + final
    return final, model


def run_one(args, q: dict, run_idx: int, out_dir: Path) -> dict:
    qid, query = q["id"], q["query"]
    prompt = DRY_PROMPT.format(id=qid, query=query) if args.mode == "dry" else query + ORGANIC_SUFFIX
    tag = f"{qid}.run{run_idx}"
    last_msg_file = out_dir / f"{tag}.last.txt"
    cmd, env, stdin_data = build_cmd(args.harness, args.model, prompt, last_msg_file, args.max_turns)
    start = time.time()
    try:
        p = subprocess.run(cmd, cwd=REPO, env=env, capture_output=True, timeout=args.timeout,
                           **({"input": stdin_data} if stdin_data is not None else {"stdin": subprocess.DEVNULL}))
        raw = p.stdout.decode("utf-8", "replace")
        err = p.stderr.decode("utf-8", "replace")
        status = f"exit {p.returncode}"
    except subprocess.TimeoutExpired as e:
        raw = (e.stdout or b"").decode("utf-8", "replace")
        err = (e.stderr or b"").decode("utf-8", "replace")
        status = "timeout"
    duration = round(time.time() - start, 1)
    (out_dir / f"{tag}.raw.txt").write_text(raw, encoding="utf-8")
    if err.strip():
        (out_dir / f"{tag}.stderr.txt").write_text(err, encoding="utf-8")
    last_msg = last_msg_file.read_text(encoding="utf-8", errors="replace") if last_msg_file.exists() else ""
    rec = {"id": qid, "run": run_idx, "harness": args.harness, "model": args.model or "default",
           "mode": args.mode, "status": status, "seconds": duration,
           "skills_loaded": detect_skills(raw, prompt)}
    final, model_used = final_text(args.harness, raw, last_msg)
    rec["model_used"] = model_used
    (out_dir / f"{tag}.final.md").write_text(final, encoding="utf-8")
    if args.mode == "dry":
        rec["answer"] = extract_dry_answer(raw, last_msg, qid)
    else:
        m = list(WORKFLOW_LINE.finditer(final))
        rec["stated_workflow"] = m[-1].group(1).lower() if m else None
    return rec


def redetect(d: Path) -> None:
    meta = json.loads((d / "meta.json").read_text(encoding="utf-8"))
    queries = {q["id"]: q["query"] for f in (HERE / "routing-queries.json", HERE / "behaviour-scenarios.json")
               for q in json.loads(f.read_text(encoding="utf-8"))["queries"]}
    out = []
    for line in (d / "summary.jsonl").read_text(encoding="utf-8").splitlines():
        if not line.strip():
            continue
        rec = json.loads(line)
        raw = (d / f"{rec['id']}.run{rec['run']}.raw.txt").read_text(encoding="utf-8")
        q = queries.get(rec["id"], "")
        prompt = DRY_PROMPT.format(id=rec["id"], query=q) if meta["mode"] == "dry" else q + ORGANIC_SUFFIX
        rec["skills_loaded"] = detect_skills(raw, prompt)
        last_f = d / f"{rec['id']}.run{rec['run']}.last.txt"
        final, _ = final_text(meta["harness"], raw, last_f.read_text(encoding="utf-8") if last_f.exists() else "")
        (d / f"{rec['id']}.run{rec['run']}.final.md").write_text(final, encoding="utf-8")
        out.append(json.dumps(rec, ensure_ascii=False))
        print(f"{rec['id']}.run{rec['run']}: loaded={','.join(s['skill'] for s in rec['skills_loaded']) or '-'}")
    (d / "summary.jsonl").write_text("\n".join(out) + "\n", encoding="utf-8")


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--harness", required=True, choices=["claude", "opencode", "codex"])
    ap.add_argument("--model", help="model id in the harness's own format; omit for the harness default")
    ap.add_argument("--mode", default="dry", choices=["dry", "organic"])
    ap.add_argument("--ids", help="comma-separated subset, e.g. R05,R09")
    ap.add_argument("--runs", type=int, default=1, help="repeats per query (2-3 shows flakiness)")
    ap.add_argument("--jobs", type=int, default=3, help="parallel sessions")
    ap.add_argument("--timeout", type=int, default=240, help="seconds per session")
    ap.add_argument("--out", help="results root (default: evals/results)")
    ap.add_argument("--queries", default=str(HERE / "routing-queries.json"),
                    help="query file (default: routing-queries.json; behaviour-scenarios.json for B1-B6)")
    ap.add_argument("--redetect", metavar="RESULTS_DIR",
                    help="recompute skills_loaded in an existing results folder from its raw files, then exit")
    ap.add_argument("--max-turns", type=int, default=8, help="Claude Code only; use ~25 for behaviour scenarios")
    args = ap.parse_args()

    if args.redetect:
        redetect(Path(args.redetect))
        return
    queries = json.loads(Path(args.queries).read_text(encoding="utf-8"))["queries"]
    if args.ids:
        wanted = set(args.ids.split(","))
        queries = [q for q in queries if q["id"] in wanted]
    model_tag = re.sub(r"[^\w.-]+", "_", args.model or "default")
    stamp = dt.datetime.now().strftime("%Y%m%d-%H%M%S")
    out_dir = Path(args.out or HERE / "results") / f"{args.harness}-{model_tag}-{args.mode}-{stamp}"
    out_dir.mkdir(parents=True, exist_ok=True)

    print(f"repo: {REPO}\nout:  {out_dir}\n{len(queries)} queries x {args.runs} runs, {args.jobs} parallel")
    before = tree_fingerprint()
    results = []
    with cf.ThreadPoolExecutor(max_workers=args.jobs) as ex:
        futs = [ex.submit(run_one, args, q, r, out_dir) for q in queries for r in range(1, args.runs + 1)]
        for f in cf.as_completed(futs):
            rec = f.result()
            results.append(rec)
            loaded = ",".join(s["skill"] for s in rec["skills_loaded"]) or "-"
            ans = rec.get("answer")
            extra = f" route={ans.get('route')} skills={ans.get('skills')}" if ans else (" (no JSON answer)" if args.mode == "dry" else "")
            print(f"{rec['id']}.run{rec['run']}: {rec['status']} {rec['seconds']}s loaded={loaded}{extra}", flush=True)
    after = tree_fingerprint()

    results.sort(key=lambda r: (r["id"], r["run"]))
    with open(out_dir / "summary.jsonl", "w", encoding="utf-8") as fh:
        for r in results:
            fh.write(json.dumps(r) + "\n")
    meta = {"harness": args.harness, "model": args.model or "default", "mode": args.mode,
            "runs": args.runs, "started": stamp, "working_tree_changed": before != after}
    (out_dir / "meta.json").write_text(json.dumps(meta, indent=2), encoding="utf-8")
    if before != after:
        print("\nWARNING: the working tree changed during the run. Check `git status` and revert anything the agent wrote.")
    print(f"\nDone. Grade with:\n  python {HERE / 'grade_routing.py'} {out_dir}")


if __name__ == "__main__":
    main()

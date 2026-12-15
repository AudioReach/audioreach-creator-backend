#!/usr/bin/env python3
# Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
# SPDX-License-Identifier: BSD-3-Clause

"""Grade routing eval results against expected-routes.json.

  python grade_routing.py <results dir> [<results dir> ...]

Prints a per-query table (one column per results dir) and a summary per dir.
Writes grading.json into each results dir.

Scoring
  dry:     pass if the declared route matches the expected route (or an accepted
           alternative), and, for skill routes, the first declared skill matches.
  organic: pass if the first workflow skill actually loaded matches the expected one.
           A second score, "stated", grades the `Workflow:` line the agent ends with
           (the route it says it is following), the same way as dry mode.
           For expected "direct", pass if no design/deliver/legacy skill was loaded
           (loading add-issue etc. for reference is tolerated).
           Any route fails if a legacy skill loads that the request does not expect.
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
LEGACY = {"brainstorming", "writing-plans", "executing-plans"}
WORKFLOW = {"design", "deliver"} | LEGACY
ROUTE_OF = {"design": "design", "deliver": "deliver"}


def accepted(exp: dict) -> tuple[set[str], set[str]]:
    skills = set(exp.get("skills", [])) | set(exp.get("accept", []))
    routes = {exp["route"]} | {ROUTE_OF.get(s, "skill") for s in exp.get("accept", [])}
    if exp["route"] == "direct" and exp.get("accept"):
        routes |= {ROUTE_OF.get(s, "skill") for s in exp["accept"]}
    return routes, skills


def grade(rec: dict, exp: dict) -> tuple[bool, str]:
    routes, skills = accepted(exp)
    if rec["mode"] == "dry":
        ans = rec.get("answer")
        if not ans:
            return False, "no JSON answer"
        route = str(ans.get("route", "")).lower()
        first = (ans.get("skills") or [None])[0]
        if route == "skill" and first in ("design", "deliver"):
            route = first  # "skill" + a workflow skill is that workflow; only the label differs
        ok = route in routes
        if ok and route == "skill":
            ok = first in skills
        return ok, f"{route}:{first or '-'}"
    loaded = [s["skill"] for s in rec["skills_loaded"]]
    wf = [s for s in loaded if s in WORKFLOW or s in exp.get("skills", []) or s in exp.get("accept", [])]
    if exp["route"] == "direct":
        bad = [s for s in loaded if s in WORKFLOW and s not in exp.get("accept", [])]
        return (not bad), ("none" if not loaded else ",".join(loaded))
    first = wf[0] if wf else None
    # Legacy skills must not load unless this request expects or accepts them.
    # A legacy request may continue the chain (brainstorming -> writing-plans).
    stray = [] if skills & LEGACY else [s for s in loaded if s in LEGACY]
    return first in skills and not stray, ",".join(loaded) or "none"


def grade_stated(rec: dict, exp: dict) -> bool | None:
    w = rec.get("stated_workflow")
    if not w:
        return None
    route = w if w in ("direct", "design", "deliver") else "skill"
    return grade({"mode": "dry", "answer": {"route": route, "skills": [w] if route != "direct" else []}}, exp)[0]


def main() -> None:
    dirs = [Path(d) for d in sys.argv[1:]]
    if not dirs or any(a in ("-h", "--help") for a in sys.argv[1:]):
        raise SystemExit(__doc__)
    for d in dirs:
        if not (d / "meta.json").is_file():
            raise SystemExit(f"{d} is not a results run folder (no meta.json). Pass the timestamped folder the runner printed.")
    expected = json.loads((HERE / "expected-routes.json").read_text(encoding="utf-8"))["expected"]
    table: dict[str, list[str]] = {qid: [] for qid in expected}
    headers = []
    for d in dirs:
        meta = json.loads((d / "meta.json").read_text(encoding="utf-8"))
        headers.append(f"{meta['harness']}/{meta['model']}/{meta['mode']}")
        recs = [json.loads(l) for l in (d / "summary.jsonl").read_text(encoding="utf-8").splitlines() if l.strip()]
        by_id: dict[str, list[dict]] = {}
        for r in recs:
            by_id.setdefault(r["id"], []).append(r)
        graded, passes, total, stated_pass, stated_n = [], 0, 0, 0, 0
        fp = {"over_design": [], "missed_design": [], "missed_deliver": [], "other": []}
        for qid, exp in expected.items():
            runs = by_id.get(qid, [])
            if not runs:
                table[qid].append("")
                continue
            cells = []
            for r in runs:
                ok, got = grade(r, exp)
                passes += ok
                total += 1
                st = grade_stated(r, exp) if r["mode"] == "organic" else None
                if st is not None:
                    stated_n += 1
                    stated_pass += st
                    got += f" [stated {r['stated_workflow']}: {'ok' if st else 'X'}]"
                cells.append(("PASS " if ok else "FAIL ") + got)
                graded.append({"id": qid, "run": r["run"], "passed": ok, "got": got, "expected": exp["route"],
                               "expected_skills": exp.get("skills", []), "why": exp["why"]})
                if not ok:
                    if exp["route"] != "design" and "design" in got:
                        fp["over_design"].append(qid)
                    elif exp["route"] == "design":
                        fp["missed_design"].append(qid)
                    elif exp["route"] == "deliver":
                        fp["missed_deliver"].append(qid)
                    else:
                        fp["other"].append(qid)
            table[qid].append(" | ".join(cells))
        summary = {"config": headers[-1], "passed": passes, "total": total,
                   "pass_rate": round(passes / total, 3) if total else None, "failures": fp,
                   "working_tree_changed": meta.get("working_tree_changed"),
                   "stated_passed": stated_pass if stated_n else None, "stated_total": stated_n or None}
        (d / "grading.json").write_text(json.dumps({"summary": summary, "results": graded}, indent=2), encoding="utf-8")
        print(f"== {headers[-1]}: {passes}/{total} passed (skill loaded)"
              + (f", {stated_pass}/{stated_n} stated route ok" if stated_n else "")
              + f"  failures={ {k: v for k, v in fp.items() if v} }"
              + ("  [WORKING TREE CHANGED]" if meta.get("working_tree_changed") else ""))
    print()
    w = max(len(h) for h in headers) + 2
    if any("[stated" in c for cs in table.values() for c in cs):
        w = max(w, 60)
    print(f"{'id':5} {'expected':9} " + "".join(h.ljust(w) for h in headers))
    for qid, cells in table.items():
        if any(cells):
            print(f"{qid:5} {expected[qid]['route']:9} " + "".join(c[: w - 1].ljust(w) for c in cells))


if __name__ == "__main__":
    main()

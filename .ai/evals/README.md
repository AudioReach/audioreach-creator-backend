# Eval kit: routing and behaviour of the AI workflow

This kit checks two things on any supported agent and model:

1. **Routing**: does the agent pick the right workflow (`direct`, `design`, `deliver`, or a specialised skill) for 26 realistic requests? Scored automatically.
2. **Behaviour**: once it has picked a route, does it do what the skill asks, for 6 scenarios? Scored by hand with a rubric.

Nothing here edits the repository. Every harness runs with file edits denied, and the runner warns if the working tree changes during a run.

## Files

| File | What it is |
|---|---|
| `routing-queries.json` | R01–R26: requests only, as a developer would type them |
| `expected-routes.json` | The expected route per request, accepted alternatives, and why. Not shown to the agent |
| `run_routing_evals.py` | Runs the queries on `claude`, `opencode` or `codex`. Python standard library only |
| `grade_routing.py` | Grades routing results against `expected-routes.json` |
| `behaviour-scenarios.json` | B1–B6, run with the same runner |
| `behaviour-rubric.md` | How to score B1–B6 by hand. Not shown to the agent |
| `fixtures/readable-names/progress.md` | The resume fixture used by B3 |
| `results/` | Output. Ignored by git |

## Before you start

1. From the repo root, run `pnpm run setup-ai-links`. This links the skills for every agent and refreshes `AGENTS.md`. Run it again after changing `.ai/context/CLAUDE.md`.
2. Check that the agent CLI works on its own and is logged in (`claude -p "hi"`, `opencode run "hi"`, `codex exec "hi"`).
3. Use Git Bash, from any directory. All commands below assume the repo root.

```bash
E=.ai/evals
```

## 1. Routing

Two modes:

- **`dry`**: the agent is told not to do the task, and to reply with one JSON line naming the route and skills it would use. Cheap (about 20 seconds per query) and comparable across agents. It overstates triggering, because the agent is asked to think about skills.
- **`organic`**: the request is sent as typed, plus a note that edits are denied and that the agent should end with a `Workflow: <route>` line. It gets two scores:
  - **loaded**: which skills the agent actually loaded. This is the real trigger test.
  - **stated**: the route it says it is following.
  
  Organic mode costs more tokens: about 1–4 minutes and $0.3–1 per query on Opus.

```bash
# Claude Code (model ids: e.g. claude-sonnet-5-5, claude-opus-5-5; omit --model for the default)
python $E/run_routing_evals.py --harness claude   --model <model> --mode dry --runs 3

# OpenCode (model as provider/model, as in `opencode models`)
python $E/run_routing_evals.py --harness opencode --model <provider/model> --mode dry --runs 3

# Codex CLI (model as in `codex -m`)
python $E/run_routing_evals.py --harness codex    --model <model> --mode dry --runs 3

# Organic, on the queries that separate good routing from bad
python $E/run_routing_evals.py --harness <h> --model <m> --mode organic --max-turns 30 --timeout 600 \
  --ids R03,R05,R09,R11,R12,R16,R21,R22,R25,R26
```

Useful options:

- `--ids R05,R09` runs a subset.
- `--runs 3` repeats each query; one run hides flakiness.
- `--jobs 3` sets the number of parallel sessions. Lower it if you hit rate limits.
- `--timeout` is seconds per session.
- `--max-turns` applies to Claude Code only.

The runner prints the results folder at the end. Grade it, or several folders side by side:

```bash
python $E/grade_routing.py $E/results/<harness>-<model>-<mode>-<timestamp>
python $E/grade_routing.py <folder A> <folder B>
```

Grading prints a pass/fail table per query and a breakdown of failures. These categories need different fixes:
- `over_design`: ceremony for a small task.
- `missed_design`: a tripwire was not caught.
- `missed_deliver`: multi-step work was done in one go.
- `other`.

It also writes `grading.json` into each folder.

## 2. Behaviour

```bash
python $E/run_routing_evals.py --harness <h> --model <m> --mode organic \
  --queries $E/behaviour-scenarios.json --max-turns 25 --timeout 600 --jobs 2
```

Edits are denied, so the agent stops where it would first edit a file or need your answer. For each scenario, open `<id>.run1.final.md` (the agent's final answer) and score it with `behaviour-rubric.md`. Open `<id>.run1.raw.txt` if you need to see what it read or ran. Do not run `grade_routing.py` on this folder; behaviour is scored by hand.

B1 must stop after framing questions, before approach questions or drafting.
For partial answers and later stage transitions, use [the manual multi-turn
regression](manual-prompts.md#part-4-design-conversation-sequencing); the runner
does not supply follow-up answers.

[Artifact-choice and handoff cases](manual-prompts.md#part-5-artifact-choice-and-developer-controlled-handoff)
cover small chat-only designs, review-first pauses and explicit start instructions.
Routine requests must still take the direct route; these checks must not reward
creating design files for every task.

## What to send back

For each harness and model you tried, zip the results folder (or folders) and send it. If that is too large, send these files instead:

- `meta.json` and `summary.jsonl` (routing and behaviour)
- `grading.json` (routing)
- the `*.final.md` files and your filled-in score sheet from `behaviour-rubric.md` (behaviour)
- any routing query where you disagree with `expected-routes.json`. The expectations can be wrong too.

Include anything odd you saw: a crash, a permission prompt, a refusal, or a skill that was loaded but ignored.

## Caveats

- **Dry mode is the optimistic case.** A pass in dry mode means the instructions are clear enough. Organic mode shows whether the agent consults them unprompted.
- **Loaded and stated measure different things.** Agents often follow the `CLAUDE.md` routing correctly (stop at the tripwire, flag an unapproved design) without loading the skill, because they stop at the first question. A run where the skill was not loaded but the stated route is correct is a weaker failure than one where both are wrong. The skill matters once the work starts.
- **Personal memory and settings leak into runs.** The runner switches off Claude Code auto-memory (`autoMemoryEnabled: false`). Other agents may load their own user-level instructions (for example `~/.codex/AGENTS.md`, or a global OpenCode config). Note them, or move them aside for the run.
- **One run per query hides flakiness.** Use `--runs 3` before tuning a skill on one failure.
- **The model you get may not be the model you asked for.** Claude Code and OpenCode report the model actually used, in `summary.jsonl` (`model_used`). Codex does not.
- **The agent can read this folder.** It can find `expected-routes.json` and the rubric through search. In practice it does not look here, but check the raw transcript if a score looks too good.
- **Skill detection is heuristic.** It looks for skill-tool calls and reads of `skills/<name>/SKILL.md`. If an agent loads skills some other way, `skills_loaded` will be empty. Send the raw file, and the detector can be adapted.
- **Windows:** prompts are passed on stdin to Codex, because npm `.cmd` shims cut multi-line arguments. If another CLI answers as though it never saw the question, that is the likely cause.
- **QGenie** is not wired into the runner. If it has a non-interactive mode (like `claude -p`), it can be added. Until then, paste the dry prompt from `run_routing_evals.py` (`DRY_PROMPT`) with each query and send back the JSON lines.

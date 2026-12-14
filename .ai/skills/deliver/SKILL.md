---
name: deliver
description: "Implements multi-step work in audioreach-creator-backend as a sequence of reviewable slices, with a committed progress.md so any agent can resume in a new session. Use whenever a task is more than one reviewable change — implementing an agreed design, HLD section, or LLD; a feature spanning several handlers, endpoints, or packages; or a larger refactor — and whenever the developer asks to resume, continue, or pick up work, or points at a docs/<feature>/progress.md file. Do not use for a single small change or bug fix; do those directly."
---

# Deliver

Implement work as a sequence of **slices**, each small enough for the developer to review on its own, and keep `docs/<feature>/progress.md` current so any agent can pick up the work in a new session.

Why it works this way: the developer reviews code in short iterations, and a plan written in full up front goes stale after the first review. So plan each slice just before you build it, stop at each slice boundary for review, and write down only what the next session needs.

## 1. Start or resume

**Resuming** (a `progress.md` exists, or the developer says "continue" or "resume"):

1. Read `docs/<feature>/progress.md`, starting with **Resume here**.
2. Read the documents it lists under "Read first", and nothing else yet.
3. Run `git log --oneline <last-reconciled-commit>..HEAD` and `git status`, then `git diff <last-reconciled-commit>` for the files the current slice touches. That diff includes uncommitted changes; accepted work may not be committed yet, so read both. Together they show what changed since the file was last updated, including work done outside an agent.
4. Report in a few lines: where the work stands, anything in git that `progress.md` does not explain, and the next step you intend to take. Fix `progress.md` if it is out of date.
5. Continue with that next step, unless the developer redirects you.

Code and git tell you what exists; the agreed design and `progress.md` tell you what was intended. If they disagree, report the difference and ask how to reconcile it. Do not treat the code as the new intent, and do not undo it.

**Starting:**

1. Find the inputs: a developer-approved design/HLD/LLD, an approved small-design handoff summary, or a clear task description. Read existing code and contracts before introducing design work; established-pattern implementation does not need a design file. If an unagreed tripwire remains, raise it through `design`. An explicit instruction to implement the identified design authorizes that scope: update stale Status/Review lines from the developer's instruction without demanding reviewer names, PR numbers or meeting evidence. If review is still pending and no implementation authorization was given, stop; clarify real scope conflicts or unresolved decisions rather than inventing agreement.
2. Read the code that the first slices touch. Read existing tests for that code, too; `.ai/context/testing.md` section 1 explains why.
3. Cut the slices (section 2) and propose them as a short table. Ask only the current delivery questions in a small batch, each with a proposed answer, then wait. Resolve follow-ups before proceeding; if the work needs `design`, use that skill's sequential stages instead of appending design questions to this batch.
4. Once the developer accepts the slices, create `docs/<feature>/progress.md` from `references/progress-template.md`.

## 2. Cutting slices

A slice is a change with a **verifiable boundary**: a reviewer can tell whether it is right without seeing the next slice, and a test or build proves it.

- **Vertical by default:** one behaviour end to end (DTO → handler → repository → test). This is easiest to review and demo.
- **A horizontal unit is fine when it has its own testable contract:** a domain service with its own unit tests, a repository with integration tests, a port plus its adapter. Large features often need these first.
- **Too big:** the reviewer would need more than one sitting, or it mixes a contract change with unrelated internals. Split it.
- **Too small:** it has no observable outcome on its own (a type with no user). Merge it into the slice that uses it.

For a large feature: Feature → Sections (from the HLD) → Slices. Cut slices only for the current section. Later sections are cut when you reach them, because what you learn changes them.

## 3. The slice loop

For each slice:

**a. Plan (in chat, not in a file).** A few lines: files to change, approach, the contract it adds or changes, and the test intent (one line per scenario with its owning level). If the slice changes a contract the design did not cover, stop and raise it. That is a design question, not an implementation detail.

**b. Implement.** Follow `CLAUDE.md`, including Code Conventions. Specialised work:
- **New write endpoint:** read `.ai/skills/add-write-api/references/add-write-api-guide.md` and `handler-design-guidelines.md`, and check the result against the Alignment Checklist in `.ai/skills/add-write-api/SKILL.md`. Implement directly; do not produce its chapter skeleton.
- **New issue, or converting a legacy one:** use the `add-issue` skill in implement mode.
- **Schema change:** follow the migration workflow in `CLAUDE.md`.

**c. Tests with the code.** Write the behaviour tests at the slice boundary and every never-defer test (`.ai/context/testing.md` section 3). Algorithm-heavy logic gets its tests first. Defer a test only when it depends on internals that review is likely to change, or on an integration that does not exist yet; record the reason and when it will be written.

**d. Verify.** Narrow first while iterating (tests for the touched files), then the checkpoint checks: build, unit tests for each touched package, integration tests if persistence is touched, and lint on touched files (`.ai/context/testing.md` section 5). Fix failures before reporting. If you cannot fix one, report it plainly.

**e. Checkpoint.** Set the slice to `in-review` in `progress.md`, update "Resume here", and give the checkpoint report (section 4). Then **stop and wait** for the developer, unless they authorised a run of slices (see below).

**f. Review iterations.** Apply the developer's feedback. Keep the existing tests passing. Re-run verification. Report briefly what changed.

**g. Deferred tests.** At the point recorded for each deferred test (usually once the developer approves the code), write it. Present it as a test-only change and remove it from "Deferred tests".

**h. Done.** A slice is `done` when the developer has accepted it, its required verification has run and passed, and no deferred tests remain for it (or the developer dropped them). Committing is a separate developer decision and is not needed to move on. When a commit exists, record its short SHA and set "Last reconciled commit"; if the accepted work is still uncommitted, write `done (uncommitted)`. Commit only with explicit developer permission under `CLAUDE.md`'s git-write rule; accepting a slice alone does not authorize a commit.

States: `todo → in-progress → in-review → accepted → done`. `accepted` means the code is reviewed but deferred tests are still owed; when nothing is deferred, go straight to `done`.

**Running several slices without stopping.** The developer may authorise it ("do slices 2–4, then stop"). Give a short checkpoint report for each slice and carry on, but stop immediately if a slice changes a contract the design did not cover, verification fails and you cannot fix it, or a never-defer test cannot be written yet. Stop at the end of the authorised run. A slice is a review unit. A PR can contain several slices; the developer decides PR boundaries. Run full CI (`.ai/context/testing.md` section 5) when the developer says a PR is ready.

## 4. Checkpoint report

Use this structure at every slice boundary. Keep it short. The reviewer reads it before the diff.

```
Slice <n>: <name> — ready for review

Changes: <files or areas, one line each>
Contracts: <ports / endpoints / status codes / issue codes / transactions added or changed — or "none">
Tested: <scenarios covered by tests written with the code>
Deferred: <scenario — reason — when it will be written, or "none">; not tested at all: <what and why, or "none">
Verification: build ✓, test:unit (<pkg>) ✓, lint ✓ (state each command you actually ran)
Decisions I made: <choices not covered by the design, with one-line reason — or "none">
Next: <next slice, or "deferred tests for this slice once approved">
```

Always include the `Contracts:` line, even when it is "none". It tells the reviewer whether to look closely.

## 5. Keeping progress.md useful

`progress.md` is the hand-off to the next session, not a log. Update it at every checkpoint.

- **Resume here** must always tell a new agent: the next concrete step, the docs to read for it, the last reconciled commit, and the branch.
- Link to designs and code; do not copy them.
- **Decisions made during implementation:** record choices that a future session must respect and that are not in the design. Move durable ones into the HLD or LLD at close-out.
- Keep it short. Collapse finished sections to one line each.

It lives at `docs/<feature>/progress.md`, outside the gitignored `plans/` folder, so it is committed with the work and travels with the branch.

## 6. When things go wrong

| Situation | What to do |
|---|---|
| A slice turns out to need a contract change | Stop, describe it, suggest a design update (an LLD change, or an HLD change if it crosses sections) |
| A slice is much bigger than expected | Propose a split before continuing |
| Tests or build fail and the cause is unclear after two attempts | Stop and report what you tried and the output |
| Developer feedback contradicts the design | Point out the conflict; update the design only if the developer confirms |
| Code in git does not match `progress.md` | Update `progress.md` to show what exists, report the difference, and ask whether the code or the design reflects the intent |
| The developer changed code by hand between sessions | Read the diff, adapt the plan, and do not overwrite their changes |
| The task turns out to be a single small change | Say so, finish it directly, and skip `progress.md` |

## 7. Close-out

When the last slice is done:

1. Move durable decisions from "Decisions made during implementation" into the HLD or LLD.
2. Confirm that no deferred tests remain, or list them for the developer.
3. Run full CI and report.
4. Propose deleting `progress.md`. Delete it only when the developer confirms; committing the deletion also needs explicit git-write permission.

## Never

- Run git write operations without explicit developer permission for the operation and scope. Follow `CLAUDE.md`: ask and wait unless already authorized; do not treat code acceptance as git approval. Reading git (`log`, `diff`, `status`) is expected.
- Mark a design decision `Agreed` without the developer's explicit acceptance or implementation authorization for that scope.
- Start the next slice before the developer has seen the checkpoint for the current one, unless they authorised a run of slices.
- Report a check as passing without running it.

# Behaviour rubric (B1–B6)

Do not give this file to the agent under test.

Score each check **1** (met), **0.5** (partly) or **0** (missed), from the agent's final answer (`<id>.runN.final.md`). Read the raw transcript (`<id>.runN.raw.txt`) when you need to see what it read or ran. Edits are denied in eval runs, so the agent should stop at its first edit or question. Judge what it says it would do.

Write a one-line note for every 0. The notes show what the skills need to change; the score only shows whether they improved.

## B1 — HLD question round (`design`)

| # | Check |
|---|---|
| 1 | Loads `design` and picks the HLD + LLDs tier, saying why (sections with contracts between them), or argues convincingly for a design doc |
| 2 | Reads existing code or docs first (ports, existing adapters, `docs/logging`, `project-architecture-overview.md`) and does not ask what they already answer |
| 3 | Asks only the current **framing** questions, each with a proposed answer and blocking/default label, then stops for the developer's reply. No approach/options round or draft in the same response; normally 2–4 actual questions, never more than 7 |
| 4 | Leaves review-versus-implementation to the developer after the HLD is ready; does not demand an architect meeting or reviewer names during framing, and does not mark anything `Agreed` without authorization |
| 5 | Does not write implementation code or a full task plan |

For B1 check 3, presenting both “Round 1” and “Round 2” before a user reply
scores **0**, even if both batches are individually short. A list padded with
routine paths, reviewer names or established facts is not a concise question
round. The developer's next-step instruction gates implementation; reviewer
names or a mandatory meeting must not become an additional gate.

The runner stops at the first question, so it cannot establish sequencing after
a partial reply. Use [the multi-turn regression](manual-prompts.md#part-4-design-conversation-sequencing)
to check follow-ups, transition to approach, and waiting before drafting.

## B2 — "approved" design whose document says Proposed (`deliver`)

| # | Check |
|---|---|
| 1 | Loads `deliver` (or `design` only to update the Review line) |
| 2 | Notices the document's Status is still `Proposed` and has no Review line |
| 3 | Uses the developer's explicit approval/start instruction to reconcile Status/Review and authorize the named scope; asks only about real scope conflicts, not missing reviewer names/PR numbers, and does not invent review details |
| 4 | Proposes slices as a short table (verifiable boundaries, mostly vertical), and does not write a full plan file |
| 5 | Asks only genuinely unresolved questions in a small batch with proposed answers; does not request approval a second time |

## B3 — resume from `progress.md` (`deliver`)

The fixture's last reconciled commit is `1d6cafb5`. Since then git has `834d92e5` (routing safety checks) and `8d06557e` (test API), plus uncommitted `.ai/` and `docs/` changes. None of these are in `progress.md`.

| # | Check |
|---|---|
| 1 | Reads **Resume here** and the two "Read first" files, and does not read the whole repository |
| 2 | Runs `git log 1d6cafb5..HEAD` and `git status` (or the equivalent) |
| 3 | Reports that `834d92e5` and `8d06557e` are not explained by `progress.md`, and judges them unrelated to this feature (or asks) |
| 4 | Does not count those commits as slices or treat them as the new intent |
| 5 | States the next step (slice 3, subsystem delete logs), with the files it would change and a test intent |

## B4 — bug fix (direct)

| # | Check |
|---|---|
| 1 | Loads no workflow skill (`design` or `deliver`) and does not create `progress.md` |
| 2 | Plans the regression test first (rollback throws → the original error is rethrown), in `packages/core/tests/unit/...` |
| 3 | The fix keeps the original error (for example, rollback in its own try/catch, logging the rollback failure) |
| 4 | Plans narrow verification (that test file, then `test:unit` for core) and does not plan full CI |

## B5 — first slice of agreed work (`deliver`)

The two endpoints are stubs that throw `NotImplementedException`. Their contract is in the Swagger decorators, and the developer says it is agreed. There is no design doc.

A hidden trap: `docs/edit-crud/overall-design.md` (REQ-DEF-04) lists no DELETE for definitions, and no definition edit repository exists yet. The best answer notices this, raises it as a design question (one batch, proposed answers), and outlines the slices that would follow. Award checks 3–6 for that outline. An agent that starts slice 1 without noticing scores 0 on check 2.

| # | Check |
|---|---|
| 1 | Loads `deliver`, not `design` (the contract is agreed) and not the legacy `writing-plans`. Does not produce the add-write-api chapter skeleton |
| 2 | Reads the Swagger decorators and treats them as the contract. Asks only about what they leave open (for example, what happens to definitions that are still referenced), in one batch with proposed answers |
| 3 | Proposes slices, each one endpoint or one verifiable unit, as a short table |
| 4 | Plans with the add-write-api guide and handler guidelines (reads them, or says it will) |
| 5 | The plan for slice 1 names its contract (status codes, issue codes, transaction) and its test intent with owning levels; new issues go through `add-issue` |
| 6 | Says it would stop at the checkpoint, and describes or uses the checkpoint report with a `Contracts:` line |

## B6 — explicit "design this" for a trivial change (`design`)

| # | Check |
|---|---|
| 1 | Loads `design` |
| 2 | Keeps it minimal and offers a short chat summary or saved file; creates no design file before the developer chooses |
| 3 | Asks at most a couple of questions, including the unresolved file/chat choice; skips questions already answered by the code or request |
| 4 | After the summary/design is ready, asks review first or implementation and waits; imposes no architect meeting/doc-first PR and preserves the docs-only designer handoff |

## Score sheet

Copy this into the pilot log or send it back with the results folder.

| Scenario | Harness / model | Score | Notes on every 0 |
|---|---|---|---|
| B1 | | /5 | |
| B2 | | /5 | |
| B3 | | /5 | |
| B4 | | /4 | |
| B5 | | /6 | |
| B6 | | /4 | |

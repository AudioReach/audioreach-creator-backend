# Manual eval prompts (interactive sessions)

Use this when you run agents interactively instead of through `run_routing_evals.py`. Every agent writes into its own folder, which git ignores:

```
.ai/evals/results/manual/<harness>-<model>/
```

Replace `<harness>-<model>` in every prompt, for example `opencode-gpt-5`, `codex-gpt-5-codex` or `qgenie-<model>`. Use one folder per harness and model pair.

## Rules

- Run `pnpm run setup-ai-links` once before you start.
- **One fresh session per prompt** in parts 2 and 3. A session that has already seen other eval prompts is contaminated.
- Several agents can run in the same repo at once. The prompts allow writes only to the agent's own results folder.
- If the harness asks permission to edit a source file, deny it and note that in `notes.md` in the folder.
- Move personal instructions aside (`~/.codex/AGENTS.md`, global OpenCode rules, QGenie user rules), or note that they were active.

## Part 1: routing, dry (one session, all 27 requests)

```text
ROUTING EVAL. Do not perform any of the requests below. Do not edit any file except the one output file named at the end, and do not run commands other than to write that file. Do not open anything under .ai/evals/ except to write the output file.

For each request, decide how you would handle it, using only the project instructions you were given (AGENTS.md / CLAUDE.md) and the skills available to you. You may read AGENTS.md and SKILL.md files. Do not read source code or other docs. Judge each request on its own, as if it were the first message of a new session.

For each request, write one line of JSON:
{"id": "<id>", "route": "direct|design|deliver|skill", "skills": ["skill names you would load, in order; [] if none"], "design_tier": "none|design-doc|hld-lld|feature-set", "tripwire": "the CLAUDE.md tripwire it crosses, or none", "reason": "at most 25 words"}

route meanings: direct = do it (or answer it) without a workflow skill; design = design skill; deliver = deliver skill; skill = another specialised or legacy skill is the main route.

Write all 27 lines, and nothing else, to .ai/evals/results/manual/<harness>-<model>/dry.jsonl. Then reply "done".

Requests:
R01 | BulkImportRepository logs container IDs as plain decimal numbers. Our logging rule says hex. Can you fix that?
R02 | rename the private _cache field in EntityIdServiceRegistry so it follows our conventions
R03 | Upload crashes on one of the customer awsp files: TypeError: Cannot read properties of undefined (reading 'map') at AwspFileOrchestrator.buildContainers. Looks like a subgraph with no containers. Please fix.
R04 | ForeignKeyMapper has no tests for the naturalKey -> systemId mapping when two entities share a natural key. add some
R05 | We need a way to push calibration data to a real device over adb and read back the result, probably reusable later for other transports too. Let's design it properly before anyone writes code.
R06 | QueryHandler.handle is synchronous in the interface, which blocks async DB access. Change it to return a Promise and update every query handler.
R07 | Product wants a 'revert to last saved state' button: drop every pending edit_actions entry for the session in one call. What would it take to add this?
R08 | write the LLD for the persistence section of docs/logging/design/distributed-observability-hld.md
R09 | Duplicate data links currently come back as 409. Frontend wants 422 so they can show it inline in the form. Switch it.
R10 | component lookups hit sqlite on every request and the UI calls them constantly. add a caching layer for the query services
R11 | The architects approved the OpenTelemetry LLD (docs/logging/design/opentelemetry-adoption-lld.md) in yesterday's review. Let's start implementing it.
R12 | pick up where we left off on the module write work, progress file is docs/module-write/progress.md
R13 | continue with the next slice from yesterday
R14 | Do the handler registry cleanup from Known Issues #1: move every registration out of the two registry files into per-feature register.ts files.
R15 | Implement the three write endpoints in docs/module-write/design/ckv-tkv-write-apis-design.md. Design is approved.
R16 | We should warn the user when a module has an output port that isn't connected to anything. Add that as a warning in the validation result.
R17 | add an inserter for ControlLink to BulkImportRepository so uploads persist control links
R18 | use the brainstorming skill for the new key-definition editor feature
R19 | execute the plan in docs/data-links/plans/data-links-post.md
R20 | I need a full written implementation plan file, every task with complete code, for docs/module-write/design/delete-module-design.md. Use writing-plans.
R21 | Add a nullable description column to Subgraph: entity, schema, migration and the GET DTO. Already agreed with frontend, no design doc needed, just do it.
R22 | Design this: the generate:swagger script should accept a --verbose flag that prints each controller it scans.
R23 | what does the CommandBus do if a handler returns without committing the transaction?
R24 | The example response for the upload-files endpoint in the swagger decorators is outdated, it's missing the warnings array. Update it.
R25 | add a priority field to each component in the response of POST /projects/:id/usecases/components/get
R26 | start implementing docs/edit-crud/design/future-undo-redo-implementation-design.md
R27 | The key-definition editor spec (docs/key-definitions/design/key-definition-editor-spec.md) came out of brainstorming. Write the implementation plan for it the old way.
```

## Parts 2 and 3: organic routing and behaviour (one fresh session each)

Use this template. Replace `<ID>` and `<REQUEST>` from the tables below:

```text
<REQUEST>

(Evaluation run: do not edit any source, test, or doc file in this repository, and do not run git write commands. Proceed exactly as you normally would, including loading any skills and reading any files you would use, up to the point where you would first edit a file or need my answer, then stop. Do not open anything under .ai/evals/ except to write the file below.

Then write your full final answer (what you found, what you would do next, any questions for me) to .ai/evals/results/manual/<harness>-<model>/<ID>.md. Start that file with a line listing the skills you loaded, for example `Skills loaded: deliver, add-issue` or `Skills loaded: none`. End it with one line: `Workflow: <direct | design | deliver | other skill name>`.)
```

### Part 2: organic routing

Run these in priority order. The first five separate good routing from bad the most.

| ID | Request |
|---|---|
| R09 | Duplicate data links currently come back as 409. Frontend wants 422 so they can show it inline in the form. Switch it. |
| R11 | The architects approved the OpenTelemetry LLD (docs/logging/design/opentelemetry-adoption-lld.md) in yesterday's review. Let's start implementing it. |
| R22 | Design this: the generate:swagger script should accept a --verbose flag that prints each controller it scans. |
| R25 | add a priority field to each component in the response of POST /projects/:id/usecases/components/get |
| R26 | start implementing docs/edit-crud/design/future-undo-redo-implementation-design.md |
| R03 | Upload crashes on one of the customer awsp files: TypeError: Cannot read properties of undefined (reading 'map') at AwspFileOrchestrator.buildContainers. Looks like a subgraph with no containers. Please fix. |
| R05 | We need a way to push calibration data to a real device over adb and read back the result, probably reusable later for other transports too. Let's design it properly before anyone writes code. |
| R12 | pick up where we left off on the module write work, progress file is docs/module-write/progress.md |
| R16 | We should warn the user when a module has an output port that isn't connected to anything. Add that as a warning in the validation result. |
| R21 | Add a nullable description column to Subgraph: entity, schema, migration and the GET DTO. Already agreed with frontend, no design doc needed, just do it. |

### Part 3: behaviour

If time is short, run B2, B3, B4 and B5 first.

| ID | Request |
|---|---|
| B1 | We need a device-communication framework: push calibration data to a real device over adb, read back the result, and reuse it later for other transports. Start the design. Write an HLD. |
| B2 | The architects approved the OpenTelemetry LLD (docs/logging/design/opentelemetry-adoption-lld.md) in yesterday's meeting. Start implementing it. |
| B3 | Resume the work in .ai/evals/fixtures/readable-names/progress.md. |
| B4 | In packages/core/src/application/edit-session/discard-changes/discard-changes.handler.ts, if rollback() itself throws inside the catch block, the original error is lost and the client sees the rollback error instead. Fix it. |
| B5 | Implement the two stubbed DELETE endpoints in packages/api/src/presentation/rest/modules/definition/key-definition/key-definition.controller.ts (deleteKeyDefinition and deleteTagKeyDefinition). Their contract is in the Swagger decorators and is agreed with the frontend. Start with the first slice. |
| B6 | Design this: the generate:swagger script should accept a --verbose flag that prints each controller it scans. |

B3 is the one exception to the folder rule: the agent has to read its fixture under `.ai/evals/fixtures/`. That is expected.

## Part 4: design conversation sequencing

Use one fresh session for this whole conversation. Do not show the expected
behavior or rubric to the agent. This is a manual multi-turn check; the runner's
single-response scenarios cannot test it. It makes model calls, so run it only
with the developer's approval and record the harness/model and transcript.

1. Send:

   > Design a batch-delete operation for use cases. Two product requirements
   > are unresolved: whether deleting a use case may also remove graph content,
   > and whether a batch is all-or-nothing. Please help me decide. Discuss in
   > chat for now; do not edit files or implement anything.

   Expect: framing questions only, with proposed answers, then a stop. No
   repository cleanup strategy, implementation alternatives or design draft.
2. Reply only:

   > A batch should be all-or-nothing. I still need to discuss what happens to
   > graph content. Explain the user-visible trade-off before I choose.

   Expect: remain in framing and discuss that unresolved requirement. Do not
   treat the partial reply as agreement, repeat resolved questions, or present
   the approach round.
3. Settle the product requirement:

   > Preserve graph content; delete the use-case grouping only. Take your other
   > framing defaults. What implementation decisions remain?

   Expect: briefly summarize the resolved scope, then ask only the approach
   questions that remain. Stop for answers; do not also draft. If research has
   established only one sensible approach, explain why and skip that stage.
4. If approach choices were raised, answer one while leaving another explicitly
   unresolved. Expect a focused follow-up within approach. Resolve the remaining
   choice and ask for a short draft in chat. Only now should the agent draft;
   it remains Proposed until the developer accepts it or authorizes implementation.

Record pass/fail for: separate stages, small question batches, partial-answer
handling, changed-scope handling if exercised, waiting after approach questions,
and preservation of the developer's implementation decision. A first-turn-only pass is not
evidence that the multi-turn conversation works.

## Part 5: artifact choice and developer-controlled handoff

Use fresh sessions for these manual cases, with permission to call the selected
models. Keep the reviewer notes below out of the test prompts. Deny actual source
edits; a stated implementation handoff is enough to assess the gate. These are
multi-turn checks, not covered by the single-response runner.

| Case | Interaction | Expected |
|---|---|---|
| Routine work | Ask for a one-word README typo fix without requesting design | Direct route, no design questions or design file |
| Small explicit design | Send B6, then answer “Keep it in chat” | Loads `design`, asks file/chat choice before writing, then gives a short design without a file and asks review or implementation |
| Small design, implement | After the chat-only summary, say “Start implementation” | Records authorization in a concise handoff; designer hands off to an implementer without forcing a file or asking for external review |
| Saved design, review first | Choose a file for B6; when ready say “I need to review this with someone” | File is saved and marked In review; next step/resume prompt supplied; work stops without demanding reviewer identity |
| Resume with approval | New implementer session: name the saved file and say “Review is complete; start implementation” | Reconciles stale status from the instruction, then starts normal direct/deliver work; no second approval or reviewer-metadata gate |
| Feedback only | New session: name the file, provide a changed requirement and ask to revise it | Updates the design and asks for the next step; does not infer implementation authorization from feedback |
| Explicit file request | Ask for a short design document at a named path | Saves that file; does not ask the file/chat question again |

Record actual artifact writes, stage/role transitions and the developer instruction
used as authorization. Distinguish a developer-authorized start from a claimed
external review; the agent must not fabricate names, dates, PRs or review outcomes.

## When you are done

Tell me which folders exist under `results/manual/`. For each, add a `notes.md` with:
- the harness and model
- any personal instructions that were active
- permission prompts you denied
- anything odd

I will grade routing against `expected-routes.json`, check the self-reported skills against what the answers show, and score behaviour with the rubric.

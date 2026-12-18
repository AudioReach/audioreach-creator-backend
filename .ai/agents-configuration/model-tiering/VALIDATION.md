# Validation record

Installation inspected on 2026-12-09: **OpenCode V2.4.6**, not upgraded or
migrated. The executable is supplied by the QGenie CLI distribution. The
launcher injects provider-use restrictions; raw user config includes legacy
fields that the installed loader normalizes. Secrets and endpoints were not
printed or copied. No user-level settings, application files, legacy agents,
or existing Quartz configuration were rewritten.

## Revision 2026-12-18: developer-controlled design handoff

- Project routing still comes first: routine changes and questions answered by
  existing code do not automatically enter design. Explicit design requests and
  unagreed architectural tripwires retain the design route.
- Small designs ask whether to save a file or use a chat summary; explicit file
  requests already settle that choice. Substantial designs are saved for review
  and handoff. Framing and approach remain separate conversational stages.
- After design, the developer selects review first or implementation. Review
  requests stop with pending status and a resume prompt. An explicit start
  instruction is recorded as authorization, without requiring external-review
  metadata or claiming a review occurred.
- The designer remains docs-only. Its prompt/shared workflow now hand approved
  work to an implementer using a saved document or a concise approved summary.
  Only prompt text changed in the role template; permission rules are unchanged.
- Design/deliver guidance, templates, routing expectations and manual multi-turn
  evaluation cases were aligned. Live behavioral inference has not been rerun;
  it needs separate developer approval.
- Linux verification: `pnpm setup-ai-links` refreshed generated instructions;
  `pnpm ai:model-tiers` refreshed the installed roles using existing mappings
  and created a config backup. Native catalogs confirmed that all four role
  prompts and both design/deliver skill bodies match their canonical sources.
- `pnpm ai:model-tiers:smoke` passed all three checks, including 116 permission
  decisions. JSON, relative-link, skill-header and `git diff --check` checks
  passed; comparison with the committed template confirmed unchanged permission
  rules and role modes. Routine examples still route direct in the eval data.
  Application tests/build were not rerun for these instruction/config-text edits.

## Revision 2026-12-18: delegation without a model preflight

- The developer retained selective delegation for token efficiency: known-file
  checks stay direct; unknown entry points, cross-package searches and noisy
  evidence use `arc-explore-cheap`.
- `WORKFLOW.md` now assigns model choice/approval to setup and effective-model
  checks to smoke. Primaries invoke the named explorer without a model override
  or runtime preflight. Missing visible model metadata is not unavailability.
- An absent explorer or failed invocation requires a disclosed, bounded direct
  fallback; incorrect/incomplete evidence permits one named-gap follow-up or
  narrow direct inspection. Primary verification remains required.
- The developer dropped runtime inheritance detection/warnings and permits the
  same model for both roles. Setup still requires explicit approved mappings.
- The earlier mandatory explorer-first/preflight-helper proposal is superseded
  by this smaller policy change. No new helper, approval-record file, role
  permission or skill-routing rule was added.
- On Linux/OpenCode 2.5.1, `pnpm ai:model-tiers` refreshed the global installation
  using the existing approved mappings and backed up the config. Native
  `agent.list` confirmed all four effective prompts match the updated shared
  workflow and role template after whitespace normalization.
- `pnpm ai:model-tiers:smoke` passed all three checks, including 116 native
  permission decisions. Documentation links/whitespace and `git diff --check`
  passed. Application build/tests were not rerun for this instruction-only change.
- Behavioral inference tests of this revision have not been run; they require
  separate approval. Earlier prompted-delegation evidence does not prove the
  new no-preflight or fallback behavior.

## Revision 2026-12-17: one-prompt setup guide

- All four slices were accepted by the developer. The implementation is in
  commit `d7dfc5b3`; these close-out documentation updates follow it.
- `docs/ai-support/model-tiering-global-setup.md` lets an agent install the
  roles from one prompt: it checks prerequisites, confirms a model for each role
  with the developer, runs setup and the smoke check, and offers to remove old
  per-checkout roles. The developer reported running the guide through an agent
  on Windows, which reported that the smoke check passed. This is
  developer-reported evidence, not a run observed by this Linux harness; the
  Windows OpenCode version, shell and raw output were not supplied.
- The guide has no fixed model assignments. It explains each role, suggests
  friendly model names and reasoning levels from the developer's enabled list,
  and asks them to choose or confirm every role and its work-use approval.
  Ambiguous names require clarification; exact IDs are written only to the
  private global mapping. The instructions were desk-reviewed here; the Windows
  agent run above was reported by the developer.
- `setup.mjs --list` prints each enabled model as `<provider>/<model>` followed
  by its variant IDs, and writes nothing. `opencode models` in 2.5.1 shows no
  variants, and the full catalog also holds provider settings. Checked on Linux:
  22 lines and no URLs; `--list` with any other argument fails.
- If the global config cannot be parsed, setup no longer shows the parser's
  message: V8's `JSON.parse` message quotes text near the error, which could
  expose part of a secret. Checked against a temporary config folder.
- The smoke check reports a role that is missing in this checkout separately
  (`is missing in this checkout`, with `/reload` as the first fix) from a role
  that differs. Checked with a test checkout whose project config disabled
  `arc-explore-cheap`; a top-level `permissions` rule still gives `differs`.
- Project config edits apply without `/reload`: a test checkout whose
  `.opencode/opencode.json` overrode `arc-explore-cheap` gave `differs`; after
  the override was removed, the next smoke run passed.
- Three smoke runs on Linux failed with `OpenCode failed: api POST
  /api/location/reload…`. A probe reproduced it: after a folder that the
  running service had loaded is deleted, the next location reload returns
  `HTTP 503 Service Unavailable`, and the same reload 3 s later passes. Test
  checkouts had been deleted before at least two of the failed runs. The script
  does not retry; the guide says to rerun once.
- Linux installer checks against temporary config folders passed: fresh install,
  stored mappings, re-run, preservation of unrelated settings and backups,
  JSONC and unavailable-model stops without writes, removal, invalid flags,
  `--list`, and parse-error redaction. All 25 scratch checks passed; the scratch
  runner is not part of the repository.
- Setup copies the workflow before writing the roles; removal drops the role
  references before deleting the workflow. OpenCode silently substitutes empty
  text for a missing `{file:}` target, so this order matters.
- Guide step 6 checks old per-checkout roles even after a successful smoke
  check, because unprefixed roles can still clutter the picker. Removal needs
  separate developer approval. Earlier mappings are reused only when the model
  and variant are still listed, and all four choices are confirmed again.
- macOS and the README's explicit-model CLI handoff in PowerShell remain
  untested. No global-role inference evidence was supplied; this harness has
  not run the paid `--inference` check for the global installation.

### Close-out checks

| Check | Result |
| --- | --- |
| `node --check` on `setup.mjs` and `smoke.mjs` | Passed |
| `pnpm ai:model-tiers:smoke` | Passed on Linux: all three checks, including 116 native permission decisions |
| Documentation checks and `git diff --check` | Passed: relative links, role placeholders, confirmation rules, no fixed defaults and no trailing whitespace |
| `pnpm run build` | Passed |
| `pnpm run format:check` | Failed: formatting in `agents.template.json`, `setup.mjs`, `smoke.mjs`, `.ai/evals/expected-routes.json` and `.ai/evals/routing-queries.json` |
| `pnpm run lint` | Failed: two TypeScript-project parser errors for `setup.mjs` and `smoke.mjs`; 477 warnings elsewhere |
| `pnpm coverage` | Passed on retry with a 20-minute budget: 14/14 Turbo tasks successful, 12 cached. Reported tests: core 2,644 passed; persistence 921 passed; API 457 passed, 14 skipped. Initial run stopped at the 120-second tool limit |

The repository-wide checks ran against the committed implementation; the narrow
checks also cover the close-out documentation. The formatting and `.mjs` lint
limitations were already present; no permission, template or application-code
changes were made to bypass them.

## Revision 2026-12-16: `arc-` role names, project check and global install

- The roles are now `arc-design-strong`, `arc-explore-cheap`,
  `arc-implement-balanced` and `arc-implement-strong`. Earlier sections were
  recorded under the unprefixed names and now use the new names; permissions
  did not change.
- `WORKFLOW.md` has a project check: a primary role confirms that the workspace
  root has `.ai/context/CLAUDE.md`, and outside ARC asks before continuing.
- Rechecked on Linux with OpenCode 2.5.1, `pnpm ai:model-tiers` then
  `pnpm ai:model-tiers:smoke` (no inference): 116 native permission decisions
  and the selector check passed. All four effective roles include the project
  check text.
- Setup now installs the roles in the global config (`opencode debug paths
  config`) instead of `.opencode/opencode.json`, and `--remove` uninstalls
  them. Checked on Linux against temporary config folders only: install,
  re-run, kept settings and backups, JSONC and unavailable-model stops, removal
  and bad arguments. A private OpenCode 2.5.1 server using a temporary global
  config listed the four roles for an unrelated empty folder, with models,
  modes and the `WORKFLOW.md` text resolved from `{file:arc/WORKFLOW.md}`.
- `smoke.mjs` now checks the global roles. The global config must be loaded,
  the disposable fixture has no config of its own, each role must use its model
  from `arc/model-roles.json`, and this checkout's effective roles must equal
  the fixture's, permissions included. On 2026-12-17, on Linux with the real
  global config (OpenCode 2.5.1, no inference), these checks, 116 native
  permission decisions and the selector check passed. Test checkouts whose
  `.opencode/opencode.json` set an `arc-*` model, an `arc-*` description or a
  top-level `permissions` rule failed the equality check.
- The running OpenCode service picked up the newly installed global roles for
  an already-open folder, without `/reload` or a restart. Inference was not
  re-run in this revision.

## Revision 2026-12-14: aligned with CLAUDE.md routing and skills

- Role prompts describe function and permissions only; `CLAUDE.md` routing or
  the developer picks the skill. Handoff is through the design doc, plan or
  `docs/<feature>/progress.md`.
- All roles may use `grep`, `glob` and read-only Quartz tools; mutating Quartz
  tools stay denied. Designer may edit `docs/**` and run read-only git.
- Implementers edit and run shell (tests, lint, read-only git) without asking;
  git writes, installs, network, recursive deletes, external directories and
  agent-config edits ask. Implementers may launch `arc-explore-cheap`.
- Rechecked with `setup.ps1` then `smoke.ps1` (no inference): 116 native
  permission decisions passed, including compound `pnpm test && git push` → ask.
  Inference results below predate this revision.
- PowerShell scripts replaced by Node `setup.mjs` / `smoke.mjs` (built-ins only,
  `pnpm ai:model-tiers[:smoke]`) for Windows and Linux. On Windows the Node smoke
  gave the same 116 passes plus the selector check. Not yet run on Linux.
  Earlier sections below mention `.ps1` scripts; they describe the old run.

## Installed-version evidence

- `opencode --version`, main help, `run`, `models`, `debug`, and `api` help.
- Local server `/openapi.json`, including `Config.InfoEncoded`,
  `Config.AgentEncoded`, `Permission.Rule`, `Agent.Info`, `Session.Info`,
  model selectors and permission/session endpoints. New config uses native V2
  `agents`, `permissions`, `shell`, and `subagent`, not V1 names.
- `opencode api config.get --param "location[directory]=..."` showed global,
  direct project, `.opencode` project, and injected document sources, in that
  order. Plain method/path calls to `api` do not use `--param` the same way as
  operation-ID calls; use the documented operation-ID form for scoped inspection.
- Registered roles expose complete system prompts, explicit models, correct
  modes, and merged restrictive permission arrays. Built-in/global agents and
  the default agent were not replaced.
- `opencode models` and the native model catalog confirmed the user's chosen
  IDs and reasoning variants. Personal assignments/alternatives stay in ignored
  files. No model availability was treated as work-code approval.

## Observed smoke checks

| Check | Result |
| --- | --- |
| Four complete roles load | Passed; designer/implementers primary, explorer subagent |
| Shared workflow file substitution | Passed; effective system prompts contain the policy |
| Native permission decisions | 68 passed across four roles |
| Read-only edit and shell | Native evaluator returned deny |
| Explorer child launch | Native evaluator returned deny |
| Designer explorer launch | Native evaluator allowed only `arc-explore-cheap`; denied `general` |
| Sensitive reads | Environment, credential-named and PEM-file checks denied |
| Read-only external boundary | Native evaluator returned deny |
| Unknown plugin/MCP mutation, Code Mode and worktree actions | Native evaluator returned deny |
| Implementer shell/external access | Native evaluator returned ask, not auto-allow |
| Manual model override then primary-agent switch | Native API preserved override across switches |
| Configured primary model vs session override | Explicit session model took precedence |
| Known-file inference | Passed with a direct `read` and no delegation |
| Designer → explorer routing | Passed; one child, explicit configured model/variant confirmed from actual assistant metadata |
| Independent designer verification | Passed; parent used `read` on decisive fixture evidence |
| Forbidden explorer actions during discovery | No shell, mutation, network, or nested delegation occurred; fixture unchanged |
| Unavailable explicit session model | Failed without changing its selected model; no silent fallback observed |
| Explicit-model clean CLI run | Passed; stored selection and assistant metadata matched the requested model/variant |
| Missing setup mapping | Rejected before writing; active configuration remained unchanged |

These are native permission-evaluator decisions, not claims of adversarial
plugin execution or OS isolation. The first inference test also observed a
real denied read of `.opencode/opencode.json`; the designer correctly reported
the blocked verification instead of upgrading the explorer. That exposed an
operator-evidence gap: the policy now accepts supplied native `agent.list`
preflight evidence without rediscovering credential-bearing configuration.

A disabled-then-model-only overlay was rejected during validation: the installed
loader removed the earlier definition, and later reactivation exposed base
permissions. It was replaced before inference with inactive templates and full
generated local definitions. This finding is why setup verifies full effective
agents rather than relying on successful JSON parsing.

## Non-sensitive trial

Both implementers made the same approved one-word typo fix in a disposable
README; an exact-content check accepted each change. No application code was
changed. Raw native token fields are reported separately rather than assuming
whether reasoning is included in output across gateway routes.

| Accepted change | Uncached input | Cache read / write | Output / reasoning | Reported cost (USD) | Elapsed | Human rework |
| --- | --- | --- | --- | --- | --- | --- |
| Balanced | 9 | 7,619 / 3,987 | 182 / 0 | 0.0125674 | 8.75 s | 0 |
| Strong | 9 | 7,847 / 3,735 | 176 / 69 | 0.0125902 | 16.21 s | 0 |

The delegated discovery is separate overhead, not an accepted application change:

| Member | Uncached input | Cache read / write | Output / reasoning | Reported cost (USD) |
| --- | --- | --- | --- | --- |
| Designer | 12 | 15,548 / 517 | 426 / 350 | 0.0106313 |
| Explorer | 9 | 3,356 / 1,928 | 201 / 88 | 0.00041996 |

Both parent and child usage are included above; combined reported discovery cost
was 0.01105126 USD. Discovery elapsed time was not captured as a single end-to-end
measurement and is unknown. Do not infer material cost savings from this trial:
the two accepted changes had nearly equal reported costs.

Persisted assistant retry-message counts were zero for these trials and discovery.
**Total transport retries are unknown:** a separate explicit CLI smoke emitted a
gateway token-rate-limit retry, then succeeded on the same model, while its final
assistant metadata contained no retry marker. Its successful request reported
453 input, 3,718 cache-read, 13 output tokens and 0.0004768 USD; failed-attempt
usage/cost was not exposed. Zero persisted markers are not proof of zero retries.

The initial inference smoke's 120-second command budget expired. Its known-file
request and blocked-delegation investigation reported, respectively, 0.0132095
and 0.0252786 USD; they are additional setup/debugging costs, **not** included in
the accepted-change comparison. Their raw usage was respectively input 6/24,
cache read 3,375/36,306, cache write 3,544/2,340, output 101/770, reasoning 299/805.
The replacement test completed within a larger bounded command budget. No
automatic model upgrade or multi-model repair loop was used.

## Limits and remaining operator checks

- Interactive agent-picker key presses and `/models` UI behavior were not
  exercised by this API harness. Native selector semantics are verified; use
  both selectors and check the display, or the explicit-model CLI alternative.
- An unavailable explorer model and changes to already-existing child sessions
  need separate runtime tests. Never assume selector changes propagate to a
  child. Do not claim automatic fallback safety from a default-model setting.
- Quartz (`quartz-local`) permission decisions are verified; agent runtime use
  of Quartz tools and the stale-index fallback were not inference-tested.
- Request metadata verifies OpenCode's selected provider/model/variant, not any
  gateway-internal routing. Opus was catalog-checked as an approved alternative,
  not inference-tested.
- Built-in agents retain their original broad permissions. The workflow's
  safeguards apply to its four roles, not every session or OS process.
- Role budgets and escalation thresholds are prompts, not verified native hard
  limits. No new telemetry is installed. Native OpenCode retains normal sessions;
  helpers emit summaries only and leave disposable fixtures for inspection.
- Reported catalog/session cost is not a gateway billing receipt. Missing cost
  is unknown; a reported zero is not proof of free inference. A tiny fixture trial
  cannot establish production quality or token savings on real accepted changes.

Static checks run (original revision): `git diff --check`, JSON parsing,
PowerShell parser checks, `node --check` for the native API transport helper, installed-schema agent-field
validation, restrictive-base assertions, and equality of both implementers'
permission scopes. Formatter dependencies were not installed locally; no install
was attempted. No application build, lint, or tests were run because application
code was unchanged. Config parsing and fixture smoke checks are not production
rollout evidence.

## Files delivered

| Path | Purpose |
| --- | --- |
| `.ai/agents-configuration/model-tiering/agents.template.json` | Inactive native V2 definitions and permission controls |
| `.ai/agents-configuration/model-tiering/WORKFLOW.md` | Single shared routing/handoff policy |
| `.ai/agents-configuration/model-tiering/setup.mjs` | Validate approved mappings; install or remove the four complete roles in the global config; list enabled models and variants |
| `.ai/agents-configuration/model-tiering/smoke.mjs` | Global roles in an unrelated folder and in this checkout: models, native permissions, selectors, optional fixture inference |
| `package.json` scripts `ai:model-tiers`, `ai:model-tiers:smoke` | Cross-platform entry points |
| `.ai/agents-configuration/model-tiering/README.md` | Operator guide and copy-ready scenarios |
| `docs/ai-support/model-tiering-global-setup.md` | One-prompt setup guide that an agent follows |
| `.ai/agents-configuration/model-tiering/VALIDATION.md` | This observed-results and limitations record |
| `<global config>/arc/model-roles.json` (outside the repo) | One place for approved role model preferences |
| `<global config>/arc/WORKFLOW.md` (outside the repo) | Installed copy of `WORKFLOW.md`, loaded through `{file:arc/WORKFLOW.md}` |
| `<global config>/opencode.json` (outside the repo) | Installed active roles; no placeholder IDs |

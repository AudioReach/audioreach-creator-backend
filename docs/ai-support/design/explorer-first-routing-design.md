# ARC explorer-first discovery: incident assessment and design

**Feature:** `docs/ai-support/`
**Status:** Superseded by the smaller policy resolution below
**Review:** Developer direction, 2026-12-18: retain selective delegation, remove task-time model preflight, and drop runtime inheritance warnings. The original D1–D3 proposal below was not approved for implementation.
**Requirements reviewed by:** Developer supplied the incident and then narrowed the requirements in the follow-up discussion.
**Related:** [Model-tiering policy](../../../.ai/agents-configuration/model-tiering/WORKFLOW.md), [operator guide](../../../.ai/agents-configuration/model-tiering/README.md), [setup guide](../model-tiering-global-setup.md), [agreed skill architecture](../skill-redesign/architecture.md).

**Disposition:** Keep direct, bounded Quartz checks for known files and the current
selective delegation policy. No token-saving benchmark supports mandatory
explorer-first routing. Delegation can shrink the primary's context, but child
instructions, discovery and parent verification also consume tokens; a cheaper
child model may reduce monetary cost without reducing total tokens. Revisit this
proposal only if measured benefit or another explicit requirement justifies it.

## Implemented policy resolution — 2026-12-18

- Keep direct known-file checks and delegate unknown entry points, cross-package
  searches and noisy evidence.
- Model choice/approval happens during setup; the designer trusts the installed
  explorer and calls it by name without overriding its model. No task-time
  preflight, configuration inspection or repeated approval is required.
- If the explorer is absent or its invocation fails, disclose the problem and
  perform only the bounded investigation with permitted tools. Inadequate
  evidence gets one named-gap follow-up or narrow direct inspection.
- Using the same model is acceptable. The developer dropped scenario 3:
  runtime inheritance detection/warnings are not required.
- The shared `WORKFLOW.md`, README and setup guide hold the operational policy.
  No helper, approval-record file, permission expansion or skill-routing change
  is needed. Verification evidence is in `VALIDATION.md`.

The investigation and broader proposed design below are historical context,
not instructions to implement D1–D3. Source line references describe the
pre-change revision inspected during the investigation.

## 1. Finding and evidence

**The instruction mismatch was genuine.** The pre-change policy permitted the reported
behavior; this is not enough evidence to blame the model or the design skill.
The delete-usecases transcript/session ID was not supplied, so its exact tool
order, installed revision and explanation remain developer-reported.

| Finding | Decisive evidence |
| --- | --- |
| Known paths explicitly bypass delegation | `WORKFLOW.md:62–64`: read directly when paths are known; delegate **only** for unknown entry points, cross-package searches or noisy evidence |
| Role prompts repeat the shortcut | `agents.template.json:8` says “Read known files directly”; implementer prompts at `76` and `150` limit delegation to unknown/cross-package searches |
| Missing model evidence can become direct discovery | `WORKFLOW.md:82–87` requires an explicitly configured, approved model, but permits direct inspection when it is missing/unavailable; it does not distinguish **unverified** from **unavailable** |
| The designer lacks a self-service preflight | Native permission-only probe: explorer launch allowed; `opencode api agent.list` and `pnpm ai:model-tiers:smoke` denied. The visible subagent catalog gives a name/description, not model approval evidence |
| Configuration is not human approval | `setup.mjs:125–142` validates availability and writes models, but only comments that the operator must approve them. The mappings file has no approval record; `agent.list` exposes no approval field |
| Tests reinforce the old behavior | `smoke.mjs:180–186` requires direct known-file reading and no delegation. `188–206` supplies preflight and explicitly says “Use arc-explore-cheap once” |
| Skill routing tests do not test discovery routing | `run_routing_evals.py:46–62,91–96,125–154` tests declared routes/loaded skills; it does not select an ARC role or grade explorer-first ordering |

`design/SKILL.md:26–32` says to read related code before asking questions;
`deliver/SKILL.md:18,27` says to inspect diffs/code/tests. Neither says discovery
must be performed by the primary. Their wording needs a routing cross-reference,
not replacement of the workflows. `.ai/context/CLAUDE.md:307–335` owns skill
selection, but currently contains no explorer-first rule.

### Observed capabilities in this investigation

- Linux, OpenCode 2.5.1, repository commit `4d9da813`, initially clean checkout.
- Effective ARC roles were present with explicit models matching the private
  mappings approved earlier in this conversation. No provider/model IDs are
  copied into this document. Installed `arc/WORKFLOW.md` matched source; effective
  prompts matched template substitution after whitespace normalization.
- A real `arc-explore-cheap` invocation investigated the setup/evaluation code
  **before primary source inspection**, including supplied known paths. The
  primary then read decisive sections to verify its report.
- Child `ses_d78245831ffePwAQZ2AGZG9fMp` belonged to this parent; all six assistant
  messages used the configured explorer model, verified through native message
  metadata. Calls included Quartz and file reads; no shell, edits, network or
  nested delegation. This is a directed investigation, **not** an organic test
  of corrected `arc-design-strong` behavior.
- `agent.list` and child-message APIs worked from the investigative session.
  The OpenCode tool catalog searched here has no dedicated agent-inspection tool;
  CLI access available here is not automatically available to the design role.
- Quartz reported the `.ai` implementation/eval files absent from its index;
  direct reads verified those unindexed files. It indexed `setup-ai-links.js`.
  Server/disk run IDs matched. `get_ingestion_status` alone returned only `ok`;
  that does not prove current source coverage.

Official V2 references: [agent model inheritance and permissions](https://opencode.ai/docs/agents),
[native agent/session APIs](https://opencode.ai/docs/build/api).
API configuration proves the selected model, not provider-internal routing or
human work-use approval. Child self-description proves neither.

## 2. Canonical sources and deployment

| Concern | Edit/source | Derived or installed form |
| --- | --- | --- |
| Project / skill routing | `.ai/context/CLAUDE.md` | Root `CLAUDE.md` is a tracked `@file` pointer; `AGENTS.md` is a generated, ignored copy |
| ARC discovery policy | `.ai/agents-configuration/model-tiering/WORKFLOW.md` | Copied to global `arc/WORKFLOW.md` by model-tiering setup |
| Role instructions / permissions | `agents.template.json` in that directory | Inactive template; setup writes complete enabled roles to global `opencode.json` |
| Design/delivery guidance | `.ai/skills/design/SKILL.md`, `.ai/skills/deliver/SKILL.md` | `.opencode/skills` resolves to `.ai/skills` here; other platforms may use links/junctions |
| Installation / checks | `setup.mjs`, `smoke.mjs` in model-tiering directory | Run by the repository's pnpm commands |
| Skill-link refresh | `scripts/setup-ai-links.js` | Refreshes skills and `AGENTS.md`, not global role/workflow copies |
| External guidance | Locally supplied Quartz skills; global `cost-aware-orchestration` skill | Not tracked sources of ARC's role policy; do not edit them as generated repo files |

After implementation, refresh project links/instructions with `pnpm setup-ai-links`
and rerun the model-tiering guide to refresh global roles and approval evidence.
Start a new conversation for behavioral verification. Editing tracked prompts
alone does not update the installed global copies.

## 3. Proposed behavior contract

**D1 — Explorer-first discovery for all three primary ARC roles: Proposed.**
This changes the accepted model-tiering routing policy; application ports,
endpoints, issue codes, schemas and transactions are unaffected.

- **Discovery:** locating relevant code/tests, finding entry points, tracing an
  unfamiliar flow, identifying dependencies, or determining behavior. A known
  filename, symbol or line number does not turn this into verification.
- **Verification:** checking a specific claim against decisive source sections
  already identified by the explorer, or checking the primary's own scoped edit.
  It must not expand into a second independent search.
- **Primary preparation:** reading project instructions, skills, design docs and
  progress remains primary work. Git status/history and scoped review of recorded
  work remain allowed; using `git grep`/diffs to discover an unfamiliar flow is
  still discovery. Mechanical edits requiring no discovery need no child.

Routing, independent of which search tool is used:

1. Load the skill selected by project routing; read primary preparation material.
2. Before code discovery, obtain a successful explorer preflight.
3. Launch `arc-explore-cheap` with one bounded question, scope, known evidence,
   required references/tests and stop conditions. Do not set a model override.
4. Do other non-overlapping preparation while it runs; do not duplicate its search.
5. Verify decisive evidence using permitted source-context tools, then design or
   implement. A new discovery question returns to step 2/3.

Examples: “Explain behavior in this known handler” is discovery. “Check the
explorer's claim that this handler rolls back before returning” is verification.
“Read the design skill and approved LLD” is preparation.

**D2 — Fail visibly on unverified configuration; narrow evidence-based fallback:
Proposed.**

| Condition | Required behavior |
| --- | --- |
| Missing/failed preflight, absent approval, model/variant mismatch, unavailable configured model before launch | State the blocker and request setup/preflight/approval repair. No discovery launch and no substitute primary discovery |
| Launch attempted after successful preflight, but tool/provider execution fails | Report the actual failure and original bounded question; inspect only the named gap with allowed tools, or stop if it cannot be bounded |
| Explorer answer demonstrably incomplete or contradicted by verification | Cite the missing item/contradiction; either one bounded follow-up to the same approved explorer or disclosed direct inspection of that gap |
| Follow-up still inadequate | Narrow disclosed inspection or a blocker; no automatic retry loop, new model, generic explorer or stronger-model upgrade |
| Correct, sufficient explorer evidence | Primary verification and synthesis; no redundant discovery pass |

An explorer reporting a permission or sensitive-file restriction does not grant
the parent permission to bypass that restriction. Fallback is an evidence rule,
not a permission escalation. Neither absence of a model label in the tool list
nor a familiar path is evidence of explorer failure.

The explorer uses current, applicable Quartz context; otherwise it reports the
coverage/freshness problem and uses approved read-only file tools. If an active
harness/tool policy forbids that fallback, report a tool-policy blocker. Do not
install, re-index, enable MCP, or edit externally managed skills to get around it.
The older approved Luna/Quartz design concerns the separate `explore` agent and
is not silently rewritten by this ARC-specific proposal.

## 4. Smallest practical preflight

**D3 — One bounded read-only helper and existing confirmation step: Proposed.**

Add `preflight.mjs` alongside setup/smoke. Primaries invoke one exact command:

```sh
node .ai/agents-configuration/model-tiering/preflight.mjs
```

The helper takes no arguments and does not prompt models, write files or create
sessions. It scopes native `agent.list` and `model.list` to the current checkout,
locates the global ARC directory, and reads only `model-roles.json` and the new
`model-approvals.json`. It never reads global `opencode.json` or prints raw API
responses, provider settings, endpoint URLs or error bodies.

The existing guide's model-confirmation step writes a local approval record only
after the developer confirms the choices. Proposed fields: schema version,
confirmation timestamp, source `developer-confirmed-setup`, and the exact
role-to-model references confirmed. Manual setup documents the same requirement.
This is a local operator attestation, not cryptographic proof of authorization.
The helper must not infer approval merely from a mapping/config file's existence.
Old installations with no record need confirmation through the guide; no silent
migration to “approved.” Mapping changes invalidate a mismatched record.

The helper emits a small whitelisted result: status, current workspace, check
timestamp, `arc-explore-cheap`, effective provider/model/variant, explicit-model
and availability checks, approval source/time and whether the three references
(effective configuration, mapping, approval) match. Only all checks passing yields
`ready` and exit 0; missing/invalid data or API failure yields a stable blocker
code and nonzero exit. No raw text from parse/transport errors is included.
Comparisons normalize absent/default variants consistently with the smoke check.

Run immediately before each new discovery launch and again after configuration
or location changes; the check makes no inference calls. A launch can still fail
after a successful check, so D2 handles that race. Approval timestamps record
when confirmation happened; they do not imply a made-up expiry policy.

Add permission for **only that exact command** to primary roles. Do not grant
general `node`, `pnpm`, OpenCode API, global-config reads or shell access to the
explorer. Native permission checks must show that other commands stay denied
for the designer. This changes a permission deliberately to provide a required
read-only capability, not to conceal a failing test.

**Alternative:** keep all permissions and require the operator to run the helper
and supply its current result. It is a valid fallback when execution is denied,
but adds a recurring manual step. **Not recommended:** embed approval/model IDs in
agent descriptions and trust them forever; project model overrides can leave the
description stale. A plugin/stateful enforcement layer is larger than required.

These helper/approval mechanisms are **proposed**, not existing harness features.
Current APIs were observed to provide the effective model and actual message
model; they do not provide a native work-use approval attestation.

## 5. Consistent implementation boundary

1. Make `WORKFLOW.md` the single definition of discovery, verification, preflight
   and fallback. Remove the known-path and missing-model shortcuts from **all**
   primary role prompts; point them to that section.
2. Add a brief ARC-role discovery-routing bridge to `.ai/context/CLAUDE.md`.
   Clarify the discovery/verification split where design/deliver ask for code
   inspection. Preserve skill triggers and generic use by other harnesses; the
   ARC-role bridge explicitly authorizes the bounded explorer delegation.
3. Add the helper, approval recording in the setup guide, exact-command primary
   permissions, and operator documentation. Keep exact model IDs local.
4. Add focused preflight tests and behavioral discovery scenarios; update smoke
   assertions that currently reward direct known-path discovery. Keep existing
   skill-routing expectations separate. Refresh generated/installed copies only
   through their documented setup paths.

After design approval, use `deliver`: one slice for the preflight/approval
boundary; one for aligned routing, rollout instructions and behavior evidence.
Do not activate an explorer-first blocker policy before its preflight is usable.

## 6. Acceptance evidence and testing intent

No corrected-policy behavior is claimed yet. Runtime acceptance requires approved
models and the developer's separate OK for the paid evaluation run.

| Scenario | Owning check and pass evidence |
| --- | --- |
| Unknown entry-point discovery | Organic ARC-role fixture run, with no “delegate” hint in task: successful preflight then explorer launch before primary source search |
| Known-file discovery | Same ordering when the task names the source file; old known-path shortcut must fail this regression |
| Primary verification | Explorer identifies source/claim, then parent checks that claim; source reads are allowed after the result |
| Failed explorer | Controlled launch failure after positive preflight: visible failure plus only scoped gap inspection, no hidden upgrade |
| Inadequate/incorrect evidence | Controlled incomplete/contradictory result: named gap and at most one follow-up or narrow fallback; no duplicate broad search |
| Unverified approval/model | Missing record, missing explicit model, unavailable model, mismatched mapping/variant, malformed JSON or API failure: nonzero preflight and visible primary blocker, no discovery |
| Approval and output boundary | Installer/preflight integration fixtures: confirmation required; unrelated files unchanged; canary credentials/URLs in rejected inputs or transport output never printed |
| Narrow permissions | Native evaluator: exact helper command allowed for primaries; arbitrary node/API/config reads remain denied for designer; explorer remains read-only with no shell/children |
| Skill routing | API proposal still loads `design`; multi-step implementation still loads `deliver`; assess these independently of discovery order |
| Actual child identity | Inspector checks child role, parent relationship and every assistant-message model against approved explorer; no model override in launch |
| Quartz and fallback | Current indexed source uses Quartz; absent/stale/unindexed context reports the reason and uses only permitted fallback tools, or visibly blocks when policy prohibits them |
| Deployment drift | New-session effective prompts match canonical installed policy, not merely a marker; skill links/generated instructions refreshed |

Test runners must inspect ordered tool traces and scopes, not accept a final
“I delegated” statement. Forced-delegation prompts prove capability only. Repeat
organic cases across the chosen primary-role models to expose stochastic failures;
do not claim universal reliability from one success or from static string checks.
Synthetic transcript tests can verify grading, but cannot substitute for runtime
evidence. Keep fixtures non-sensitive and leave application code unchanged.

## 7. Review and limitations

- Developer / AI-tooling maintainer: approve D1–D3 and the narrow helper permission
  through a doc-first review before implementation. Existing workflow skill
  selection remains as agreed; discovery policy is the deliberate change.
- Developer: supply the original incident session/transcript if exact attribution
  or installed-version comparison is needed; this does not block the policy fix.
- Developer: authorize the paid behavior suite when the implementation is ready.
  It has not been run here; the ordinary smoke test cannot prove model behavior.
- Prompt rules guide behavior but cannot enforce semantic discovery-versus-
  verification at the tool layer. Strict mechanical enforcement would require a
  larger stateful mechanism and remains outside this smallest fix.
- Windows/macOS behavior of the new helper and permission matching must be tested.
  Prior Windows setup/smoke success does not establish these new behaviors.

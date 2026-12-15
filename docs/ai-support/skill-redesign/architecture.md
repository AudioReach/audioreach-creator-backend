# AI-Assisted Development Workflow: Redesign

**Status:** Agreed (developer, 2026-12-10), revised the same day after a second review (see section 8). Phases 0–2 done; Phase 3 (fallback period) in progress.
**Developer-directed amendment, 2026-12-18:** sequential question stages, optional files for small designs, and developer-selected review or implementation. Sections 3–5 below describe the current workflow; sections 1 and 8 retain the historical rationale and earlier review policy.
**Developer-directed amendment, 2026-12-23:** git writes are allowed with explicit developer permission for the operation and scope. Ask and wait when permission is absent; a clear request or approved command sequence already supplies it.
**Scope:** The skills under `.ai/skills/`, the repository agent instructions in `.ai/context/CLAUDE.md`, and the workflow they define for every coding agent used on this repository (Claude Code, OpenCode, Codex, QGenie).

This document records why the workflow changed, what replaced it, and how to migrate. It is the reference for anyone tuning the skills later.

---

## 1. Assessment of the previous workflow

### 1.1 How it worked

```
brainstorming ──(only exit)──► writing-plans ──► executing-plans
  requirements → design         Path A: one session
  → design doc → handoff        Path B: handoff → subagents → chapters → merge
                                add-write-api / add-issue write plan chapters
docs/<f>/requirements, design   docs/<f>/plans/ (gitignored)
```

- `brainstorming` was the entry point for all work. Its description said "You MUST use this before any creative work … even if they say 'just add a simple endpoint' or 'quick change'", and its gate applied "regardless of perceived simplicity".
- Its only exit was `writing-plans`. A task that entered it could not return to direct implementation.
- `writing-plans` produced plans "assuming the engineer has zero context … and questionable taste", with exact paths and **complete code in every step**, a fixed test-first template per task, and chapters split by architectural layer, with tests in the last batch.
- `executing-plans` followed each step exactly, ran full CI once at the end, and tracked progress in checkboxes inside a gitignored plan file that the next session found by modification time.

### 1.2 Root cause

The skills derive from the open-source *superpowers* skill set. That workflow hands each task to a fresh subagent with no context, and uses a self-contained plan with full code to make that hand-off reliable. (A bounded contract plus acceptance criteria and access to the repository would also work.) This repository kept the plan format but executed in one session that can read the whole repository, so the cost of writing the code twice (once in markdown, once in files) remained while its benefit mostly did not.

### 1.3 Structural problems

| # | Problem | Effect |
|---|---|---|
| S1 | One heavyweight entry point for every task, with a description written to trigger as often as possible | Brainstorming on trivial work |
| S2 | Process depth fixed when the task starts, with no way back | No adaptation when a task turns out to be simpler or harder |
| S3 | The plan is speculative implementation (full code) | Large plans to review; one correction affects many tasks |
| S4 | Artifact chain: requirements → design → handoff → chapters → plan. The handoff existed to work around agent timeouts | Synchronisation overhead; agent concerns shown to the developer |
| S5 | Approvals about the agent's process: feature folder, one question at a time, each design section, handoff, merging chapters, execution mode | About 10–12 interactions before any code for a small feature |
| S6 | Horizontal chapters with tests last | Behaviour cannot be tested until the end; mock-based unit tests repeated at every layer |
| S7 | Fixed TDD template per task, no check of existing coverage | Redundant tests, tests coupled to implementation |
| S8 | State kept in a gitignored plan found by modification time | Resuming was fragile; no reviewer saw the plan |
| S9 | Architect review merged into a chat with one developer; nothing identified which decisions needed agreement | "Approved" meant "the developer said yes in chat" |
| S10 | Design docs of low-level-design size (logging: about 4,000 lines over 4 files) | Hard for architects to review |

### 1.4 Problems specific to individual skills (fixed in Phase 0)

- `executing-plans` told agents to use `IssueFactory`, contradicting `CLAUDE.md` and `add-issue`.
- Agent-specific tool names: `ask_followup_question`, `TodoWrite`, `run_in_background`, and a missing `elements-of-style` skill.
- Test commands differed between skills, and `CLAUDE.md` listed scripts that do not exist (`test:unit:core`, `test:e2e:api`).
- Code conventions that apply to all code lived only in `executing-plans`.

### 1.5 Practices kept

- The requirements content model: requirement IDs, invariants, out of scope, open questions, contradiction detection.
- Lightweight ADR framing with alternatives, trade-offs, rationale and reversibility.
- Scan the repository before asking; YAGNI; check against `CLAUDE.md`.
- The "What Makes a Test Worth Writing" rules and dead-weight table.
- The author decides when to commit; agents never write to git.
- Stop when blocked; do not guess.
- The domain skills: `add-issue` (draft-table interview, the no-behaviour-change rule for conversions, lint touched files only), the `add-write-api` alignment checklist, and `bulk-inserter-pattern`.

---

## 2. Design principles

1. Apply the minimum process the task's **architectural impact, ambiguity and risk** need. Size alone does not decide.
2. Working code is the main review artifact during implementation. Design documents are the review artifact for architecture.
3. Ask the developer only about decisions that need human judgement. Report routine decisions instead of asking.
4. Plan near-term work in detail and later work in outline (rolling-wave planning).
5. Persist only what cannot be rebuilt from the repository and git.
6. Keep rules simple and observable, so any coding agent can follow them without special tools.

### External practice this draws on

| Practice | Source | Used for |
|---|---|---|
| Risk-driven architecture | Fairbanks, *Just Enough Software Architecture* | Design effort proportional to risk (the tripwires) |
| HLD/LLD, C4 levels, arc42 building blocks | IEEE 1016, Brown (C4), arc42 | The HLD + LLD tier |
| Architecture Decision Records | Nygard | Decisions with a status, approved one at a time |
| Rolling-wave planning, walking skeleton, vertical slices | PMBOK, Cockburn | Just-in-time LLDs and slices |
| Small changes | Google engineering practices | Slice size |
| Outside-in TDD | Freeman & Pryce, *GOOS* | Behaviour tests at the boundary, written with the code; internals-coupled tests may wait for review |
| Resistance to refactoring | Khorikov, *Unit Testing Principles* | Avoid tests coupled to internals |
| Progress file plus git for long-running agents | Anthropic engineering guidance | `progress.md` and the resume protocol |
| Critiques of spec-driven tools | e.g. Böckeler, martinfowler.com | Avoid task-list-style plans for small changes |

---

## 3. The workflow

### 3.1 Routing

Routing lives in `CLAUDE.md` (copied to `AGENTS.md`), not in a skill. `CLAUDE.md` is always loaded; a routing skill would either load for every task or fail to trigger.

**The default is direct work with no artifacts.** Three independent questions add process only when the answer is "yes":

| Question | If yes |
|---|---|
| Q1. Is *what* to build unclear in a way the code cannot answer? | A small batch for the current uncertainty, then wait and resolve follow-ups. No automatic document. |
| Q2. Does it cross an architectural tripwire? | `design` skill. Do not write contract code until it is approved. |
| Q3. Will it take more than one reviewable change? | `deliver` skill with `progress.md`. |

**Tripwires** are changes to contracts or decisions that other code or people depend on and that have not been agreed yet:

- adding or changing a port interface in `packages/core`, or adding a dependency to core
- changing the REST contract of an existing endpoint, or adding an endpoint whose shape has not been given or agreed
- changing an existing issue code, its severity, or its HTTP status mapping
- changing aggregate boundaries, edit scope, or `edit_actions` semantics
- changing CQRS bus, unit-of-work or transaction semantics
- adding a cross-cutting mechanism (a framework like issues, validation or logging), or a schema change that affects other features
- contradicting a decision recorded as `Agreed` in a design document

**Not tripwires:** restoring behaviour that was already agreed (a bug fix, even one clients notice); implementing a contract that is already agreed; adding a new issue through `add-issue`, whose interview covers the issue's design.

Code investigation comes before adding an artifact: if it answers the questions
and there is no explicit design request or unagreed tripwire, use direct work or
`deliver`. Multi-step implementation alone does not require a design file.

**Routing adapts.** When investigation shows the work is about to cross a tripwire, the agent stops before that change, names the tripwire, recommends an option and waits. When it is unsure, it asks once, in one line, with a recommendation.

**An explicit developer request always wins.** "Design this", "let's do an HLD", or invoking the skill by name starts `design` regardless of tripwires. A small design asks whether to save a file or stay in chat unless specified. "Skip design" is honoured with a brief note of any affected contract. The developer decides whether external review is needed; the agent may recommend it but does not impose a meeting, doc-first PR or reviewer-metadata gate.

### 3.2 Design tiers (`design` skill)

| Tier | When | Artifacts |
|---|---|---|
| None | No explicit design request or unagreed tripwire | None, or `progress.md` for multi-step delivery |
| Small design | A few bounded decisions/checks fit a complete short summary | Ask the developer: chat summary or saved file |
| Design doc | Substantial decisions reviewable together in one sitting | `docs/<feature>/design/<topic>-design.md` |
| HLD + LLDs | Sections have consequential contracts between them; being a new feature is not enough | `docs/<feature>/design/<feature>-hld.md` + `docs/<feature>/design/lld/<section>.md` |
| Feature set | Several features share one framework | Framework HLD + feature HLDs |

The choice between a design doc and HLD + LLDs depends on **whether the work splits into sections with contracts between them**, not on line count. Line count only tells you to split when a document can no longer be reviewed in one sitting.

- **The HLD owns:** problem, feature-level requirements, system boundary, sections and their responsibilities, contracts between sections, cross-cutting decisions, build order, risks, and a review agenda.
- **Each LLD owns:** refined requirements traced to HLD IDs, the section's internal design, data model, error cases, slices, and test intent.
- **LLDs are written just in time**, when their section is next, so they use what earlier sections taught. Tightly coupled sections are designed together. A section that the HLD already settles fully goes straight to delivery without an LLD.
- **An LLD may change anything inside its section.** A change to an HLD contract or decision is raised with the developer and reflected in the HLD before it is implemented.
- **Developer decision:** after the design is ready, ask review first or implementation and wait. Review first means record `In review`, pending feedback and the next step, then stop with a resume prompt. "Start implementation" explicitly authorizes that design's scope; record `Agreed` and the developer's instruction without asking for approval again.
- **Review record:** each design file has Status, Review and Next lines. Reviewer names, revision references or review outcomes are included only if supplied. Developer authorization is not proof of an external review. A stale Proposed label can be reconciled from an explicit start instruction; ask about real conflicts, not missing review metadata.
- **Artifacts and handoff:** substantial designs are saved before the next-step question. Small designs respect the developer's file/chat choice. `arc-design-strong` remains docs-only and hands authorized work to an implementer, using the file or a concise approved summary when no file was chosen.

**Batched questions, by level:**

1. Framing: proposed tier, scope, and the uncertainties that change the decomposition.
2. Approach: only decisions with real alternatives, as a table of options with a recommendation.
3. Prepare the chosen file or chat summary, then let the developer choose review or implementation.

Each stage is a separate conversation: ask framing questions, wait and resolve
the replies, then ask approach questions only if material alternatives remain.
Wait again before drafting. Never put both rounds in one response. A stage may
span several turns; “two rounds” is not a two-message limit. Normally ask 2–4
actual questions per message, never more than 7; routine defaults are a short
preface, not extra questions. Each question has a proposed answer and a one-line
reason, and is marked blocking or default. Partial answers keep unresolved
blockers in the current stage. Reviewer names are not a drafting prerequisite;
the developer selects the review path once the design is ready. Section-specific questions wait
until that section's LLD and are parked in the HLD's open questions.

Sequencing clarified on 2026-12-18 following developer feedback about an agent
presenting framing and approach together. The final gate is the developer's
explicit review-or-implementation decision.

### 3.3 Delivery (`deliver` skill)

- **Hierarchy:** Feature → Sections → Slices.
- **A slice** is a unit with a verifiable boundary that a reviewer can judge on its own. Vertical slices are the default when one behaviour crosses layers. A horizontal slice is fine when it has its own testable contract (a framework layer verified against a fake, a cross-cutting mechanism, a refactor behind an existing contract). A small phase can be one slice; a large phase is a section.
- **Avoid** horizontal units whose correctness cannot be checked until a later unit exists.
- **Planning is just in time and in chat.** No plan files, handoffs or chapters.
- **Slice states:** `todo → in-progress → in-review → accepted → done`. `done` means accepted by the developer, verified, and no deferred tests left; it does not require a commit. The SHA is recorded when a commit exists, otherwise `done (uncommitted)`. `accepted` means reviewed with deferred tests still owed.
- **Continuous runs:** the developer can authorise several slices in a row. The agent still reports each slice, and still stops on an uncovered contract change, an unfixable failure, or a never-defer test it cannot write.
- **A slice is a review unit; a PR is an integration unit.** A PR groups one or more slices; the developer picks PR boundaries.
- **Checkpoint report** at the end of each slice: changes, `Contracts:` (always stated), tested / not tested and why, decisions the agent made, deferred items, next step.
- **Verification, narrow first:** tests for the touched files while iterating; build, package unit suite (plus integration if persistence is touched) and lint of touched files at each checkpoint; the CI-equivalent sequence (`pnpm coverage` as the test step) at PR boundaries.
- **Git writes need explicit developer permission.** Ask and wait unless the operation and scope are already authorized. A commit/amend request covers staging the agreed files, not pushing or unrelated history changes; code acceptance alone does not authorize git writes. Role/tool permissions still apply. Read-only inspection remains available.

### 3.4 Testing

Core rules are in `CLAUDE.md`; details are in `.ai/context/testing.md`.

- Check existing coverage first; extend existing specs.
- Each behaviour has **an owning test level** where its scenarios live. Another level repeats a scenario only when it gives different evidence (persisted state, the status the client sees).
- **Test timing is risk-based, to limit test churn during code review without hiding defects:**
  - Test intent (behaviours and scenarios, no code) is written in the LLD or the slice plan.
  - By default, tests are written with the code: behaviour tests at the slice boundary survive refactoring.
  - A test is deferred only when it depends on internals that review is likely to change, or on an integration that does not exist yet. The reason and the point at which it will be written are recorded. "Code reviewed" and "fully verified" are separate states.
- **Never deferred:** bug regression tests, tests that drive algorithm-heavy logic, data integrity, rollback, and contract status codes.
- Released wire values (issue codes, serialised enum strings) get compatibility assertions; TypeScript does not protect them.
- The test strategy is reported at the checkpoint, not sent for approval, unless there is a real trade-off.

### 3.5 `progress.md`: the entry point for resuming

A committed file at `docs/<feature>/progress.md` that gives a new agent everything it needs to continue:

- **Resume here:** next task, the docs and code to read for it, last reconciled commit, accepted-but-uncommitted slices, branch.
- Sections and slices with status; deferred tests; decisions made during implementation; open and blocked items.
- It links to the design docs and does not restate them. Without design docs it holds the full task explanation.
- Updated at **every checkpoint**, not at the end of a session.
- **Resume protocol:** read it → read the listed docs → diff git from the last reconciled commit, including uncommitted changes → report differences, including manual changes → continue. Code and git show what exists; the design and `progress.md` show what was intended. A divergence is reported and reconciled with the developer, not silently accepted as the new intent.
- **Close-out:** move durable decisions into the HLD or LLD, then the agent proposes deleting the file and the developer confirms.

### 3.6 Failure and recovery

| Situation | Action |
|---|---|
| An implementation detail fails | Fix it within the slice. Stop and report after 2–3 failed approaches. |
| The approach fails but stays inside the agreed design | Adjust the slice; mention it at the checkpoint. |
| A change is needed to an `Agreed` decision or contract | Stop, propose the change and update the artifact after the developer's decision; the developer chooses whether further review is needed. |
| A completed slice needs revision | Add a fix-up slice; update `progress.md`. |
| A requirement changes | Update the requirement and check it for contradictions; mark the affected decisions `Superseded`; replan only the remaining slices. |
| An unexpected dependency between slices | Reorder the slices; report it at the checkpoint. |

Changes propagate forward. Documents are edited, never regenerated.

---

## 4. Skill architecture

| Skill | Responsibility | Invocation |
|---|---|---|
| `design` (new, replaces `brainstorming`) | Tier selection, batched questions, design doc / HLD / LLD, review agenda, recording approval | Tripwire hit, or developer request |
| `deliver` (new, replaces `writing-plans` + `executing-plans`) | Slices, checkpoints, two-stage tests, `progress.md`, resume, recovery | More than one slice, an existing `progress.md`, or resuming |
| `add-issue` | Add or convert client-facing issues | Automatic on issue work |
| `add-write-api` | Write-endpoint guide and checklist | Automatic on write endpoints (converted to an implementation guide in Phase 4) |
| `bulk-inserter-pattern` | Bulk inserter implementation | Automatic on inserter work |
| `brainstorming`, `writing-plans`, `executing-plans` | Legacy fallback | Only when named or for the old workflow, which then finishes on these skills; until Phase 4 |

Independent code review uses each agent's own reviewer (for example `/code-review` in Claude Code). The agent suggests it at PR boundaries and for slices that touch contracts. It is never mandatory.

---

## 5. Example scenarios

| Scenario | Route | Artifacts | Developer interaction |
|---|---|---|---|
| Trivial bug (wrong ID format in a log) | Direct | None | Review a small diff |
| Small feature (new warning issue) | Direct + `add-issue` | None | One draft-table round, then the diff |
| Bug that needs investigation (FK mapping failure) | Direct; regression test first. Switches to design if the root cause is a contract flaw | None, unless it escalates | Diff with the regression test, or one escalation question |
| Substantial feature, agreed contract (Container PATCH/POST/DELETE) | `deliver` | `progress.md` | One checkpoint per slice |
| Small bounded design request | `design` → direct or `deliver` if authorized | Developer chooses chat or file; `progress.md` only if delivery is multi-step | File choice, then review or implementation |
| Cross-layer contract change (async `QueryHandler.handle`) | `design` → `deliver` | Proportionate design artifact + `progress.md` | Developer-selected review or implementation, then slices |
| Major feature (device-communication framework, use-case routing) | `design` (HLD + LLDs) → `deliver` per section | HLD, LLDs, `progress.md` | Developer-selected review or implementation per ready section, then checkpoints |
| Multi-PR, multi-session work | `deliver` resume protocol | `progress.md` updated each checkpoint | Discrepancies reported on resume |
| Requirement change mid-implementation | Update the requirement, supersede the decision, replan the remaining slices | Small doc diff | Re-review only when an agreed decision changes |

---

## 6. Trade-offs and risks

- **Missed escalation.** The agent may miss a tripwire. Safeguards: a concrete tripwire list, a mandatory `Contracts:` line in every checkpoint, and PR review. Routing based on judgement is less deterministic than an absolute gate; that is the main cost of this design.
- **Code-first review costs more when the direction is wrong.** Mitigated by small slices, a stated plan for non-obvious slices, and design review at tripwires.
- **Less upfront predictability.** There is no task-level plan for estimating; sections and slices give the shape.
- **Fewer tests.** An owning level per behaviour means a wiring bug may get through. Mitigated by repeating a scenario at another level when it gives different evidence, an explicit "not tested and why", and the developer can ask for more.
- **Stale documents.** Updating at every checkpoint and checking against git at resume catch drift but do not prevent it.
- **Cultural change.** Architects used to long low-level design docs may find the HLD thin. Contract snippets and per-section LLDs address this.

---

## 7. Migration

| Phase | Content | Status |
|---|---|---|
| 0 | Fix the `IssueFactory` contradiction; move code conventions to `CLAUDE.md`; remove agent-specific tool names; unify test commands; narrow the `brainstorming` trigger | Done |
| 1 | Add routing and testing to `CLAUDE.md`, `.ai/context/testing.md`, and the `design` and `deliver` skills. Legacy skills run only when invoked by name | Done |
| 2 | Run trigger evals on the new descriptions (kit: `.ai/evals/`) | Done |
| 3 | Fallback period. The new skills are the default; developers who are not happy can name a legacy skill, and that workflow finishes on the legacy skills. The team gives feedback outside the repository; the new skills are tuned and the evals rerun | In progress |
| 4 | Retire the legacy skills once fallbacks stop (checklist below). In-flight features finish on the legacy skills or move their plan into `progress.md` | Planned |

### Phase 4 retirement checklist

- Delete `.ai/skills/brainstorming/`, `.ai/skills/writing-plans/` and `.ai/skills/executing-plans/`.
- Remove the **Legacy workflow** paragraph from `.ai/context/CLAUDE.md` (How We Work).
- `add-issue`: drop plan-chapter mode and the writing-plans / executing-plans mentions.
- `add-write-api`: remove the writing-plans integration; convert it to an implementation guide and rationalise its test matrix.
- `design/references/requirements-guide.md`: remove legacy-skill references.
- `.ai/evals/`: remove R18–R20 and R27 (legacy routing) and the legacy names from `grade_routing.py`.
- Update this document's skill table and status line.

### Open items

- Skill names `design` and `deliver` can be revisited after the fallback period.
- E2E policy: test the session guard once and map each status code once, instead of the full matrix per endpoint. Needs team confirmation before Phase 4 changes `add-write-api`.

---

## 8. Revision after second review (2026-12-10)

A second, independent proposal was compared with this one. Its review agreed with the main direction (the design / deliver split, explicit tripwires, HLD with just-in-time LLDs, a canonical `progress.md`, the `Contracts:` line, the phased migration) and identified places where useful defaults risked becoming fixed process. These changes were adopted:

| Area | Before | After |
|---|---|---|
| Tripwires | "other behaviour clients observe" caught most bug fixes; a new issue was both a tripwire and a direct `add-issue` task | Only changes to unagreed contracts; bug fixes, already-agreed contracts and new issues via `add-issue` are explicitly excluded |
| Overrides | "Skip design" could be read as waiving review | It skips agent ceremony, not a required team review; the skipped review is stated and reported |
| Review | Architect meeting or doc-first PR | Plus: architects review decisions, stakeholders review requirements; a Review line records reviewers, revision, date and outcome, confirmed by the developer |
| HLD tier | "New feature" was enough in the skill | Only when sections need separate reviewed designs with contracts between them; a settled section may skip its LLD |
| Test timing | Boundary tests first, all others after code approval | Tests with the code by default; defer only internals-coupled or integration-blocked tests, with reason and closure point |
| Test levels | One owning level, "only there" | Owning level by default; repeat only for different evidence; wire values get compatibility checks |
| Completion | `done` when the developer commits | `done` when accepted and verified; commit recorded if present; `accepted` state for deferred tests |
| Checkpoints | Stop after every slice | Default stop; the developer can authorise a run of slices |
| Verification | Package suites per slice; `pnpm test` as full CI | Narrow first; `pnpm coverage` as CI's test step |
| Resume | "Trust code and git" | Code shows what exists, the design shows intent; divergences are reconciled with the developer |
| Docs | Paths in this document differed from the skills; LLD template lacked refined requirements | Paths aligned to `docs/<feature>/design/…`; LLD template has a refined-requirements section traced to HLD IDs |

The fallback period (Phase 3) is what will show whether these defaults reduce developer effort; nothing here is evidence of that yet.

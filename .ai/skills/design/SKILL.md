---
name: design
description: "Design work for audioreach-creator-backend: design docs, HLDs, LLDs, and review preparation. Use for an explicit design request or an unagreed architectural tripwire from CLAUDE.md (core ports or dependencies, existing REST/issue contracts, aggregates/edit semantics, CQRS/transactions, cross-cutting mechanisms, cross-feature schemas, or contradicting an Agreed decision). Investigate code first; routine changes, bug fixes, already-agreed contracts and questions answered by the code do not automatically need design. An explicit design request still uses this skill when small, but ask whether to save a file or keep a short chat summary unless specified. After design, the developer chooses review first or implementation. New issues use add-issue."
---

# Design

Produce the smallest useful design, then let the developer choose review or
implementation. Substantial designs live in repository documents; for a small
design, the developer chooses a file or a short chat summary. The goal is clear
decisions and trade-offs, not a complete description of the code.

Why this matters here: the costly mistakes in this codebase are contract and boundary mistakes (a port shape, an endpoint contract, transaction semantics, edit scope). Code inside an agreed boundary is cheap to change in review. So design effort goes into boundaries, and stops there.

## 1. Choose the tier

**Check the route before creating an artifact.** Read the relevant code and
agreed contracts first. Without an explicit design request or an unagreed
tripwire, return to direct work or `deliver`; do not create a design stage just
because there were questions to investigate. Code answering the questions does
not, however, approve a new contract change. An explicit "design this" still
uses this skill, with proportionate scope.

Pick the tier from architectural impact, not from line count. State the tier you chose and why in one sentence, as part of the first question round, so the developer can correct it.

| Tier | Use when | Artifact |
|---|---|---|
| **Small design** | A few bounded decisions and checks fit a short, complete summary | Ask: short chat summary or a saved design file? |
| **Design doc** | Substantial decisions can be reviewed together in one sitting | `docs/<feature>/design/<topic>-design.md` from `references/design-doc-template.md` |
| **HLD + LLDs** | Sections need separate designs with consequential contracts between them; being a new feature is not enough | `docs/<feature>/design/<feature>-hld.md` from `references/hld-template.md`, then LLDs from `references/lld-template.md`, just in time |
| **Feature set** | Several features share a new framework or mechanism | A framework HLD, plus feature HLDs that reference it |

For a small design, include the file/chat choice in the current question stage
and wait; do not create a file before the developer chooses. An explicit request
for a document already answers that question. A large design spanning contracts
or sections needs a file even if its eventual code diff is short. Review format
is the developer's choice at the end, not a mandatory consequence of the tier.

If a design doc grows past roughly 300 lines or three independent sections, propose moving to HLD + LLDs. Within an HLD, a section whose design is already fully settled by the HLD can go straight to `deliver` without its own LLD; say so in the HLD's Sections table instead of writing an empty LLD.

Existing feature folders are preferred: look under `docs/` before creating one (e.g. `docs/virtual-links/`, `docs/modification-framework/`). If the right folder is not obvious, ask in the first round.

## 2. Ground yourself before asking

Read before you ask. Questions the codebase answers waste the developer's time.

- The related code: entities, handlers, ports, controllers, schemas touched by the change.
- Existing design docs in the feature folder, and any decisions marked `Agreed` in them. A new design must not silently contradict an agreed decision; if it needs to, raise it as a blocking question.
- `CLAUDE.md` architecture rules and decision principles.

## 3. Sequential question stages

Use up to two stages before drafting: **framing, then approach**. These are
conversation stages, not a limit of two messages. Each may need several turns
to resolve the developer's answers.

**Ask only the current stage's questions, then stop and wait for the developer's
reply. Never send Round 1 and Round 2 together, or ask questions and draft in
the same response.** A `default` label does not waive this wait. Skip a stage
when its decisions are already settled; do not invent a confirmation step.

Keep each message small: normally **2–4 actual questions**, fewer when possible,
and never more than 7. The limit is a ceiling, not a target. Each question:

- carries a proposed answer and one-line reason
- is marked **blocking** when an answer is needed to settle scope, requirements
  or a consequential design decision, or **default** for a proposed assumption
  the developer can correct
- has a stable number so partial replies can refer to it

State routine defaults (tier, document path if applicable, established
constraints) in a short preface rather than padding the numbered question list.
Ask about them only when there is a genuine choice. Do not ask for reviewer names
as a prerequisite to drafting; the developer selects the review path after seeing
the design. Do not hide several independent decisions in one question.

**Round 1: framing.** Settle purpose, scope, user-visible behavior and constraints
that shape the design, and whether written requirements are needed. For
requirements, use `references/requirements-guide.md`; a short inline requirements
section is enough for a design doc. Save implementation alternatives and rejected
approaches for Round 2 or the document.

After a reply, answer the developer's questions and clarify only unresolved or
changed points. Do not re-ask settled questions. Partial answers, a request to
discuss a trade-off, or unresolved blocking questions keep you in this stage.
Once framing is resolved, briefly summarize the outcome and move to approach.
An unanswered default can remain the stated proposal after the developer has
had a chance to respond; it is not a formally Agreed design decision.

**Round 2: approach.** Use the resolved framing to raise only remaining material
alternatives. Present 2–3 concise options per decision, the main trade-off, and a
recommendation against the decision principles in `CLAUDE.md`. Wait for the
developer's reply before drafting. Follow up within this stage if needed; if an
answer changes scope, settle that framing change before continuing. If there is
one sensible approach, say why and skip the round.

Then prepare the chosen artifact and ask for the developer's next-step decision
under section 5. Resolving design questions alone is not authorization to
implement. Questions that only matter to one section of an HLD are deferred to that section's LLD;
list them in the HLD's "Deferred to LLD" section instead of asking now.

Example of a round:

```
Round 1 — framing
Proposed format: one design doc in the existing feature folder; these decisions
need a written contract.

1. [blocking] Should deleting a group preserve its shared items?
   Proposed: yes, so deleting the grouping does not remove content elsewhere.
2. [blocking] Must a batch succeed or fail as a whole?
   Proposed: yes, so one user action does not leave a partly applied result.

I'll wait for these answers before discussing implementation choices.
```

## 4. Draft

For a file-based design, write the repository file using the tier's template;
showing it only in chat is not enough. For a small chat-only design, give a concise
summary of scope, decisions, trade-offs and checks. Templates are starting points;
delete sections that do not apply rather than filling them with "N/A".

- Put contracts first: port interfaces, REST endpoints and status codes, issue codes, transaction boundaries, invariants. Show code only where it pins a contract (an interface signature, a DTO shape).
- Keep decisions `Proposed` until the developer accepts them or explicitly authorizes implementation of this design. Record `Agreed` only from that instruction, never from your own assessment or an assumed external review.
- Include a **Testing intent** section: the scenarios that matter at the boundary, one line each, with their owning level from `.ai/context/testing.md`. No test code.
- Include an **Implementation slices** sketch only when it helps reviewers see the order of delivery. The `deliver` skill cuts the real slices.

Before showing the draft, check it yourself:

1. No placeholders (TBD, TODO, "handle errors appropriately").
2. No contradiction with `CLAUDE.md` architecture rules (core stays framework-free, CQRS not bypassed, dependency direction).
3. No contradiction with an `Agreed` decision in this or a parent document.
4. Every requirement maps to a design element, and the design adds no behaviour the requirements do not mention.
5. Each open question is either answered or listed under Open Questions with an owner.

For a large HLD you can ask a subagent to review it independently with `references/design-reviewer-prompt.md`, if your agent supports subagents. Otherwise run the same checklist yourself.

## 5. Developer decides the next step

Once the design is complete, provide its path (or the chosen chat summary),
briefly summarize the decisions, and ask:

> Would you like to review this with anyone first, or start implementation?

**Stop and wait.** You may recommend a reviewer or a doc-first PR/meeting when
useful, but the developer decides. Do not require reviewer names, PR numbers or
meeting evidence as a separate approval gate.

| Developer response | Action |
|---|---|
| Review first | Set an existing file to `In review`, record that review is pending and any next step they supplied, then stop with a resume prompt. For a chat-only design, offer to save it if useful; do not override the file choice |
| Start implementation | Record `Agreed` and the developer's authorization for the current scope, then hand off under section 7. Do not ask them to approve it again |
| Change the design | Update the artifact, resolve the changed questions, then return to this decision point |

**Recording the decision.** A file's `Review` line records the developer's actual
instruction and date. For example: `Developer authorized implementation on
2026-12-18; external review not requested.` If they requested review, record
`Developer requested review; pending` instead. Add reviewers, feedback and
revision references only when supplied; never claim that an external review
happened just because implementation was authorized. Include a concrete `Next`
line so another session can resume.

In a later session, "Read this design; review is complete, start implementation"
is enough to update stale status and proceed. Ask only if the approved scope or
feedback is genuinely unclear or conflicts with the proposed implementation.
If the developer returns with feedback but no start instruction, revise the
design and ask for the next step. A chat-only design carries the same decision
in its handoff summary instead of requiring a new file.

## 6. LLDs and escalation

Write an LLD just before its section is implemented, not all up front, and only when the section has decisions worth reviewing (see section 1). Its context is the HLD plus whatever earlier sections taught. Use section 3's sequential stages for its unresolved questions, including those deferred by the HLD; skip framing that the HLD already settles.

If an LLD needs to change something the HLD defines (a port, a cross-section contract, an `Agreed` decision), stop: propose the HLD change, mark it `Proposed`, and tell the developer that the HLD needs re-agreement before this LLD can be agreed. Do not let LLDs drift from the HLD quietly.

## 7. Hand off

After the developer authorizes implementation, hand the approved scope to an
implementation-capable agent. `arc-design-strong` writes documents only; it
records the decision, gives a ready-to-use handoff prompt and stops. It does not
edit code or launch an implementation subagent outside its permissions.

- For a file-based design, the prompt names the file and the authorized scope.
- For a small chat-only design, include a compact self-contained summary of the
  approved scope, decisions, relevant paths and verification expectations. Do
  not force a file or paste a whole conversation.
- The implementer uses `deliver` for more than one reviewable change, otherwise
  works directly. `deliver` can accept that approved summary or task description;
  a design file is not a prerequisite for all implementation.

Do not write implementation code before the developer agrees the design, unless they explicitly ask to prototype. If they do, label the result a prototype in your report.

## What this skill does not do

- It does not produce task-by-task implementation plans with code. Planning happens just in time per slice in `deliver`.
- It does not run git write operations without explicit developer permission. Follow the git-write rule in `CLAUDE.md`: ask and wait unless the requested operation and scope are already authorized, and respect role/tool permissions.

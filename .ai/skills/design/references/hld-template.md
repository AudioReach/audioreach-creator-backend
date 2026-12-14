# <Feature>: High-Level Design

**Feature:** `docs/<feature>/`
**Status:** Draft | In review | Agreed
**Review:** Developer decision pending. Record review requested or implementation authorized, with the date, from the developer's instruction. Add reviewer/revision details only if supplied; do not imply external review from implementation authorization.
**Next:** Ask whether the developer wants review first or implementation; update this line with the chosen next step.
**Framework HLD:** <link, if this feature builds on a shared framework>

An HLD fixes the decisions that cross section boundaries: the overall structure, the contracts between sections, and the order of delivery. Section internals belong in LLDs. Keep it short enough to review in one sitting.

## Review agenda (optional)

If the developer chooses a review, list the 3–5 decisions it should focus on.
Otherwise omit this section.

| # | Decision | Recommended | Main alternative | Status |
|---|---|---|---|---|
| D1 | | | | Proposed |

## 1. Context and goals

Problem, users or clients affected, goals, and explicit non-goals.

## 2. Requirements

Link to `../requirements/<feature>-requirements.md`, or a short inline list of top-level requirements and invariants.

## 3. Architecture overview

- Where the feature sits in the hexagon: which packages, new ports, new adapters.
- A component or sequence diagram (Mermaid or ASCII) for the main flow.
- Industry patterns used, and why they fit (e.g. strategy, pipeline, outbox, adapter registry). Name the pattern and its source only when it informs the decision.

## 4. Sections

The units delivered in order. A section gets its own LLD only when it has decisions worth reviewing separately.

| # | Section | Responsibility | Depends on | LLD | Status |
|---|---|---|---|---|---|
| S1 | | | | `lld/<s1>.md` (not written) | Not started |
| S2 | | | | none needed: settled by this HLD (§5) | Not started |

## 5. Cross-section contracts

The interfaces between sections. These are what an LLD may not change without coming back to this HLD.

- Ports and their signatures
- REST endpoints and status codes
- Issue codes and HTTP mapping
- Transaction and unit-of-work boundaries
- Shared schema

## 6. Key decisions

One ADR block per decision (context, options, trade-offs and risks, rationale, rollback path). Status: Proposed or Agreed.

## 7. Cross-cutting concerns

Logging (event names), error handling and issues, performance limits, security, configuration.

## 8. Delivery and testing strategy

- Order of sections, and what is demonstrable after each.
- Testing intent at the contract level, with owning levels from `.ai/context/testing.md`.

## 9. Deferred to LLD

Questions that only affect one section. Each LLD starts by answering these.

| Section | Question | Proposed answer |
|---|---|---|

## 10. Risks and open questions

| # | Item | Owner | Blocking? |
|---|---|---|---|

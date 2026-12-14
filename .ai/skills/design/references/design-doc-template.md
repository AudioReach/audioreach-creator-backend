# <Topic>: Design

**Feature:** `docs/<feature>/`
**Status:** Draft | In review | Agreed
**Review:** Developer decision pending. Record review requested or implementation authorized, with the date, from the developer's instruction. Add reviewer/revision details only if supplied; do not imply external review from implementation authorization.
**Next:** Ask whether the developer wants review first or implementation; update this line with the chosen next step.
**Related:** <links to parent HLD, earlier designs, issues>

<!-- Optional: keep an agenda if the developer chooses a review that needs one. -->
## Review agenda

| # | Decision | Recommended | Main alternative | Status |
|---|---|---|---|---|
| D1 | | | | Proposed |

## 1. Context

What problem this solves, in 3–6 sentences. What exists today and why it is not enough.

## 2. Requirements

Short inline list, or a link to `../requirements/<topic>-requirements.md` (see `requirements-guide.md`).

- **FR-1:** ...
- **Invariants:** ...
- **Out of scope:** ...

## 3. Decisions

One block per decision that is expensive to reverse.

### D1: <title> — Proposed

- **Context:** why a decision is needed
- **Options:** A (recommended), B, ...
- **Trade-offs and risks:** ...
- **Rationale:** why A, against the decision principles in `CLAUDE.md`
- **Rollback or migration path:** ...

## 4. Contracts

Only the ones this change creates or modifies.

- **Ports:** interface signatures (code)
- **REST:** method, path, request and response shape, every status code
- **Issues:** codes, severity, HTTP mapping
- **Transactions:** where the unit of work starts, commits, and rolls back
- **Persistence:** schema changes and who else reads those tables

## 5. Design

Components and data flow. Prefer a short list or a diagram over prose. Note which package each piece lives in.

## 6. Error handling

Each failure mode, what the client sees, and whether state is rolled back.

## 7. Testing intent

One line per scenario: input → expected outcome, owning level (see `.ai/context/testing.md`). Mark the never-defer ones.

## 8. Open questions

| # | Question | Owner | Blocking? |
|---|---|---|---|

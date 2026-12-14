# <Feature> — <Section>: Low-Level Design

**HLD:** `../<feature>-hld.md` (section S<n>)
**Status:** Draft | In review | Agreed
**Review:** Developer decision pending. Record review requested or implementation authorized, with the date, from the developer's instruction. Add reviewer/revision details only if supplied; do not imply external review from implementation authorization.
**Next:** Ask whether the developer wants review first or implementation; update this line with the chosen next step.

An LLD details one HLD section just before it is implemented. It must not change anything in the HLD's cross-section contracts. If it needs to, stop and propose the HLD change first (see `design` SKILL.md, section 6).

## 1. Scope

What this section delivers, and what it explicitly leaves to other sections.

## 2. Refined requirements

The HLD requirements this section implements, refined to the detail needed here. Keep each one traced to its HLD ID.

| ID | Refines (HLD) | Requirement |
|---|---|---|
| S<n>-FR-1 | FR-3 | |

## 3. Answers to deferred questions

The questions the HLD deferred to this section, with the agreed answers.

## 4. Detailed design

- Files and packages touched, and what each is responsible for
- Entities, value objects, and their invariants
- Handlers: inputs, branches, transaction flow, early failures
- Queries and persistence: tables, query shape, indexes
- Show signatures for new or changed public types. Leave method bodies to the implementation.

## 5. Error handling

Each failure, the issue code, the client-visible result, and the rollback behaviour.

## 6. Testing intent

One line per scenario: input → expected outcome, owning level (`.ai/context/testing.md`). Mark the never-defer ones (bug regressions, algorithm-heavy logic, data integrity, rollback, contract status codes).

## 7. Slices (suggested)

The `deliver` skill cuts the final slices. A suggestion here helps reviewers judge the delivery order.

| Slice | Cut (vertical / unit with its own contract) | Boundary tests |
|---|---|---|

## 8. Open questions

| # | Question | Owner | Blocking? |
|---|---|---|---|

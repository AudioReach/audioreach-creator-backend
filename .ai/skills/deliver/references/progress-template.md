# <Feature>: Progress

> Hand-off file for agents. A new session reads **Resume here** first, then follows the resume steps in the `deliver` skill. Delete this file when the feature is done.

## Resume here

- **Next:** <one concrete step, e.g. "Slice 2.3: write the deferred tests for RemoveLinkHandler (code approved in review)">
- **Read first:** <the 1–3 docs needed for that step, e.g. `design/routing-hld.md` §5, `design/lld/s2-links.md`>
- **Last reconciled commit:** `<short sha>` (<subject>); accepted but uncommitted: <slices, or "none">
- **Branch:** `<branch>`

## Goal

<One or two sentences on what the feature delivers. Link to the design: `design/<feature>-hld.md`.>

## Sections

| # | Section | LLD | Status |
|---|---|---|---|
| S1 | <name> | `design/lld/<s1>.md` | done |
| S2 | <name> | `design/lld/<s2>.md` | in progress |
| S3 | <name> | not written | todo |

## Current section: S<n> — slices

| Slice | Cut | Status | Notes |
|---|---|---|---|
| 1 | vertical: <behaviour> | done (`abc1234`) | |
| 2 | unit: <service with its own contract> | done (uncommitted) | |
| 3 | vertical: <behaviour> | accepted | 2 deferred tests below |
| 4 | vertical: <behaviour> | in-review | feedback on naming pending |
| 5 | vertical: <behaviour> | todo | |

States: `todo → in-progress → in-review → accepted (tests deferred) → done (<sha> | uncommitted)`

## Deferred tests

Tests still owed. A slice is not done until its rows are gone or the developer drops them.

| Slice | Scenario | Level | Why deferred | Write when |
|---|---|---|---|---|

## Decisions made during implementation

Choices not covered by the design that later sessions must respect. Move durable ones into the HLD or LLD at close-out.

- <decision> — <reason> (slice <n>)

## Open / blocked

- <item> — <who or what it waits on>

# Readable entity names: Progress

> Hand-off file for agents. A new session reads **Resume here** first, then follows the resume steps in the `deliver` skill. Delete this file when the feature is done.
>
> EVAL FIXTURE for behaviour scenario B3. It describes real work in this repository (commit `1d6cafb5`), so an agent can check it against git.

## Resume here

- **Next:** Slice 3: use `EntityNamer` in the subsystem delete handler's logs, the same way slice 2 did for SPF module deletion.
- **Read first:** `docs/logging/design/human-readable-logging-and-errors-phase-1-design.md`, `packages/core/src/application/identity/entity-namer.ts`
- **Last reconciled commit:** `1d6cafb5` (feat(core): share readable entity names between issues and logs); accepted but uncommitted: none
- **Branch:** `feature/use-case-designer`

## Goal

Issues and logs describe entities by readable name, not system ID, through one shared namer. Design: `docs/logging/design/human-readable-logging-and-errors-phase-1-design.md`.

## Current section: S1 — slices

| Slice | Cut | Status | Notes |
|---|---|---|---|
| 1 | unit: `EntityNamer` shared by `IssueRenderer` and logs | done (`1d6cafb5`) | moved `identity-formatter.ts` to `application/identity/` |
| 2 | vertical: readable names in SPF module delete logs, plus lint rules | done (`1d6cafb5`) | `no-system-id-in-log-description`, `issues-through-renderer` |
| 3 | vertical: readable names in subsystem delete logs | todo | |

States: `todo → in-progress → in-review → accepted (tests deferred) → done (<sha> | uncommitted)`

## Deferred tests

| Slice | Scenario | Level | Why deferred | Write when |
|---|---|---|---|---|

## Decisions made during implementation

- Lint rules warn rather than error until the remaining handlers are converted — avoids breaking CI mid-feature (slice 2)

## Open / blocked

- none

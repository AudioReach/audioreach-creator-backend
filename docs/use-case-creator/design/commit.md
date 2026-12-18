<!--
 Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 SPDX-License-Identifier: BSD-3-Clause
-->

# Pending edits, staging and commit safety

Routing transactions save pending edits. Edit-session commit accepts them into
committed graph tables. This document owns the latter path; [routing](routing.md)
owns proposal generation.

## Pending-write model

[EditActionRow](../../../packages/infrastructure/persistence/src/persistence-typeorm-sqllite/entity-schema/edit-session/edit-action.schema.ts)
records session/group, aggregate/target IDs and table, operation, field path,
value, source/status and linked-entity grouping.
[PendingChangeWriter](../../../packages/infrastructure/persistence/src/persistence-typeorm-sqllite/services/pending-change-writer.ts)
and [target reducer](../../../packages/infrastructure/persistence/src/persistence-typeorm-sqllite/services/pending-target-reducer.ts)
maintain latest pending target state, not an append-only undo log. Compatible
operations combine/cancel; writes can be buffered. The
[UoW](../../../packages/api/src/infrastructure-wrapper/persistence/unit-of-work/typeorm-unit-of-work.ts)
flushes cached writes at transaction commit; reads needing pending state must
honor the writer/overlay boundary.

| Source | Default status | Meaning |
| --- | --- | --- |
| `AUTO_ROUTING` | `UNSTAGED` | Generated proposals; automatic preparation removes all current-session actions of this source, even previously staged ones. |
| `MANUAL` | `STAGED` | Graph/manual edits and explicit collision choices; preserved by automatic cleanup. |

Source is provenance; status is acceptance; group ID is command correlation;
aggregate ID is staging identity; target ID is row identity. Usecase root payloads
can carry `referencedComponents` and content-only `sgkvAssignments`: dependencies,
not ordinary UseCase columns.

A Keep existing collision choice carries only retained-topology references in a
MANUAL/STAGED root UPDATE. Commit still includes it in the staged projection and
dependency/orphan validation. The reducer recognizes this references-only manual
confirmation and preserves its source edit-action IDs; application consumes it
without updating a permanent row, after verifying complete staged-row coverage.
Failed commit retains it through rollback, while successful staged application or
discard removes it. Unstage changes status, not manual routing authority; unstaged
confirmations are excluded from commit and follow the normal session lifecycle.

Keep and a legitimate ISLAND promotion can coexist on the same usecase: the manual
confirmation remains in its root slot and the automatic type-only update uses the
`type` field slot (UNSTAGED by default). Staging the promotion lets commit reduce
both source actions into one physical type UPDATE and consume their staged IDs.
An unstaged promotion is not applied or consumed when the confirmation commits.

A selected replacement is a real MANUAL topology UPDATE and already owns its type
field. Later derived type maintenance reuses that field without converting the
dependency-bearing root to AUTO_ROUTING; its existing staged/unstaged status is
preserved. This prevents cleanup from erasing the selected topology or SGKV payload.

When commit-time ISLAND normalization stages pair-direction corrections, it reuses
an existing staged manual root carrying dependency references instead of creating a
conflicting empty whole-row marker. Real direction/type corrections are still
applied normally; Keep itself does not alter topology, but normal commit
normalization may correct it when required by the effective graph.

Effective reads apply overlay before mutable filters. SQL committed-state filters
alone can miss rows moved into scope or retain rows moved out. Candidate
augmentation/overlay must precede those filters; explicit committed reads are for
historical evidence. Shared [read-overlay documentation](../../read-overlay-design.md)
covers the general persistence machinery.

## Stage, unstage, discard and end

[Stage](../../../packages/core/src/application/edit-session/stage-usecases/stage-usecases.handler.ts)
and [unstage](../../../packages/core/src/application/edit-session/unstage-usecases/unstage-usecases.handler.ts)
change pending status by aggregate ID in a transaction. Missing IDs fail and roll
back. They do not validate a projection or implement orphan/delete-or-continue
review. Unstaging does not delete proposals.

[Discard](../../../packages/core/src/application/edit-session/discard-changes/discard-changes.handler.ts)
removes all pending session actions, regardless of status/source.
Its [persistence service](../../../packages/infrastructure/persistence/src/persistence-typeorm-sqllite/services/apply-changes/typeorm-discard-changes.service.ts)
only deletes that session's edit actions: it does not reduce/apply graph operations,
clear commit records or remove version baselines. Empty discard succeeds; deletion
and rollback use the handler-owned transaction. Selective discard is not supported.
[End session](../../../packages/core/src/application/edit-session/end-session/end-session.handler.ts)
rejects STAGED work, wipes UNSTAGED actions, then removes an uncommitted session
or retains a committed session as ended audit history. Start enforces one active
session per file without eagerly snapshotting versions.

## Commit workflow

[ApplyChangesHandler](../../../packages/core/src/application/edit-session/apply-changes/apply-changes.handler.ts)
owns this transaction:

1. Resolve subsystem chains, possibly adding MANUAL/STAGED canonical-parent edits.
   This is file-wide; even an otherwise empty commit can fail on an incomplete chain.
2. Load the staged `CommitProjection` through the UoW.
3. Validate and render IssueFacts inside the UoW. Failure becomes HTTP 422 with
   `COMMIT_VALIDATION_FAILED` and specific issues.
4. Stage successful island pair/type corrections as MANUAL edits.
5. Materialize missing accepted SGKV sets through staged subgraph writes.
6. Apply all current STAGED actions, including corrections/materialization, and commit.
7. Roll back every step on failure. If apply finds no staged rows, commit still
   succeeds and returns `noStagedChanges` warning.

The request does not select change IDs: all STAGED session actions participate.
There is no independent commit-check/preflight API.

### Projection and checks

[TypeOrmCommitProjectionQuery](../../../packages/infrastructure/persistence/src/persistence-typeorm-sqllite/services/apply-changes/typeorm-commit-projection.query.ts)
reduces STAGED-only rows onto committed data in memory, returning before/after
SG/link/UC snapshots, staged deletions/UC IDs, manual dependencies and SGKV
assignments. UNSTAGED proposals cannot repair a projected commit or contribute
SGKV materialization.

[CommitValidationService](../../../packages/core/src/application/edit-session/apply-changes/commit-validation/commit-validation.service.ts)
runs these checks in order and accumulates issues. Corrections are returned only
on complete success; validation does not rerun routing.

| Check | Meaning |
| --- | --- |
| (a) Island normalization | Compute pair reversals for staged created/updated ISLAND UCs. Type recomputation occurs with a pair correction, not as a universal type-only pass. |
| (b1) Created/updated UCs | Members exist; each pair has forward data, or control-only support when no reverse data contradicts the stored direction. This check does not independently enforce LINKED/EC type coherence. |
| (b2) Untouched committed UCs | Inspect **before** topology, since member deletion can remove after-membership/pairs. Block deleted members, newly lost support or LINKED direction. Updated/deleted UCs use their staged outcome. A redundant link deletion alone need not break a pair. |
| (c) Introduced orphans | Block `orphans(after) - orphans(before)` for SGs, intra-UC links and subsystems. Links count here when both endpoints belong to one UC. Existing orphans are tolerated. |
| (d) Manual dependencies | STAGED MANUAL UC edits retain referenced SGs/links. Stale dependencies expose `DeleteStaleManualUsecaseEditCommand` as a fix. |
| (e) SGKV content | Value definitions exist; an assignment does not choose different values for one key. Distinct UCs can choose different values for the same key on the same SG. |

See [validators](../../../packages/core/src/application/edit-session/apply-changes/commit-validation/).
For (b2), do not use only after-membership or let control support hide newly lost
LINKED direction. Do not assume (b1) has the same stricter type-coherence rule:
[its current tests](../../../packages/core/tests/unit/application/edit-session/apply-changes/commit-validation/new-usecase-validator.spec.ts)
explicitly accept control-only support on a LINKED UC. That differs from the older
type-coherence requirement and needs an intent decision, not a documentation
claim that rejection is already implemented. Island correction also does not
require the routing-time control-held reversal condition.

### SGKV materialization

[SgkvMaterializationService](../../../packages/core/src/application/edit-session/apply-changes/commit-validation/sgkv-materialization.service.ts)
canonicalizes `(SG ID, sorted unique value IDs)` and adds one SGKV per distinct
needed set through `SubgraphRepository.addSgkv`.

- Reuse exact order-independent sets; subsets/supersets are not matches.
  Duplicate existing records do not trigger another creation.
- Skip empty assignments and defensively skip deleted SGs (invalid staged UCs
  should already fail validation).
- Create inside commit, not discovery. Unstaging an assignment must not create it.
- Never delete existing SGKVs here. Download cleanup is pending.

### Applying and cleanup

[TypeOrmApplyChangesService](../../../packages/infrastructure/persistence/src/persistence-typeorm-sqllite/services/apply-changes/typeorm-apply-changes.service.ts)
selects staged rows, rejects duplicate change IDs, reduces by target table/system
ID and verifies coverage of every source action.
[Fixed-order execution](../../../packages/infrastructure/persistence/src/persistence-typeorm-sqllite/services/apply-changes/fixed-order-executor.ts)
uses dependency-ordered operation groups and requires each reduced action to run
once. New persistence must preserve metadata/target coverage and foreign-key-safe
order, not add a parallel apply path.

#### Reducer contract and payload rules

[ApplyEditActionReducer](../../../packages/infrastructure/persistence/src/persistence-typeorm-sqllite/services/apply-changes/apply-edit-action-reducer.ts)
groups rows by `(targetTable, targetSystemId)`, sorts group keys and emits one
flat [ReducedEditAction](../../../packages/infrastructure/persistence/src/persistence-typeorm-sqllite/services/apply-changes/apply-changes.types.ts)
per target row. Each action contains table name, CREATE/UPDATE/DELETE operation,
target system ID, optional persisted values and contributing source change IDs.
Aggregate ID is not physical row identity. Relationship rows also use their own
synthetic system IDs; apply does not expand virtual parent fields or composite keys.

The pending writer already resolves operation history. Mixed operations for one
target, `NONE`, overlapping persisted fields and an empty persisted UPDATE fail
instead of producing a no-op or silently choosing a value. Disjoint field actions
can merge. A supplied payload `systemId` must match the target and is removed
from merged values; DELETE must have no persisted values.

Payload keys use TypeORM **property names**, not physical snake-case columns.
Target metadata must expose `systemId`; unknown properties are rejected. The
current sanitizer removes UC `referencedComponents`/`sgkvAssignments` and
`SubsystemDataLink.linkType` before persistence. UC dependencies/assignments have
already been checked/consumed by the handler; sanitizer removal is not their
validation. A metadata-only UPDATE still needs a persisted field to be executable.

Reduction checks persistence shape, not complete graph validity or target-row
existence. Domain checks, transaction handling and database constraints remain
separate. Selected/source ID coverage is checked both by the reducer and at the
apply-service boundary so no selected action is lost before cleanup.

#### Fixed execution order and extension points

`executeReducedEditActionsInFixedOrder` calls four blocks sequentially:

1. `executeRuntimeAndDataDeletes`: remove explicit child/relationship rows before
   their parents. Database cascades can remove additional committed children.
2. `executeDefinitionUpdatesAndCreates`: establish definitions before runtime
   entities reference them, preserving parent-to-child definition order.
3. `executeRuntimeAndDataUpdatesAndCreates`: execute the explicit family order,
   including UC roots before their new relationship rows.
4. `executeDefinitionDeletes`: remove definitions last, with child-to-parent
   ordering within the relevant families.

The [executor source](../../../packages/infrastructure/persistence/src/persistence-typeorm-sqllite/services/apply-changes/fixed-order-executor.ts)
owns the exact table order, supported-table lists and family arrays. Do not copy
that evolving catalogue into a parallel document or introduce a runtime scheduler.
Each table/operation step preserves reducer order within its matches; an empty
step naturally does nothing.

Before writing, the executor checks supported targets, UPDATE/DELETE value shape
and repository availability. `executeTableOperation` uses explicit `insert`,
`update` or `delete` by system ID, not `save`. Execution records must show exactly
one call for each reduced action before cleanup. When adding a persistent target,
check metadata, reducer sanitization if needed, supported-table membership,
operation placement and FK-safe order, then test coverage and exactly-once
execution. Staged relationship actions remain independent of any parent cascade.

Cleanup deletes exactly selected STAGED IDs, checks deleted count and no staged
actions remaining, and leaves UNSTAGED actions alone. Failures roll back execution
and cleanup. This is not the old history/stale-row or six-phase scheduler design.
Version baselines are captured lazily but not compared during apply; see the
[concurrency question](architecture.md#implementation-gaps-and-open-questions).

## Tests and investigation

- [Commit unit tests](../../../packages/core/tests/unit/application/edit-session/apply-changes/)
  cover order, rollback, corrections, orphans, dependencies and SGKV behavior.
- [Apply/projection integration](../../../packages/infrastructure/persistence/tests/integration/apply-changes/)
  covers staged scope, reduction, execution, projection and cleanup.
- [Edit-session integration](../../../packages/infrastructure/persistence/tests/integration/edit-session/)
  covers overlays/staging and baseline capture.
- [Commit-safety E2E](../../../packages/api/tests/e2e/edit-session/commit-safety.e2e-spec.ts)
  verifies SGKV creation/reuse, manual dependency fix/retry and existing-orphan tolerance.
- [Apply/discard](../../../packages/api/tests/e2e/edit-session/apply-discard-changes.e2e-spec.ts)
  and [end-session](../../../packages/api/tests/e2e/edit-session/end-session.e2e-spec.ts)
  cover HTTP/lifecycle behavior.

Compare staged rows and before/after projection first. Inspect source/aggregate,
coverage, references/assignments, correction writes and execution order. Visible
UNSTAGED proposals cannot repair committed state. Verify rollback of both graph
rows and pending actions, not only the returned issue.

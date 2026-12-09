<!--
 Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 SPDX-License-Identifier: BSD-3-Clause
-->

# Phase 11: Routing change staging

[Phase index](README.md) · Previous: [Orphan validation](10-orphan-validation.md) ·
Next: [Response builder](12-response-builder.md)

## What "staging" means here

[RoutingChangeStagingPhase.run](../../../../packages/core/src/application/usecase-designer/use-case-creator/phases/routing-change-staging/routing-change-staging.phase.ts)
converts finalized decisions/candidates into **pending edit actions**. It does not
apply graph changes to committed tables or run the HTTP stage-usecases operation.
AUTO_ROUTING proposals default UNSTAGED; MANUAL writes default STAGED through
the pending-write policy.

It requires Phase 2 analysis and receives UoW/ID generation. It uses Phase 3
transitions and Phase 9 classifications. There is no own transaction: the create
handler's transaction protects all issued writes and later response reads.

## Shared staging state and output

Build a `StagingState` with UC repository, mode-derived source and a descriptor
Map keyed by UC system ID. Run topology staging first, then candidate staging.
Only after both succeed append Map values to `context.emittedUcChanges`.

A descriptor is `{systemId, changeId, operation, source}` for a canonical root
UC edit. It is not every membership/pair row action or a before/after snapshot.
A later descriptor for the same UC replaces its Map value; Map insertion order
is not a separate numeric-sort guarantee. A null repository ref emits no descriptor.

## TopologyChangeStager: preserve write order

Read [topology-change-stager.ts](../../../../packages/core/src/application/usecase-designer/use-case-creator/phases/routing-change-staging/topology-change-stager.ts):

| Order | Decision/input | Repository operation |
| --- | --- | --- |
| 1 | MDF normalization, sorted UC ID | Apply finalized member/pair delta and SGKV assignments |
| 2 | Control-pair removal, sorted UC ID | Remove unsupported pairs |
| 3 | Delete/reconstruct, sorted UC ID | Stage UC deletion; paths are for later candidates, not writes here |
| 4 | Preserve, sorted UC ID | Drop recorded members and their incident pairs |
| 5 | Transition-to-island, sorted UC ID | Drop recorded members/pairs and set ISLAND |
| 6 | Phase 3 island transitions, supplied order | Remove old reversed pairs, add corrected/bridge pairs and members, set LINKED |

MDF delta construction uses the shared finalized structural change. Type is
included only if it differs from the original UC. Ordinary island degradation
and later promotion are separate ordered writes; descriptor coalescing ties the
response to the final pending root action rather than every intermediate operation.

Before structural writes, validate **added pair endpoints** against retained plus
added members. A missing endpoint returns a staging issue. This is not a full
repeat of earlier data-support/KV validation over every existing pair.

## ClassifiedCandidateStager: mode-specific writes

Read [classified-candidate-stager.ts](../../../../packages/core/src/application/usecase-designer/use-case-creator/phases/routing-change-staging/classified-candidate-stager.ts).
AUTO walks classifications in supplied order:

- **EXACT_MATCH:** no write; it can still coexist with topology writes made by
  the first stager for that same UC.
- **INTERIOR_EXTENSION:** add new members and reconcile incoming/current pairs,
  carry `cancelPendingDelete`, attach SGKV additions and record UPDATE.
- **CREATE:** obtain a file-scoped ID, require automatic/bridge candidate kind,
  validate pair endpoints, construct `UseCase` from GKV/members/pairs and computed
  candidate type, then create root/junction pending edits.

### Pair reconciliation uses historical direction

`reconcilePairs` compares data-backed pairs by exact directed keys. A stored
direction without **committed** data support is treated as direction-neutral and
compared by unordered endpoints. The committed reference matters: deleting a
data link in this session does not retroactively make its stored direction arbitrary.

Return added/removed pairs rather than blindly replacing both orientations.
A reverse-stored control relationship should not be duplicated or removed merely
because the new candidate uses canonical ordering.

### Manual creates retain dependency evidence

MANUAL rejects interior extensions as an invariant violation. Exact matches do
nothing. Creates require a manual candidate, validate endpoints and gather
sorted unique referenced SG/data/control IDs from the **explicit topology**.
Compute manual type, allocate a UC ID and create with references and SGKV additions.
This is why later routing/commit can detect a manual UC whose supporting link vanished.

## SGKV payloads and repository boundary

[collectUsecaseSgkvAdditions](../../../../packages/core/src/application/usecase-designer/use-case-creator/shared/routing-sgkv-assignments.ts)
collects each candidate member's sorted unique value IDs and deduplicates identical
`(SG, value set)` assignments. Empty sets can remain in this metadata; commit's
materializer skips them. This helper is not SGKV persistence or complete GKV validation.

The [UsecaseRepository contract](../../../../packages/core/src/application/ports/persistence/repositories/usecase/usecase.repository.ts)
owns create/structural/delete root refs. Its
[TypeORM adapter](../../../../packages/infrastructure/persistence/src/persistence-typeorm-sqllite/repositories/usecase/use-case.repository.ts)
writes through the latest-state pending writer, including relationship actions
and root payload metadata. Keep source, status, aggregate ID, target row and
command group distinct; see [pending-write design](../../design/commit.md#pending-write-model).

## Worked example

UC `100` formerly stored `10 -> 30`; Phase 2 has finalized MDF replacement through
`20`. Topology staging keeps ID `100`, adds member `20`, removes `10 -> 30`, adds
`10 -> 20` and `20 -> 30`, and records the repository's root UPDATE ref. If Phase
9 classified that projected shape as exact, candidate staging adds no second
write. The final descriptor still identifies the normalization update.

For an ordinary accepted extension following a deletion decision, topology
staging first issues deletion; candidate staging carries `cancelPendingDelete`
to restore compatible existing identity. Reordering these writes changes semantics.

## Failure and debugging

A later stager can fail after earlier writes were issued. Local descriptor
publication is atomic, but **database rollback comes from the handler**, not the
Map or phase. Repository exceptions and returned pair-validation issues both
stop the engine and cause handler rollback.

Inspect stager order, source, delta endpoints, historical data support, canceled
deletion, SGKV/reference payload and returned root refs. If writes appear without
response descriptors, check a later failure/null ref and rollback before adding
new snapshot logic. Exact-match no-op is not proof the first stager wrote nothing.

## Tests

[Phase staging tests](../../../../packages/core/tests/unit/application/usecase-designer/use-case-creator/phases/routing-change-staging/routing-change-staging.phase.spec.ts)
cover descriptors, assignments, exact-match no-write, extension/control-direction
reconciliation, MDF identity and combined writes. The
[topology stager suite](../../../../packages/core/tests/unit/application/usecase-designer/use-case-creator/phases/routing-change-staging/topology-change-stager.spec.ts)
checks ordering; [candidate stager tests](../../../../packages/core/tests/unit/application/usecase-designer/use-case-creator/phases/routing-change-staging/classified-candidate-stager.spec.ts)
exercise classification branches. Run handler rollback tests for changes that
alter failure timing, not only isolated stager tests.

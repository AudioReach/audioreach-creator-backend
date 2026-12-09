<!--
 Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 SPDX-License-Identifier: BSD-3-Clause
-->

# Phase 0: Input normalization and snapshot preparation

[Phase index](README.md) · Next: [Pre-validation](01-pre-validation.md)

## Why this step exists

HTTP requests contain strings, link IDs may refer to subsystem segments, and
pending edits change the effective graph. Preparation turns those inputs into
the numeric, session-aware `RoutingInput` used by every engine phase. It runs in
the create handler's transaction, before `RoutingContext` is constructed.

Start with [CreateUsecasesHandler.handle](../../../../packages/core/src/application/usecase-designer/use-case-creator/create-usecases/create-usecases.handler.ts)
or [CreateManualUsecasesHandler.handle](../../../../packages/core/src/application/usecase-designer/use-case-creator/create-manual-usecases/create-manual-usecases.handler.ts).
Both parse active SG IDs and reject duplicate selections before starting a
transaction. Request-shape validation is separate from this semantic preparation.

## Inputs and outputs

The raw fields are active SGs and `valueSystemIds: string[][]`, included data and
control IDs, and optional automatic `usecaseSystemIds`. The handler also has the
file ID, UoW and ID-generation port.

The [input contracts](../../../../packages/core/src/application/usecase-designer/use-case-creator/contracts/routing-input.ts)
separate normalized selection, selected existing usecases, graph snapshot and
active manual edits. Manual input adds an assembled `manualTopology`.

Preparation performs repository reads **and may write pending edits**. It is not
a pure parser. It does not apply those edits to committed graph tables.

## Walk through the automatic path

Read [AutoRoutingPreparationService](../../../../packages/core/src/application/usecase-designer/use-case-creator/services/auto-routing-preparation.service.ts)
in this order:

1. `prepareFromRawInput` resolves subsystem chains for the whole session file.
   [SubsystemLinkResolutionService](../../../../packages/core/src/application/usecase-designer/use-case-creator/services/subsystem-link-resolution.service.ts)
   reads unresolved data/control segments and node topology. Incomplete chains
   return issues before canonical writes; complete chains create normal canonical
   links and attach their IDs to existing segments as MANUAL changes.
2. [resolveRoutingLinkSelection](../../../../packages/core/src/application/usecase-designer/use-case-creator/services/routing-link-selection-resolver.ts)
   parses SG/value IDs and resolves the two included link arrays in parallel.
   `findCanonicalLinks` accepts either a direct link or segment ID. The shared
   [canonical resolver](../../../../packages/infrastructure/persistence/src/persistence-typeorm-sqllite/queries/link/resolve-canonical-links.ts)
   loads segment parents, deduplicates canonical links and reports missing IDs.
3. `prepareCanonicalSelection` deletes **all current-session AUTO_ROUTING actions**,
   including previously staged actions and actions outside this request's scope.
   Manual actions remain. Cleanup is inside the transaction and rolls back if
   any later preparation/phase/details read fails.
4. [readRoutingGraphEdits](../../../../packages/core/src/application/usecase-designer/use-case-creator/shared/read-routing-graph-edits.ts)
   reads added/deleted SG/data/control entities. These are impact evidence, not
   the already-filtered routable graph.
5. Load optional selected existing usecases and active manual UC edits. Missing
   selected usecases fail; omitted/empty selection yields no selected-usecase
   context. Internally the field is `selectedUsecaseSystemIds`.
6. Call shared snapshot preparation, then construct `AutoRoutingInput`.

Collision replay enters `prepareFromSelection` with already-normalized numeric
selection; it still resolves chains and repeats canonical preparation/cleanup.
It does not trust a previously saved graph snapshot.

## Shared snapshot construction

[prepareRoutingSnapshot](../../../../packages/core/src/application/usecase-designer/use-case-creator/services/prepare-routing-snapshot.ts)
first removes session-deleted SGs from effective active selection. Automatic mode
then runs [addition closure](../../../../packages/core/src/application/usecase-designer/use-case-creator/shared/validate-routing-addition-closure.ts)
against the request and effective edits; missing declared additions block.
Manual mode skips this global check.

[RoutingGraphSnapshotBuilder.build](../../../../packages/core/src/application/usecase-designer/use-case-creator/services/routing-graph-snapshot-builder.ts)
loads overlay links, committed UCs and committed data links, then SG aggregates
needed for selected and catalog membership. Missing selected SGs and malformed
in-scope data endpoints fail. It classifies selected effective and deleted MDFs
and filters routable links by **both active endpoints and explicit canonical ID
inclusion**.

The resulting views are intentionally different:

| View | What later phases should use it for |
| --- | --- |
| `subgraphs`, routable links | This run's topology and requested SGKV content |
| Overlay link catalogs | Effective support/coverage beyond request inclusion |
| Committed UCs/data links | Historical matching and direction evidence |
| `sessionEdits` | Intentional additions/deletions, not request omissions |
| `mdf.effective`, `mdf.deleted` | Live pass-through membership versus historical deleted-MDF evidence |

Collections are copied/frozen, but domain objects and Set contents must still be
treated as read-only. The [design snapshot contract](../../design/routing.md#snapshot-boundary)
is authoritative. Its [gap register](../../design/architecture.md#implementation-gaps-and-open-questions)
explains the current mismatch between catalog loading and EC MDF classification.

## What manual preparation changes

The manual handler resolves chains/IDs and reads edits/manual UCs without
automatic cleanup. It uses an empty selected-usecase list, shares snapshot
construction, then calls
[assembleManualTopology](../../../../packages/core/src/application/usecase-designer/use-case-creator/create-manual-usecases/manual-topology-assembler.ts).

The assembler groups included data by directed SG pair and control by unordered
pair. Matching control support attaches to data pairs; remaining control-only
pairs use ascending endpoint IDs. It rejects data-derived directed cycles and
retains active SGs not incident to any pair as isolated members. Phase 8 expands
one union of all members, not a separate UC for every isolated SG.

## Worked example

Suppose canonical link `300` connects SGs `10 -> 20` and has segments `301,302`.
The caller includes `["300","301","302"]`; normalized selection contains only
canonical ID `300`. Both active endpoints are needed for it to be routable.
If the caller omits the link, it is absent from routable links but can remain in
the full overlay catalog. If a segment has no effective parent, resolution fails
rather than interpreting it as an omitted link.

## Where to debug and what to test

- Failure before Phase 1: inspect chain issues, parsed IDs, duplicate SGs, selected
  UC lookup and automatic addition closure, in that order.
- Unexpected missing edge: compare raw segment ID, resolved canonical ID,
  inclusion set and active endpoint scope before blaming DFS.
- Unexpected lost proposals: inspect cleanup source/session filters and whether
  the command later rolled back. Staged AUTO_ROUTING actions are not exempt.
- Manual extra/missing members: inspect assembled pairs and isolated list, not
  the old server-discovery assumptions.

Read [selection tests](../../../../packages/core/tests/unit/application/usecase-designer/use-case-creator/services/resolve-routing-link-selection.spec.ts)
for canonicalization, [snapshot tests](../../../../packages/core/tests/unit/application/usecase-designer/use-case-creator/services/routing-graph-snapshot-builder.spec.ts)
for view separation/MDF handling, [automatic handler tests](../../../../packages/core/tests/unit/application/usecase-designer/use-case-creator/create-usecases/create-usecases.handler.spec.ts)
for preparation/rollback order, and [manual assembly tests](../../../../packages/core/tests/unit/application/usecase-designer/use-case-creator/create-manual-usecases/assemble-manual-topology.spec.ts)
for explicit topology and cycles.

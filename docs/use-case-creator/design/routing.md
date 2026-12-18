<!--
 Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 SPDX-License-Identifier: BSD-3-Clause
-->

# Routing design and invariants

[Architecture](architecture.md) owns transactions and extension boundaries;
[commit](commit.md) owns acceptance; the [feature guide](../wiki/README.md) owns client usage.
This document owns shared routing contracts and cross-phase invariants. The
[phase walkthroughs](../wiki/phases/README.md) own detailed local algorithms,
helper branches, worked examples and debugging guidance for new developers.

## Structures and preparation

[UseCase](../../../packages/core/src/domain/entities/usecase-data/usecase/usecase.ts)
stores system/file IDs, `keyVector.valueSystemIds`, unique member SGs and directed
pairs, alias/category metadata, and internal type. Pairs store no provenance;
directed data support distinguishes routing from control relationships. IDs are
numeric internally and strings at REST boundaries.

[Contracts](../../../packages/core/src/application/usecase-designer/use-case-creator/contracts/)
own raw command input, normalized selection, snapshot, phase state, outcomes and
collision types. `RoutingSelection` contains numeric active SG IDs with
`sgkvs: number[][]`, canonical included data/control IDs, and optional automatic
`selectedUsecaseSystemIds`. The REST field is named `usecaseSystemIds`.

### Subsystem chains and input IDs

[SubsystemLinkResolutionService](../../../packages/core/src/application/usecase-designer/use-case-creator/services/subsystem-link-resolution.service.ts)
runs before both create modes and commit. It reads unresolved segments/topology
for the **whole session file**, not just included links. Incomplete chains block
before canonical writes; complete chains create normal links and attach parent
IDs to existing segments through MANUAL edits. It uses `IdGenerationPort` and
does not own transactions.

The domain data resolver follows directed module chains with branch-local
dead-end/cycle detection; the control resolver follows port-compatible undirected
chains and deduplicates results. Neither is automatic subgraph DFS. Boundary
segment generation during link creation is separate too; see the
[boundary path service](../../../packages/core/src/domain/services/subsystem-data-links/subsystem-boundary-path.service.ts).

[resolveRoutingLinkSelection](../../../packages/core/src/application/usecase-designer/use-case-creator/services/routing-link-selection-resolver.ts)
parses strings and calls link repositories' `findCanonicalLinks`.
[resolveCanonicalLinks](../../../packages/infrastructure/persistence/src/persistence-typeorm-sqllite/queries/link/resolve-canonical-links.ts)
accepts direct/segment IDs, loads parents and deduplicates canonical results.
Missing/deleted segments, null parents or missing effective parents fail lookup;
chain resolution does not make arbitrary stale IDs valid.

### Mode preparation

- [Automatic preparation](../../../packages/core/src/application/usecase-designer/use-case-creator/services/auto-routing-preparation.service.ts)
  resolves chains/IDs, removes current-session AUTO_ROUTING actions, reads graph
  edits, optional selected usecases and active manual edits. Cleanup is
  session-wide, not scope- or UNSTAGED-only; a failed run rolls it back.
- [Manual handler](../../../packages/core/src/application/usecase-designer/use-case-creator/create-manual-usecases/create-manual-usecases.handler.ts)
  resolves chains/IDs and reads graph/manual edits without automatic cleanup.
  It has no selected-usecase list and assembles topology before the engine.
- Shared [snapshot preparation](../../../packages/core/src/application/usecase-designer/use-case-creator/services/prepare-routing-snapshot.ts)
  removes session-deleted active SGs, checks automatic addition closure, and
  builds the snapshot. Manual skips global addition closure.

### Snapshot boundary

[RoutingGraphSnapshotBuilder](../../../packages/core/src/application/usecase-designer/use-case-creator/services/routing-graph-snapshot-builder.ts)
produces these deliberately different views:

| Field | Contract |
| --- | --- |
| `subgraphs` | Effective selected aggregates and requested SGKV content. |
| `routableDataLinks`, `routableControlLinks` | Effective intra-usecase links with active endpoints and explicitly included canonical ID. |
| `overlayDataLinks`, `overlayControlLinks` | Full effective intra-usecase catalogs, not request-filtered; validation/support evidence. |
| `committedUsecases`, `committedDataLinks` | Explicit committed reads for matching and historical direction. |
| `sessionEdits` | Added/deleted SG/data/control entities; deleted entities are evidence, not routable. |
| `mdf.effective`, `mdf.deleted` | Selected effective MDF IDs and committed MDF identity of deleted SGs, respectively. Deleted identity never makes a node traversable. |

MDF classification is application policy: exactly IPC TX/RX modules identified by
definition **natural IDs**, not system IDs. Catalog SGs outside selection are
loaded but not all classified; see the [EC/MDF gap](architecture.md#implementation-gaps-and-open-questions).
Collections/value arrays are copied/frozen; borrowed entities and JavaScript Set
contents are not deeply immutable. Phases must not mutate inputs. `RoutingContext`
is a new mutable output container for each run.

## Ordered engine workflow

[RoutingEngine.run](../../../packages/core/src/application/usecase-designer/use-case-creator/engine/routing-engine.ts)
runs these phases in order and stops at the first failure:

| Phase | Responsibility / output | Manual behavior |
| --- | --- | --- |
| [1. Pre-validation](../wiki/phases/01-pre-validation.md) | Integrity, MDF no-values, manual dependencies, EC cardinality; isolated-SG warnings. | Shared checks. |
| [2. Topology change analysis](../wiki/phases/02-topology-change-analysis.md) | Committed impacts, MDF rewrites, deletion gate, reconstruction, control-removal/island decisions. | No automatic deletion reconciliation. |
| [3. Island transition](../wiki/phases/03-island-transition.md) | Complete direction/MDF bridge changes; no partial transition. | Skipped. |
| [4. KV resolution](../wiki/phases/04-kv-resolution.md) | Requested content/committed baseline, key/value validation, MDF empty canonicalization. | Shared resolution. |
| [5. Seed detection](../wiki/phases/05-seed-detection.md) | Incremental seeds, or supplied scope without selected-usecase context; MDF handling. | Skipped. |
| [6. Cone computation](../wiki/phases/06-cone-computation.md) | Weak/bidirectional closure and directed roots. | Skipped. |
| [7. DFS routing](../wiki/phases/07-dfs-routing.md) | Deterministic paths, cycle warnings, EC boundaries and reconstruction paths. | Skipped; topology assembled already. |
| [8. Combination expansion](../wiki/phases/08-combination-expansion.md) | Conflict-pruned SGKV products, automatic/EC candidates, control augmentation. | One topology over pair endpoints and isolated members. |
| [9. Classification](../wiki/phases/09-classification.md) | Exact match, interior extension, create, grouped collision and manual precedence. | Exact match/create or conflict; no interior extension. |
| [10. Orphan validation](../wiki/phases/10-orphan-validation.md) | Project coverage; orphan warnings and blocking inter-usecase endpoint coverage. | Shared diagnostics. |
| [11. Routing change staging](../wiki/phases/11-routing-change-staging.md) | Persist coherent topology/candidate deltas and root descriptors. | MANUAL writes with dependencies/assignments. |
| [12. Response builder](../wiki/phases/12-response-builder.md) | Descriptors and ambient group ID; rendered issues travel on the engine Result. | Shared outcome. |

Implementations are in [phases/](../../../packages/core/src/application/usecase-designer/use-case-creator/phases/).
Phases 1–10 do not write proposals, but preparation can already write/clean up.
Phase 2 receives subgraph reads, Phase 4 subgraph/value reads, Phase 10 subsystem
reads, and Phase 11 UoW/ID generation. Other algorithms use prepared state, not
ad hoc repository reads.

### Traversal and combinations

Keep region discovery, directed path discovery and value combination expansion
separate. [Phase 6](../wiki/phases/06-cone-computation.md) computes weak closure;
[Phase 7](../wiki/phases/07-dfs-routing.md) discovers bounded directed paths;
[Phase 8](../wiki/phases/08-combination-expansion.md) expands compatible assignments
and restores complete physical EC bridge topology. Control augmentation cannot
become an automatic traversal edge. The linked pages own ordering, pruning and
publication details; [Phase 9](../wiki/phases/09-classification.md) owns bridge suppression.

### Manual topology

Manual topology is assembled from included links in
[preparation](../wiki/phases/00-input-normalization.md#what-manual-preparation-changes).
[Phase 8](../wiki/phases/08-combination-expansion.md#manual-branch) expands one
union of all members, not separate components or one UC per isolated SG.
[Phase 9](../wiki/phases/09-classification.md#manual-walkthrough) matches exact
same-GKV topology and rejects different topology. The old selected-pair whitelist
and server-side all-links discovery do not run.

## Reconciliation invariants

- [Deletion gate](../../../packages/core/src/application/usecase-designer/use-case-creator/phases/topology-change-analysis/topology-gate-validator.ts)
  checks optional affected-usecase acknowledgment before surviving member/link
  inclusion, aggregating missing scope rather than reconstructing incomplete input.
- Decisions use committed members/pairs and overlay/edit support. Parallel links
  can preserve a pair. Classification uses projected topology; a valid interior
  extension can cancel deletion. A deleted link does not automatically delete its UC.
- Pure MDF expansion replaces a direct pair with an unambiguous MDF-only chain.
  Collapse requires a committed directed chain through deleted MDF interiors and
  an added forward direct link with matching normal/EC semantics. Reverse ambiguity,
  branching, control-only evidence, competing topology or incompatible type uses
  ordinary reconciliation instead.
- MDF normalization is atomic per UC and respects active manual topology. Share
  its projection between classification, orphan coverage and staging. Eligible
  normalization alone is exempt from affected-usecase acknowledgment.
- Island reversal requires absent forward data, present reverse data and control
  support. MDF bridge completion must satisfy every required pair or emits no transition.
- Benign control removal trims unsupported control pairs only; unrelated
  data/GKV/member changes still use ordinary reconciliation.

## Type semantics

Authority: [usecase-type-classifier](../../../packages/core/src/application/usecase-designer/use-case-creator/shared/usecase-type-classifier.ts).
Type is topology classification, not edit source.

| Path | Current rule |
| --- | --- |
| General/automatic support | EC data wins; zero pairs returns LINKED; otherwise any member without incident supported data pairs yields ISLAND, else LINKED. Automatic candidates supply data pairs, not augmented control pairs. |
| EC bridge candidate | Bridge intent is authoritative: EC. |
| Manual candidate | EC data wins; otherwise any isolated member **or any control participation**, even alongside data, yields ISLAND; else LINKED. |

Classifiers are not interchangeable; isolated warnings do not prove stored type.
See [open questions](architecture.md#implementation-gaps-and-open-questions).

## Same-GKV groups and replay

[SameGkvCollisionService](../../../packages/core/src/application/usecase-designer/use-case-creator/phases/classification/same-gkv-collision.service.ts)
groups canonical GKV sets, sorts/deduplicates topology and selects the lowest-ID
committed comparison when legacy duplicates exist. One active manual override
suppresses automatic candidates; multiple overrides fail. This is routing policy,
not proof of a database uniqueness constraint or complete legacy cleanup.

Groups contain all alternatives, not arbitrary pairwise decisions. UUID-v5 IDs
derive from canonical GKV/sorted alternatives. Any classification failure prevents
publication of successful classifications to staging.

[Collision handler](../../../packages/core/src/application/usecase-designer/use-case-creator/resolve-same-gkv-collision/resolve-same-gkv-collision.handler.ts)
repeats automatic preparation and Phases 1–8, then classifies once. The engine
looks for the requested group even if other groups failed. Missing group/choice is
stale. It does not run the ordinary Phase 11/12 path for a single fix.

| Wire mode | Effect |
| --- | --- |
| `KEEP_EXISTING` | Requires an existing alternative; records a session-scoped MANUAL/STAGED root UPDATE confirmation without changing identity, GKV, members, pairs, type, alias or categories. |
| `SELECT_CANDIDATE` | Replaces an existing owner's topology with the selected alternative as a MANUAL UPDATE, retaining its ID, GKV, alias and categories. Creates a fresh MANUAL UC only when no owner exists. |
| `MERGE_ALL` | Unions candidates and existing topology; updates existing identity when present, otherwise creates a MANUAL UC. Deduplicates data directions/control relationships. |

The [stager](../../../packages/core/src/application/usecase-designer/use-case-creator/resolve-same-gkv-collision/same-gkv-collision-resolution-stager.ts)
records references/SGKV additions. Fixes are MANUAL/STAGED and survive automatic
cleanup. Replay uses canonical numeric selection, not fabricated topology or old
exclusion arrays. It protects choices, not all concurrency races.

Keep references only the retained topology and copies no rejected candidate SGKV
assignments. The confirmation lets the same routing input proceed beyond the
resolved collision to orphan validation. Rejected graph components are not
deleted: coverage uses all effective usecases, and data links require their real
directed pair, not just endpoint membership. Dependency/stale-choice checks still
apply. The confirmation survives rerouting and failed commit; successful staged
application or discard removes it. No post-commit resolution record is retained.

Keep selects the existing owner; it does not freeze legitimate type promotion.
Automatic type-only updates use a separate `type` field slot with AUTO_ROUTING
source, while the confirmation remains a MANUAL root action. Rerouting can report
a real promotion UPDATE for the same usecase ID; it does not re-emit the confirmation
as a new update. Automatic cleanup replaces the generated proposal, not the Keep
decision. Commit-time direction normalization and safety validation still run.

Selection removes obsolete memberships and directed pairs, retains shared ones,
and adds only the selected topology's missing relationships. Graph components are
not deleted. Type and SGKV/dependency payloads come from the selected candidate;
control-link dependencies use subgraph endpoints rather than peer module IDs.
Maintenance phases evaluate the effective MANUAL replacement, not obsolete
committed topology. Ordinary committed deletion impacts still enforce FR-DEL-02.
Derived type maintenance preserves a dependency-bearing MANUAL root that already
owns its type field; references-only Keep roots still use a separate AUTO type slot.

## Tests and investigation

- [Routing unit tests](../../../packages/core/tests/unit/application/usecase-designer/use-case-creator/)
  cover phases, preparation, assembly, augmentation and collision contracts.
- [Engine regressions](../../../packages/core/tests/unit/application/usecase-designer/use-case-creator/engine/)
  exercise MDF/deletion/EC interactions that isolated phases cannot establish.
- [Selection tests](../../../packages/core/tests/unit/application/usecase-designer/use-case-creator/services/resolve-routing-link-selection.spec.ts)
  cover canonical and segment IDs.
- [Automatic E2E](../../../packages/api/tests/e2e/project/create-usecases.e2e-spec.ts)
  and [manual E2E](../../../packages/api/tests/e2e/project/create-manual-usecases.e2e-spec.ts)
  cover activation, response shape and incomplete-chain failures.

Capture request inclusion, session/source/status/group, committed topology,
overlay links and deletion evidence. Follow normalization → snapshot → failing
phase → projected topology → pending writer → details read. For EC/MDF failures
inspect the actual MDF set reaching logical validation; for GKV collisions inspect
the full catalog/manual overrides, not only selected IDs.

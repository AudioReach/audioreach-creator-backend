<!--
 Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 SPDX-License-Identifier: BSD-3-Clause
-->

# Phase 7: DFS routing

[Phase index](README.md) · Previous: [Cone computation](06-cone-computation.md) ·
Next: [Combination expansion](08-combination-expansion.md)

## Purpose and state

[DfsRoutingPhase.run](../../../../packages/core/src/application/usecase-designer/use-case-creator/phases/dfs-routing/dfs-routing.phase.ts)
turns the automatic cone into ordered paths. It does not choose SGKV alternatives
or create UCs. Phase 8 expands paths into candidates.

AUTO requires `context.cones`, and later requires Phase 2 analysis to append
reconstruction paths. Missing state throws. MANUAL returns immediately, leaving
existing `dfsPaths` unchanged. There are no repository reads/writes here.

A [DfsPath](../../../../packages/core/src/application/usecase-designer/use-case-creator/contracts/routing-state.ts)
contains `subgraphSystemIds`, `termination` and `ecBoundaryLinkId`. Termination
is `NATURAL_LEAF`, `CYCLE` or `EC_BOUNDARY`. The EC ID correlates a boundary with
a logical connection; it is not an additional SG in the path.

## Build the directed graph

The phase creates outgoing edge maps and incoming neighbor Sets for every cone
SG, then adds:

1. Directed NORMAL links with both endpoints in the cone.
2. Logical EC edges produced from routable data links and `mdf.effective` by
   [logicalEcConnections](../../../../packages/core/src/application/usecase-designer/use-case-creator/shared/logical-ec-connections.ts).

Normal edge keys combine destination with a NORMAL marker, collapsing parallel
normal links to one traversal edge. EC keys also contain representative physical
link ID, keeping distinct logical EC connections separate.

Sort outgoing edges by normal-before-EC, destination ID, then representative ID.
Also sort deduplicated incoming/outgoing neighbors for weak-component discovery.
Control links do not enter this graph, and inter-usecase links are not normal or
EC traversal edges.

### Physical versus logical EC chains

The EC helper collapses only non-branching 1-in/1-out MDF interiors. It preserves
the complete physical SG/link path in the connection model while Phase 7 sees a
single logical left-to-right edge. Branches/merges and MDF cycles stay split for
cardinality/path rejection. The full physical bridge members return in Phase 8.

## Choose traversal starts

`traverseAllComponents` visits sorted cone roots first, skipping roots already
covered. Then, while uncovered IDs remain, it collects the weak component around
the lowest uncovered ID and starts at its lowest uncovered member.

That fallback is essential for rootless cycles. It is not permission to widen
scope: every graph endpoint/start is still a cone member.

## Follow DfsPathTraverser

Read [dfs-path-traverser.ts](../../../../packages/core/src/application/usecase-designer/use-case-creator/phases/dfs-routing/dfs-path-traverser.ts).
Keep its two different visited concepts separate:

- `coveredSubgraphIds` chooses whether another component/root start is needed.
- The branch's active-path Set detects cycles. It does **not** globally prohibit
  another branch from traversing the same SG, so converging routes are retained.

### Normal edges and leaves

Mark the current SG covered, then visit outgoing edges in sorted order. A normal
destination already in the active path emits a cycle-terminated **current path**
and a cycle warning. Do not append the repeated destination. Otherwise recurse
with an extended path and branch-local Set.

At a natural leaf, emit paths of at least two SGs. An EC right-side traversal can
explicitly allow a singleton leaf; an ordinary isolated root does not emit a
natural-leaf path. This rule is about leaf output, not every possible termination.

### EC boundaries

For the first EC crossing on a branch:

1. Emit the left path ending at the current SG as `EC_BOUNDARY`, with its
   representative link ID.
2. Begin independent right-side traversal at the EC destination, with a fresh
   active path and permission for a singleton leaf.
3. Remember the representative/destination key in `traversedRightSides`, avoiding
   duplicate right traversal when several left paths converge on one connection.

A second EC connection reached after a crossing records a blocking issue instead
of traversing it. Normal graph cycles warn; multiple EC crossings fail.

## Publish only after validation

The phase accumulates `discoveredPaths`, `cycleWarnings` and `ecIssues` locally.
Any EC issue returns failure before publishing any paths or new cycle warnings.
After successful traversal, require Phase 2 analysis, flatten reconstruction paths
from deletion decisions, sort them by original UC ID and lexicographic SG path,
and append them **after newly discovered paths**.

No path deduplication occurs at this final append; duplicate topology is handled
later. Finally append paths to `context.dfsPaths` and cycle facts to warnings.
The handler owns transaction rollback on failure.

## Worked examples

For normal `10 -> 20`, branching to `30` and `40`, output natural-leaf paths
`[10,20,30]`, `[10,20,40]` in numeric destination order. Add `30 -> 10` and that
branch emits `[10,20,30]` with `CYCLE`, not `[10,20,30,10]`; the sibling survives.

For normal `10 -> 20` followed by EC `20 -> 30`, output left boundary `[10,20]`
with the EC representative and right leaf `[30]`. Phase 8 separately builds the
bridge `[20,30]`. With an MDF EC interior, that bridge includes its physical SGs
even though the logical traversal edge jumps between non-MDF boundaries.

## Debugging and tests

- Missing paths: inspect cone inclusion, edge types, root starts and fallback
  coverage before examining SGKV combinations.
- Missing branches: distinguish global coverage from active-path cycle checks.
- Unexpected duplicates: check convergent paths, EC right-side keys and Phase 2
  reconstruction append; Phase 7 does not promise final deduplication.
- Wrong EC grouping: inspect physical chain degrees, MDF membership and stable
  representative IDs supplied to Phase 8.
- Empty published state after visible traversal: inspect `ecIssues`; local paths
  are deliberately discarded on that failure.

[DFS tests](../../../../packages/core/tests/unit/application/usecase-designer/use-case-creator/phases/dfs-routing/dfs-routing.phase.spec.ts)
cover linear/fan-out ordering, isolated roots, rootless cycles, convergent EC
right-side deduplication, multiple-EC atomic failure, MDF chains, reconstruction
order and manual no-op. [Logical EC tests](../../../../packages/core/tests/unit/application/usecase-designer/use-case-creator/shared/logical-ec-connections.spec.ts)
cover physical-chain collapse and invalid shapes. For traversal changes also use
the [DFS/combination chain test](../../../../packages/core/tests/unit/application/usecase-designer/use-case-creator/engine/dfs-combination-chain.spec.ts).

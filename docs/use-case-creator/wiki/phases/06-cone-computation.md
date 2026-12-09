<!--
 Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 SPDX-License-Identifier: BSD-3-Clause
-->

# Phase 6: Cone computation

[Phase index](README.md) · Previous: [Seed detection](05-seed-detection.md) ·
Next: [DFS routing](07-dfs-routing.md)

## What a cone means here

[ConeComputationPhase.run](../../../../packages/core/src/application/usecase-designer/use-case-creator/phases/cone-computation.phase.ts)
finds the **weakly connected region** reachable from automatic seeds inside the
request's routable graph. "Weak" means traversal may follow an edge in either
direction to collect the region. Actual route discovery remains directed in
Phase 7.

There is one combined cone set for the seed regions, not a persisted cone entity
or a separate object per seed. Unconnected components without seeds are not
included merely because their SGs are active.

## Inputs and output

AUTO requires `context.seeds`; missing state throws. Inputs are seed IDs,
snapshot SG scope and `routableDataLinks`. MANUAL returns OK before the guard and
does not compute a cone. No repository calls, writes, returned issues or warnings
occur.

Success sets `context.cones.sgSystemIds` to a sorted-insertion Set of cone
members, and `context.cones.rootSgs` to members without a non-self incoming cone
edge. Both fields use `ReadonlySet<number>` in the output contract.

Roots and seeds are different. A changed SG in the middle of a chain can seed a
region whose directed root is another SG.

## Step through the algorithm

### 1. Index both graph directions

Initialize `forward` and `reverse` neighbor Sets for every snapshot SG ID.
For each routable data link, ignore `INTER_USECASE` and links with outside-scope
endpoints. Add its destination to the source's forward Set and source to the
destination's reverse Set.

NORMAL and EC links both connect the cone. This phase does not yet collapse MDF
EC chains into logical crossings. Control links are not adjacency here.

### 2. Expand from sorted in-scope seeds

Filter seeds to scope, sort numerically, then initialize `queue` and `queued`.
Process the queue by index, tracking `visited`. For each SG, concatenate forward
and reverse neighbors and sort them. Append a neighbor only once.

The `queued`/`visited` sets bound expansion through cycles and overlapping seed
regions. Following reverse edges is deliberate: ancestors can be needed to
rebuild a complete directed route around a changed interior SG.

### 3. Sort members and calculate roots

Sort visited IDs and create the cone Set. A member is a root if its reverse
neighbors contain no **other** cone member. Self-loops are explicitly excluded
from this incoming-edge test.

- A directed chain has its source as root.
- A pure directed cycle may have no roots.
- A self-loop alone does not disqualify its SG as a root.
- Empty seeds produce empty member/root Sets, not an exception.

Phase 7 has a rootless-component fallback, so no roots does not mean no traversal.

## Worked example

Scope has `10 -> 20 -> 30` and an unconnected `40 -> 50`. Only `20` is seeded.
Bidirectional expansion collects `{10,20,30}`, and root calculation returns
`{10}`. The unrelated component remains outside the cone. Seeding `50` as well
adds its component and root `40` to the same output.

For `10 -> 20 -> 10`, either seed collects both SGs but neither has zero incoming
non-self edges. `rootSgs` is empty; Phase 7 must start at the lowest uncovered ID.

## What to inspect when a route is missing

1. Did Phase 5 seed any SG in the component?
2. Is every needed SG in snapshot scope?
3. Is the edge in `routableDataLinks`, not just the full overlay catalog?
4. Was its type excluded as inter-usecase connectivity?
5. Does `forward`/`reverse` have the expected endpoints?
6. Is the supposed root actually a middle node with incoming cone support?

Do not "fix" missing directed routes by removing reverse expansion: that changes
which upstream topology receives attention. Likewise, adding control adjacency
would make control relationships discover automatic regions contrary to the
current contract.

## Tests

[Cone tests](../../../../packages/core/tests/unit/application/usecase-designer/use-case-creator/phases/cone-computation.phase.spec.ts)
assert bidirectional chain closure, overlapping seeds and cycles, scope
exclusion, EC participation, empty seeds and manual bypass.
[Routing-cone integration-style unit tests](../../../../packages/core/tests/unit/application/usecase-designer/use-case-creator/phases/routing-cone.spec.ts)
exercise the Phase 4–6 pipeline and snapshot immutability. For changed root
behavior also read the [DFS tests](../../../../packages/core/tests/unit/application/usecase-designer/use-case-creator/phases/dfs-routing/dfs-routing.phase.spec.ts)
covering rootless cycles and traversal ordering.

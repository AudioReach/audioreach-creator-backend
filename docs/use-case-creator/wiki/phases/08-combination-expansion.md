<!--
 Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 SPDX-License-Identifier: BSD-3-Clause
-->

# Phase 8: Combination expansion

[Phase index](README.md) · Previous: [DFS routing](07-dfs-routing.md) ·
Next: [Classification](09-classification.md)

## What changes from path to candidate

[CombinationExpansionPhase.run](../../../../packages/core/src/application/usecase-designer/use-case-creator/phases/combination-expansion/combination-expansion.phase.ts)
combines one SGKV option per topology member into compatible UC candidates.
A path can produce several candidates with different GKV content. A candidate
still has no new persistent UC ID; classification and staging come later.

Both modes require Phase 4 `kvResolutions` or throw. AUTO consumes Phase 7 paths;
MANUAL consumes assembled topology. The phase is synchronous, performs no I/O
and publishes no pending writes/warnings.

## Candidate outputs

The [candidate contracts](../../../../packages/core/src/application/usecase-designer/use-case-creator/contracts/routing-state.ts)
share `sgkvAssignment`, aggregate `gkv` and `controlLinkPairs`:

| Kind | Additional topology |
| --- | --- |
| `AUTO` | Original DFS path and termination metadata |
| `EC_BRIDGE` | Full physical bridge path, representative and physical data-link IDs |
| `MANUAL` | Explicit member union and assembled manual topology |

Success appends to the corresponding arrays in `context.usecaseCandidates`.
The phase computes candidates locally and publishes only after its branch's
blocking checks pass.

## Expand one topology: the backtracking helper

[expandSubgraphCombinations](../../../../packages/core/src/application/usecase-designer/use-case-creator/phases/combination-expansion/path-combination-expander.ts)
recursively visits member SGs in the supplied order. Its working state is:

- `currentAssignment`: the chosen instance for each SG on this branch.
- `assignedValueByKeyId`: the value already chosen for a key.
- `contributorsByKeyAndValue`: which prior SGs supplied that value, for diagnostics.

For each SG option, first inspect the **whole option before changing branch
state**. A different value for a key conflicts either within the option or with
prior SGs. Record contributor information and skip that option; other options
can still be valid.

For a compatible option, add only its new keys/contributors, recurse, copy the
assignment at the final member, then remove exactly the entries introduced by
that option. Precise backtracking prevents one sibling choice leaking into another.
A missing `perSg` entry defaults to one empty instance; an existing empty option
list is not the same case.

`aggregateGkv` deduplicates identical key/value pairs and sorts by key then value
ID. `resolveExpansion` drops valid assignments with empty aggregate GKV. It
returns a blocking conflict only when **no valid assignments exist and conflicts
were recorded**; no candidates is not automatically an error.

## AUTO branch

### Expand discovered/reconstructed paths

`expandAutomaticPaths` processes paths independently. Each usable assignment
becomes an AUTO candidate preserving the original path. If any path has only
conflicting assignments, return no-valid-combination issues for those paths
before publishing the locally computed successful siblings.

This is different from one conflicting option within a path: that option is
pruned when another assignment survives.

### Build the physical EC bridge

`expandEcBridges` reconstructs logical EC connections from the snapshot and
indexes them by representative ID. For each EC-boundary path, look up its
connection and expand the **complete physical SG chain**, including MDF interiors.
Expand each representative once, even if several left paths reached it.

A missing boundary representative/connection throws an invariant error.
Incompatible bridge assignments return an EC-bridge issue, preventing publication
of left/right candidates too. An all-empty but compatible bridge assignment is
dropped by ordinary empty-GKV handling, not treated as a key conflict.

### Add eligible control relationships

[deriveControlLinkPairs](../../../../packages/core/src/application/usecase-designer/use-case-creator/phases/combination-expansion/control-link-pairs.ts)
runs after membership exists. Keep a routable control relationship only when:

1. Both endpoints are candidate members.
2. Its unordered pair is not already a directed data-path relationship.
3. Its unordered pair is not owned by a projected pre-existing UC.
4. That unordered control pair has not already been emitted for this candidate.

Store remaining pairs in ascending endpoint order and sort them. Data direction
does not become control direction. The pre-existing catalog includes manual/
finalized topology from [preExistingUsecases](../../../../packages/core/src/application/usecase-designer/use-case-creator/shared/projected-usecase-topology.ts),
not sibling candidates generated during this same Phase 8 run. Control pairs
never create new DFS paths or change automatic path type by themselves.

## MANUAL branch

Build the member list from all pair endpoints followed by isolated SGs, retaining
first occurrence and deduplicating IDs. Expand **one topology across that entire
union**, including disconnected components, rather than each pair/path separately.
Use the supplied manual topology and take control-only pairs directly from it;
do not rediscover relationships from snapshot control links or use automatic DFS.

The same compatibility/empty-GKV rules apply. Manual candidate arrays are only
appended after successful expansion. Same-GKV ownership conflicts are Phase 9's
job, not a reason to bypass this expansion.

## Worked example

For path `[10,20]`, SG `10` offers `{K1=V1}` or `{K1=V2}`, and SG `20` offers
`{K1=V1,K2=V3}`. The first branch is compatible and produces aggregate
`{K1=V1,K2=V3}`. The second conflicts on `K1` and is pruned. Because one assignment
survives, the path succeeds. If SG `10` offers only `{K1=V2}`, that path blocks.

For a normal path `[10,20,30]`, control `10–30` can add a pair only if no projected
pre-existing UC owns it. Control `10–20` is suppressed because data already covers
those endpoints. Adding a control endpoint `40` does not extend candidate membership.

## Debugging and tests

Inspect option lists, branch key assignments and contributor Sets before reading
the final GKV. Distinguish malformed alternatives rejected by Phase 4 from valid
alternatives incompatible **across members** here. For missing output check empty
GKV, all-conflict path and bridge issues separately. For missing control pairs
check membership and the projected pre-existing unordered pair set.

[Expansion tests](../../../../packages/core/tests/unit/application/usecase-designer/use-case-creator/phases/combination-expansion/combination-expansion.phase.spec.ts)
cover products/pruning, no-partial-publication, empty GKV, EC physical bridge
coverage, incompatible bridge, representative deduplication and manual union.
[Control-pair tests](../../../../packages/core/tests/unit/application/usecase-designer/use-case-creator/phases/combination-expansion/control-link-pairs.spec.ts)
cover canonicalization and suppression; the
[DFS/combination chain](../../../../packages/core/tests/unit/application/usecase-designer/use-case-creator/engine/dfs-combination-chain.spec.ts)
checks paths and assignments together.

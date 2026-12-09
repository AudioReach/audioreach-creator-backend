<!--
 Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 SPDX-License-Identifier: BSD-3-Clause
-->

# Phase 3: Island transition

[Phase index](README.md) · Previous: [Topology analysis](02-topology-change-analysis.md) ·
Next: [KV resolution](04-kv-resolution.md)

## What this phase decides

[IslandTransitionPhase.run](../../../../packages/core/src/application/usecase-designer/use-case-creator/phases/island-transition/island-transition.phase.ts)
re-evaluates existing islands and Phase 2 island candidates against current
routable data. If every stored relationship can be supported, it prepares a
transition for Phase 11 to promote the UC to LINKED. It does not itself change
type or persist topology, and does not rewrite Phase 2 deletion decisions.

## Inputs and output

Inputs are `topologyChangeAnalysis`, committed UCs and the prepared graph snapshot.
No repository is passed. If analysis is `null` or mode is MANUAL, it returns OK
without work. That null branch is an actual no-op, not an invariant exception.

Successful candidates append `IslandTransition` records containing the UC,
`directionCorrections`, `addedSubgraphSystemIds` and `addedPairs`. They are sorted
by UC ID and deduplicated by UC ID against already-published transitions.

## Code walkthrough

### 1. Build effective support indexes

[buildEffectiveGraph](../../../../packages/core/src/application/usecase-designer/use-case-creator/phases/island-transition/effective-graph.ts)
uses snapshot SG scope, routable links and effective MDF IDs. Directed data pair
keys and unordered control keys answer different questions; data destinations
provide sorted adjacency for bridge search. Outside-scope edges do not participate.

### 2. Collect eligible UCs

`collectIslandTransitionCandidates` combines:

- Committed UCs with type ISLAND that are not `DELETE_OR_RECONSTRUCT` targets.
- UCs in Phase 2 `TRANSITION_TO_ISLAND` decisions, also excluding deletion targets.

Deduplicate by UC ID, require every member **and every stored pair endpoint** to
be in effective scope, then sort by UC ID. An ISLAND UC does not need a new Phase
2 decision to be considered; a LINKED UC needs the Phase 2 island decision.

### 3. Correct stored direction only with explicit support

For each pair, `buildCorrectedPairs` checks forward data, reverse data and
unordered control support. Reverse only when all are true:

```text
forward data is absent
reverse data is present
control support exists between the endpoints
```

Otherwise preserve the stored direction. A reverse data link alone is insufficient.
Correction records retain old and new endpoints for the later remove/add writes.

### 4. Complete every remaining unsupported pair

`evaluateIslandUsecase` checks each corrected pair. Direct forward data needs no
bridge. Otherwise `findMdfBridgePath` searches directed adjacency using only
scoped MDF intermediate nodes; the destination itself need not be MDF.

The search visits sorted destinations, bounds traversal by scope and tracks
branch-local visited nodes. It returns the first valid path, not all paths or a
uniqueness proof. This completion search is different from Phase 2's stricter
transparent MDF-normalization eligibility.

For each found path, accumulate interior SGs and adjacent directed pairs into
deduplicating collections. **One pair without a bridge discards the entire UC
transition**, including any preliminary corrections or additions. Other eligible
UCs may still produce complete transitions.

### 5. Publish complete transitions

Append only previously absent UC IDs, then sort `context.islandTransitions`.
Even a candidate needing no added member/pair can have a complete descriptor:
the later stager still needs to perform its LINKED type transition.

## Worked examples

For an existing ISLAND UC storing `10 -> 30`, suppose routable data now contains
`10 -> 20 -> 30`, with `20` an in-scope MDF. Output adds member `20` and the two
bridge pairs. Phase 11 interprets that descriptor alongside the original topology.

For a stored `10 -> 30` pair with only data `30 -> 10`, a control relationship
`10–30` permits reversing the pair. Without control support the stored direction
remains; if no forward MDF bridge exists, this UC emits no transition.

## Failure behavior and debugging

This phase creates no warnings or returned blocking issues. Uncompletable UCs
are omitted, not partially transitioned or automatically failed. MANUAL mode is
always skipped. Phase 1's isolated warning and Phase 2's island diagnostic are
different producers; Phase 3 does not erase those earlier facts.

For missing output, inspect:

1. Mode and presence of Phase 2 analysis.
2. Candidate type/decision, deletion-target IDs and complete endpoint scope.
3. Forward/reverse/control keys for the original pair.
4. The corrected direction, MDF membership and bridge adjacency.
5. The first pair returning no bridge—this cancels all work for that UC.

For a wrong promoted topology, inspect the descriptor before Phase 11; the
phase's additions are not a replacement of every original relationship.

## Tests to read

[Island transition tests](../../../../packages/core/tests/unit/application/usecase-designer/use-case-creator/phases/island-transition/island-transition.phase.spec.ts)
cover manual/null no-ops, existing islands, Phase 2 candidates, reverse-with-
control requirements, all-or-nothing completion, MDF/non-MDF/cycle/scope cases,
ordering, deduplication and no-warning behavior. A helper change should also run
[staging tests](../../../../packages/core/tests/unit/application/usecase-designer/use-case-creator/phases/routing-change-staging/topology-change-stager.spec.ts)
to verify how the resulting corrections and type transition are applied.

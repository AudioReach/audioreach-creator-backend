<!--
 Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 SPDX-License-Identifier: BSD-3-Clause
-->

# Phase 9: Classification

[Phase index](README.md) · Previous: [Combination expansion](08-combination-expansion.md) ·
Next: [Orphan validation](10-orphan-validation.md)

## Purpose and preconditions

[ClassificationPhase.run](../../../../packages/core/src/application/usecase-designer/use-case-creator/phases/classification/classification.phase.ts)
compares candidates with current/committed ownership to decide whether to create,
match, extend or require a same-GKV choice. Candidate generation alone does not
authorize persistence.

It requires Phase 2 `topologyChangeAnalysis`; missing analysis throws. AUTO must
not receive manual candidates, and MANUAL must not receive automatic/bridge
candidates. Wrong-mode state is an invariant error, not a recoverable collision.
There is no repository I/O or pending write in this phase.

Outputs are `context.classifiedUcs` and `sameGkvCollisionGroups`. The comparison
is file-wide, not restricted to request-selected UC IDs.

## AUTO walkthrough

### 1. Build projected topology and filter redundant EC bridges

[buildProjectedUsecaseTopology](../../../../packages/core/src/application/usecase-designer/use-case-creator/shared/projected-usecase-topology.ts)
constructs surviving UC shapes after manual edits and finalized topology changes.
`suppressesLegacyBridge` checks each EC bridge against that projected catalog.

Suppress only when an EC UC covers **all bridge members and all directed data
pairs**, and has additional members or supported pairs beyond the bridge. Stored
pairs without directed routable data support do not establish bridge coverage.
Either logical endpoint seeded as `KV_CHANGED` prevents suppression. An exact-
size bridge is not a strict superset and remains a candidate.

Keep this catalog distinct from the next comparison: bridge survival and GKV
ownership do not ask exactly the same question.

### 2. Build same-GKV buckets

`projectCommittedUcsWithMdfSubstitutions` applies finalized MDF structural shapes
to committed UCs for ownership comparison. Then
[SameGkvCollisionService.buildBuckets](../../../../packages/core/src/application/usecase-designer/use-case-creator/phases/classification/same-gkv-collision.service.ts)
groups canonical GKV value-ID sets, deduplicates candidate topology, includes
materialized manual overrides and sorts the results. Where legacy committed GKV
duplicates exist, the service chooses the lowest-system-ID comparison owner;
this does not clean the database or prove a uniqueness constraint exists.

### 3. Apply manual authority first

For a bucket, multiple materialized manual overrides produce a blocking issue.
One manual override suppresses automatic candidates for that GKV. A bucket with
no candidates is skipped. Explicit manual intent is not silently replaced by a
different generated path.

### 4. Classify each remaining bucket

| Existing owner? | Candidates | Outcome |
| --- | --- | --- |
| No | One distinct topology | `CREATE` |
| No | Several distinct topologies | Collision |
| Yes | All are exact topology matches | `EXACT_MATCH` |
| Yes | Exactly one non-exact candidate adds interior SGs | `INTERIOR_EXTENSION` |
| Yes | Other non-exact/ambiguous cases | Collision |

`isExactClassificationMatch` compares members/pairs and additionally requires an
EC owner for an EC bridge. The interior-extension test is not “same GKV means
update”: [addedInteriorSubgraphIds](../../../../packages/core/src/application/usecase-designer/use-case-creator/shared/usecase-topology.ts)
must identify added interior members. The branch counts **non-exact** candidates;
an exact sibling does not by itself prevent one qualifying extension.

For an accepted extension, set `cancelPendingDelete` when Phase 2 contains a
deletion/reconstruction decision for that owner. Phase 11 can then reconcile the
extension with the earlier staged retirement.

### 5. Retain collision groups, but do not publish partial success

For ambiguous buckets, build a group containing all relevant alternatives and
an issue with replay selection/fix options. Append groups to context before
returning failure. Publish accumulated classifications **only if no issues exist
across any bucket**. One collision therefore prevents otherwise successful
classifications from reaching Phase 11 in that invocation.

Stable canonical group/alternative IDs correlate later replay; they do not make
stale candidate objects safe to apply. The dedicated fix handler reruns
preparation/classification; see [replay design](../../design/routing.md#same-gkv-groups-and-replay).

## MANUAL walkthrough

`classifyManualMode` uses effective committed UCs with active manual replacements,
not automatic deletion reconstruction. `manualGkvBuckets` deduplicates candidates
by canonical GKV, member set and directed pair topology.

For each bucket, prefer a single active manual owner when present; otherwise
find effective same-GKV owners. Multiple manual overrides, several candidate
topologies, several owners, or one non-exact owner produce blocking conflicts.
No owner gives CREATE; one exact owner gives EXACT_MATCH.

MANUAL does not emit interior extensions or automatic replacement choices.
Different same-GKV topology requires a separate explicit operation rather than
silently creating a duplicate or overwriting ownership. As in AUTO, any issue
prevents publication of the local classification batch.

## Worked example

Committed UC `100` owns GKV `{V1,V2}` and pair `10 -> 30`. Phase 2 normalizes it
through MDF `20`, giving `10 -> 20 -> 30`. A candidate with that resulting shape
is exact against the projected owner, not a new UC or collision with raw history.

Separately, suppose two genuinely different paths have the same GKV and no owner.
Both enter one collision group. Even an unrelated GKV with a single valid
candidate is not published for staging while that collision remains unresolved.

## Debugging and tests

Inspect mode/candidate kinds, Phase 2 decisions, surviving bridge projection,
MDF-adjusted owners, canonical bucket topology, manual overrides and non-exact
candidate count. For lost bridges check strict containment and endpoint seed
reasons. For unexpected extension check interior membership—not only GKV equality.
For an empty classification output, inspect issues/groups before assuming Phase 8
produced no candidates.

[Classification tests](../../../../packages/core/tests/unit/application/usecase-designer/use-case-creator/phases/classification/classification.phase.spec.ts)
cover MDF-aware matches, interior extensions, collision publication atomicity,
manual authority/conflicts and bridge suppression.
[Bucket/group tests](../../../../packages/core/tests/unit/application/usecase-designer/use-case-creator/phases/classification/same-gkv-collision.service.spec.ts)
cover deterministic grouping/alternatives. The
[issue-option tests](../../../../packages/core/tests/unit/application/usecase-designer/use-case-creator/issues/routing-issue-factory.same-gkv.spec.ts)
verify the client choices produced by those groups.

<!--
 Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 SPDX-License-Identifier: BSD-3-Clause
-->

# Phase 5: Seed detection

[Phase index](README.md) · Previous: [KV resolution](04-kv-resolution.md) ·
Next: [Cone computation](06-cone-computation.md)

## Purpose and contract

[SeedDetectionPhase.run](../../../../packages/core/src/application/usecase-designer/use-case-creator/phases/seed-detection.phase.ts)
chooses SGs that need automatic routing attention. A seed is a starting point for
region discovery, **not necessarily a directed route root**. Phase 6 expands the
region and computes roots; Phase 7 traverses it.

AUTO requires Phase 4 `kvResolutions`, otherwise it throws an invariant error.
MANUAL returns OK before that guard and leaves seeds unchanged because manual
topology is explicit. The phase makes no repository calls or writes and adds no
warnings. Success assigns `context.seeds = {sgSystemIds, reasons}`.

## First branch: is there selected-usecase context?

`effectiveScope` is the set of snapshot SG IDs. If `input.selectedUsecases` is
empty, every scoped SG becomes `NO_USECASE_CONTEXT`. None of the incremental
helpers below run. Snapshot insertion order is retained here; seed IDs are not
globally sorted by this phase.

This does not mean the file has no committed UCs. It means the request supplied
no selected-usecase context. Matching against committed owners happens later.

## Incremental helper order

When selected UCs exist, call these helpers in order. `addSeed` puts an ID in a
Set and assigns a reason only if that ID has no reason yet. **First reason wins**;
the order matters to downstream logic such as EC bridge reconsideration.

| Order | Helper | Seed rule |
| --- | --- | --- |
| 1 | `addKvChangeSeeds` | Requested canonical instance set differs from selected-UC-filtered baseline |
| 2 | `addNewSubgraphSeeds` | SG in `perSg` belongs to no committed UC |
| 3 | `addLinkSeeds` | Added/deleted NORMAL data links have relevant live scoped endpoints |
| 4 | `addOutOfSelectionSeeds` | Scoped SG is outside the union of selected UC members |

### Compare KV content, not row order

`canonicalInstance` sorts pairs by key/value IDs and serializes content.
`canonicalInstanceSet` ignores alternative ordering and duplicate instance
content. Compare that set with `ucFilteredBaseline[SG]`; missing baseline means
an empty set. MDF SGs skip **only this KV-change rule**.

An empty requested instance and no baseline instances are different sets: the
former has one canonical empty instance, the latter none. Inspect Phase 4 output
rather than assuming “both have no values” means equal here.

### "New" means unrepresented in committed UCs

Build the committed member set from **all committed UCs**, not just selected
ones. SGs absent from that set become `NEW_SUBGRAPH`. This is not merely a lookup
of session-created SG actions. MDF does not exempt an SG from this rule.

### Link edits and scope

An added NORMAL data link seeds both endpoints only when **both** are in scope.
A deleted NORMAL link seeds each surviving in-scope endpoint independently, so
its other endpoint may already be deleted/outside scope. EC and control-link
edits do not create link seeds.

The helper reads `sessionEdits`, not only routable links. Earlier addition-closure
validation protects request completeness; seed detection does not repeat it.

### Out-of-selection is not out-of-scope

An SG can be in this request's effective scope while outside selected UCs. Such
an SG receives `OUT_OF_SELECTION` only if earlier helpers did not already give it
a reason. Nothing outside snapshot scope is intentionally added by this rule.

## Worked example

Assume scope `[10,20,30]`; a selected committed UC owns `10,20`. SG `10` has changed
KV content, and SG `30` belongs to no committed UC. A new NORMAL link connects
`20 -> 30`.

- `10` gets `KV_CHANGED`.
- `30` gets `NEW_SUBGRAPH` before the link helper runs.
- The link helper adds `20` as `LINK_ADDED`; it does not overwrite `30`'s reason.
- The final out-of-selection helper likewise does not overwrite `30`.

Without selected-usecase context, the same scope would instead give all three
`NO_USECASE_CONTEXT`, regardless of those incremental causes.

## Debugging and tests

Inspect the top-level selected-UC branch first, then `perSg`, filtered baseline,
MDF IDs, committed membership and session link edits. If an expected reason is
missing, inspect the reason assigned earlier—not only whether the ID is seeded.
A control edit alone is not a link-seed trigger; another cause may still seed its SGs.

The phase replaces its seed object on success, but other phases may append state;
normal production usage still creates one fresh context per run.

[Seed tests](../../../../packages/core/tests/unit/application/usecase-designer/use-case-creator/phases/seed-detection.phase.spec.ts)
cover order-insensitive KV sets, MDF KV exemption versus other seed reasons,
deleted-link endpoint handling, committed membership, manual bypass, snapshot-
ordered no-context seeds and out-of-selection scope.
[Routing-cone tests](../../../../packages/core/tests/unit/application/usecase-designer/use-case-creator/phases/routing-cone.spec.ts)
show how these seeds consume Phase 4 values and drive Phase 6 regions.

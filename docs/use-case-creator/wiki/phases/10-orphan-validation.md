<!--
 Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 SPDX-License-Identifier: BSD-3-Clause
-->

# Phase 10: Orphan validation

[Phase index](README.md) · Previous: [Classification](09-classification.md) ·
Next: [Routing change staging](11-routing-change-staging.md)

## Purpose and boundary

[OrphanValidationPhase.run](../../../../packages/core/src/application/usecase-designer/use-case-creator/phases/orphan-validation.phase.ts)
asks what would be uncovered after routing's proposed topology changes. It reports
orphan warnings and separately blocks uncovered inter-usecase endpoints. It does
not delete orphans or decide which proposals the user should accept.

Both modes share this phase. Phase 4 `kvResolutions` is required or the phase
throws. It uses snapshot/context topology and a subsystem repository read; there
are no pending writes.

## Two kinds of coverage—do not conflate them

### Projected coverage for orphan warnings

[buildProjectedUsecaseTopology](../../../../packages/core/src/application/usecase-designer/use-case-creator/shared/projected-usecase-topology.ts)
combines effective committed/manual UCs, Phase 2 decisions, island transitions and
Phase 9 classifications into resulting member/directed/unordered pair sets.
Coverage should reflect the same MDF/structural projection used elsewhere, not
raw committed pairs that the run intends to replace.

[orphan-predicates.ts](../../../../packages/core/src/application/usecase-designer/use-case-creator/shared/orphan-predicates.ts)
defines distinct rules:

- SG: member of no projected UC.
- Data link: its **directed pair** occurs in no projected UC.
- Control link: its **unordered pair** occurs in no projected UC.

Two covered SG endpoints alone do not prove their link is covered.

### Explicit coverage for blocking inter-usecase checks

The local `coveredSubgraphSystemIds` helper is narrower: it collects Phase 9
candidate members plus original `decision.usecase` members for Phase 2 PRESERVE
and MDF_NORMALIZATION decisions. It does not simply reuse every member in
projected coverage, nor automatically include every untouched committed UC or
resulting MDF-added member.

When investigating an endpoint rejection, inspect this exact set. A member's
presence in general projected coverage does not prove this separate check will
consider it covered. This describes current code, not a recommendation to make
the two sets identical without examining their purpose.

## Walk through the phase

1. Build projected topology and ask `findOrphanSubsystemSystemIds(fileSystemId)`
   for subsystem results.
2. Collect scoped orphan SGs. Also include isolated members of **classified manual
   candidates**, even though they appear in UC membership. If `perSg[SG]` has a
   non-empty instance, add a has-KVs hint alongside its orphan warning.
3. Collect orphan subsystem IDs.
4. Inspect full overlay data links using directed-pair coverage, then control
   links using unordered-pair coverage. Request omission alone does not remove
   a link from this evidence catalog.
5. Filter overlay links with INTER_USECASE type and check each endpoint against
   the separate explicit covered-SG set. Collect issues for uncovered endpoints.
6. Any endpoint issue returns failure **before publishing the local orphan list
   or its warnings**. Otherwise sort by category (SG, subsystem, data, control)
   then system ID, append `orphanCandidates` and flatten their warning facts.

Local orphan candidates have only kind/system ID; a single SG can produce both
the orphan fact and a has-values hint. They are not a direct HTTP response list:
Phase 12 packages descriptors, while warning facts are rendered by the handler.

## Subsystem results are about contained modules

The repository's subsystem calculation uses
[computeOrphanSubsystemSystemIds](../../../../packages/core/src/application/usecase-designer/use-case-creator/shared/compute-orphan-subsystems.ts).
Walk each module's parent chain while it remains on known subsystem nodes,
marking ancestors as containing modules. Stop at unknown parents or cycles.
Known subsystem IDs never reached by those walks are orphaned, sorted by ID.

This is not the same as UC SG/pair coverage. A subsystem with a module in a child
subsystem is non-orphan even if it contains no direct module itself.

## Worked examples

Suppose projected topology stores `10 -> 20`, with members `10,20`. Data `20 -> 10`
is uncovered without that reverse pair. Control `20–10` is covered because pair
direction is irrelevant to its relationship.

A classified manual topology also contains isolated member `30`. Its membership
does not suppress the manual-isolated orphan warning; no pair is invented and
`30` is not removed. If an inter-usecase endpoint is absent from the explicit
covered set, the phase fails rather than publishing these local warnings.

## Debugging and tests

- Compare projected members, directed keys and unordered keys separately.
- Check whether the SG came from a classified manual candidate without pair incidence.
- Inspect current `perSg` for the has-KVs hint, not only persisted SGKV rows.
- For endpoint errors, inspect `coveredSubgraphSystemIds` and actual link type;
  do not assume every overlay link is an inter-usecase link.
- For subsystem errors, follow module ancestry, missing-parent and cycle cases.
- A populated local list on a failed call is not published `context.orphanCandidates`.

[Orphan phase tests](../../../../packages/core/tests/unit/application/usecase-designer/use-case-creator/phases/orphan-validation.phase.spec.ts)
cover MDF/manual projected coverage, effective-KV hints, isolated manual members
and blocking inter-usecase endpoints. [Predicate tests](../../../../packages/core/tests/unit/application/usecase-designer/use-case-creator/shared/orphan-predicates.spec.ts)
show direction rules; [subsystem tests](../../../../packages/core/tests/unit/application/usecase-designer/use-case-creator/shared/compute-orphan-subsystems.spec.ts)
cover ancestor and cycle handling.

Commit's introduced-only orphan check is a separate acceptance rule. See
[commit checks](../../design/commit.md#projection-and-checks), not an assumption
that these routing warnings guarantee a later commit will pass.

<!--
 Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 SPDX-License-Identifier: BSD-3-Clause
-->

# Phase 1: Pre-validation

[Phase index](README.md) · Previous: [Preparation](00-input-normalization.md) ·
Next: [Topology analysis](02-topology-change-analysis.md)

## Purpose and boundary

[PreValidationPhase.run](../../../../packages/core/src/application/usecase-designer/use-case-creator/phases/pre-validation/pre-validation.phase.ts)
checks the prepared snapshot before existing-UC analysis or candidate generation.
It runs in both AUTO and MANUAL modes, makes no repository calls and writes no
pending edits. Passing this phase is not proof that every later route/combination
is valid; it establishes the prerequisites those algorithms depend on.

## Inputs and outputs

It consumes selected snapshot SGs, routable data links, effective MDF IDs,
committed UCs, overlay/deleted links and active manual UC edits. There is no
dedicated output object. Success may append facts to `context.warnings`; failure
returns blocking IssueFacts and prevents the engine from invoking Phase 2.

The checks execute in a fixed order. **Only the first failing category is
reported**, though that category can contain several issues. This differs from
commit validation, which accumulates issues across checks.

## Code walkthrough

### 1. Check routable data endpoints

Build `subgraphIds` from `graphSnapshot.subgraphs`, then find every routable data
link whose source or destination is missing. Return all integrity issues before
MDF/manual/EC checks. The builder should already supply consistent routable
links, but the phase independently protects its downstream assumptions.

This is not a check over every overlay link or control link. Inspect the exact
collection before concluding that an out-of-scope edge should fail here.

### 2. Reject requested values on MDF SGs

For each SG in `mdf.effective`, any non-empty requested SGKV alternative produces
an MDF-value issue. Empty outer alternatives or only empty inner alternatives
pass. Sort these issues by SG ID, then fail before checking manual dependencies.

Phase 4 will canonicalize an MDF to one empty instance, but that is a safety net,
not permission to submit values and rely on them being ignored.

### 3. Validate active manual dependencies

[ManualUsecaseDependencyValidator](../../../../packages/core/src/application/usecase-designer/use-case-creator/phases/pre-validation/manual-usecase-dependency-validator.ts)
checks edits in change-ID order. A null effective UC or missing dependency payload
is stale. Referenced SGs must remain in the edit's effective UC and not be deleted;
referenced data/control IDs must remain in their overlay catalogs and not be
session-deleted. Missing references are deduplicated/sorted.

This validates active manual intent even during an automatic request. The
request's inclusion list is not the dependency catalog: omitted but still-live
overlay links can remain valid dependencies.

### 4. Count logical EC connections per effective UC

[effectiveUsecasesWithManualEdits](../../../../packages/core/src/application/usecase-designer/use-case-creator/shared/effective-usecase-catalog.ts)
replaces committed UCs with materialized manual edits of the same ID and adds
new materialized IDs. For each resulting UC, `usecaseEcLinks` selects EC links
supporting its **stored directed pairs**.

The link catalog combines session-deleted data links with overlay links; overlay
wins for repeated IDs. Deleted links are intentionally retained to validate
committed topology before reconciliation removes or normalizes it.

[logicalEcConnections](../../../../packages/core/src/application/usecase-designer/use-case-creator/shared/logical-ec-connections.ts)
collapses EC chains through 1-in/1-out MDF interiors. Branches, merges and closed
MDF cycles stay split. More than one logical connection in a UC is blocking.

**Current limitation:** this call passes only `mdf.effective`, although the check
is file-wide and can include deleted EC links. Out-of-scope/deleted MDF evidence
can therefore be missed. See the authoritative
[gap register](../../design/architecture.md#implementation-gaps-and-open-questions);
do not mistake this limitation for a desired rule forbidding valid MDF chains.

### 5. Append isolated-SG warnings

Only after all blocking checks pass, collect endpoints of routable data links.
Every selected SG absent from that adjacency receives an island-detected warning.
Control adjacency does not count. No SG is removed and no type is changed here.
A warning about an isolated SG does not prove a stored UC has type ISLAND.

## Worked example

Assume UC `100` contains pairs `10 -> 20`, `20 -> 30`, both supported by EC links,
and `20` is an effective MDF in the snapshot. The helper treats this as **one**
logical connection; it does not reject the two physical links merely by count.
Adding another independent EC pair in that same UC makes two logical connections
and fails. If instead SG `40` is selected with only a control link to `10`, it
still receives the isolated-data-adjacency warning after validation succeeds.

## Failure and debugging checklist

- Integrity failure: inspect `subgraphIds` and `routableDataLinks`, not only HTTP IDs.
- MDF failure: inspect every inner requested array, and verify actual MDF identity.
- Manual failure: inspect effective UC plus `referencedComponents` and deleted-ID
  sets; distinguish stale payload from a link omitted only from this request.
- EC failure: inspect stored pair direction, deduped physical links and the exact
  MDF set passed to the helper. A correct classifier result elsewhere is insufficient.
- Missing warning: check whether an earlier category returned failure; warning
  collection is last and never runs on those branches.

The phase does not render text or commit/roll back. The handler renders returned
facts and rolls back its transaction on failure; success warnings continue through
the engine.

## Tests to read before changing this phase

[Pre-validation tests](../../../../packages/core/tests/unit/application/usecase-designer/use-case-creator/phases/pre-validation/pre-validation.phase.spec.ts)
cover endpoint integrity, MDF values, data-isolated warnings, MDF-transparent EC
chains, manual effective topology and retained deleted EC links.
[Manual dependency tests](../../../../packages/core/tests/unit/application/usecase-designer/use-case-creator/phases/pre-validation/manual-usecase-dependency-validator.spec.ts)
cover stale edits, reference ordering and both routing modes.
[Logical EC tests](../../../../packages/core/tests/unit/application/usecase-designer/use-case-creator/shared/logical-ec-connections.spec.ts)
show chain collapse and non-collapse for branches/cycles. Add a preparation-to-
Phase-1 regression when changing MDF catalog handling, not only a helper test.

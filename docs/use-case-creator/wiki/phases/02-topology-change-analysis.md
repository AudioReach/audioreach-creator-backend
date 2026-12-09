<!--
 Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 SPDX-License-Identifier: BSD-3-Clause
-->

# Phase 2: Topology change analysis

[Phase index](README.md) · Previous: [Pre-validation](01-pre-validation.md) ·
Next: [Island transition](03-island-transition.md)

## Purpose and inputs

[TopologyChangeAnalysisPhase.run](../../../../packages/core/src/application/usecase-designer/use-case-creator/phases/topology-change-analysis/topology-change-analysis.phase.ts)
answers: **what should happen to committed UCs affected by this session's graph
edits?** It does not yet write those decisions or create route candidates.

Inputs are committed membership/pairs, overlay and routable support, session
deletions/additions, effective/deleted MDF IDs, selection and active manual edits.
It receives a subgraph repository only for bounded legacy EC SGKV reconstruction
reads; it does not reload graph topology or the UC catalog after preparation.

## Output contract

`context.topologyChangeAnalysis` contains `affectedUsecaseSystemIds` and a list
of decisions, defined in [routing-state.ts](../../../../packages/core/src/application/usecase-designer/use-case-creator/contracts/routing-state.ts).
Each impacted UC gets one finalized decision:

| Kind | Meaning to later phases |
| --- | --- |
| `MDF_NORMALIZATION` | Identity-preserving expansion/collapse, with a complete structural delta and resulting topology |
| `CONTROL_PAIR_REMOVAL` | Remove unsupported control-only relationships without retiring the UC |
| `PRESERVE` | Keep a safe multi-path UC, with any recorded dropped members |
| `TRANSITION_TO_ISLAND` | Retain control-supported topology after data loss, with island degradation metadata |
| `DELETE_OR_RECONSTRUCT` | Retire invalid topology; possibly provide bounded successor paths |

MDF normalization carries both delta fields and resulting members/pairs/type.
Classification, coverage and staging must consume that same projection rather
than each inventing a different replacement shape.

## Follow the phase entry point

1. **MANUAL mode returns early:** publish an empty affected set/decision list and
   return success. Automatic deletion analysis and reconstruction do not run.
2. AUTO calls `analyzeTopologyChanges` to build the impact inventory and finalize
   draft decisions from the snapshot.
3. Apply active-manual precedence to suppress equivalent MDF maintenance already
   represented by an explicit manual UPDATE. Ordinary deletion impacts remain.
4. Derive affected IDs from non-MDF decisions, then enforce the deletion gate.
5. Run bounded successor reconstruction for remaining deletion decisions.
6. Publish the complete analysis only after gate/reconstruction success. Append
   an auto-island warning for each `TRANSITION_TO_ISLAND` decision.

The MANUAL branch is the executable behavior even if a source comment farther
down describes hypothetical manual reconstruction. Mode and active manual edits
are different concepts: AUTO can contain active manual edits too.

## Inside impact analysis

Start with [topology-decision-analysis.ts](../../../../packages/core/src/application/usecase-designer/use-case-creator/phases/topology-change-analysis/topology-decision-analysis.ts)
and [topology-impact-inventory.ts](../../../../packages/core/src/application/usecase-designer/use-case-creator/phases/topology-change-analysis/topology-impact-inventory.ts).
The inventory indexes committed UCs by members, directed pairs and unordered
pairs, and separates full-overlay support from request-scoped adjacency.

### Ordinary deletions

Deleted SGs, data links and control links are considered before finalization.
When several causes affect one UC, the recorded cause prioritizes SG deletion,
then data-link deletion, then control-link deletion; IDs break ties within a category.
The cause identifies the problem—it is not a separate delete action per lost link.

- Surviving parallel data support can make a deleted data link benign.
- With data support lost but control remaining, a committed LINKED UC can become
  an island candidate rather than being deleted immediately.
- Losing both kinds of support marks matching stored topology for deletion.
- Losing only control support can produce pair removal, unless combined ordinary
  impacts require a stronger decision.

Remaining multi-path marks are reconsidered against surviving endpoints/pair
support. Do not simplify this logic to “any deleted component deletes every UC
that referenced it.” A deletion mark suppresses competing island/control-removal
decisions until it is resolved.

### MDF expansion and collapse

[MdfExpansionAnalyzer](../../../../packages/core/src/application/usecase-designer/use-case-creator/phases/topology-change-analysis/mdf-expansion-analyzer.ts)
looks for a unique directed replacement of a deleted direct pair through only
effective MDF interiors. Scope, ambiguity and NORMAL/EC semantics are checked;
a direct replacement or mixed/ambiguous chain is not a transparent MDF rewrite.

[MdfCollapseAnalyzer](../../../../packages/core/src/application/usecase-designer/use-case-creator/phases/topology-change-analysis/mdf-collapse-analyzer.ts)
looks at committed chains through deleted MDF members. It requires directed
physical evidence, compatible uniform semantics, a matching newly added forward
direct link, no reverse/competing bypass ambiguity and unchanged resulting type.
Control-only support cannot establish the committed data chain.

Per-UC finalization checks that rewrites explain all ordinary impacts, do not
conflict/overlap incorrectly, leave valid members/pairs and preserve type/logical
EC constraints. A rejected rewrite falls back to ordinary reconciliation, not
partial MDF staging. Accepted normalization retracts the ordinary deletion mark.

## Manual precedence and deletion gate

[ManualMdfPrecedenceService](../../../../packages/core/src/application/usecase-designer/use-case-creator/phases/topology-change-analysis/manual-mdf-precedence.service.ts)
suppresses duplicate normalization only when a materialized manual UPDATE matches
the required resulting membership/pair projection. It is not a blanket exemption
from ordinary graph impacts.

[topology-gate-validator.ts](../../../../packages/core/src/application/usecase-designer/use-case-creator/phases/topology-change-analysis/topology-gate-validator.ts)
derives affected IDs excluding MDF-only maintenance, then checks:

1. If optional selected UC IDs were supplied, every affected UC is acknowledged.
   Without that field this acknowledgment check is skipped.
2. Every affected committed UC's surviving member is active in selection.
3. Its internal overlay links are included or intentionally session-deleted.

Acknowledgment failure wins over missing graph-scope diagnostics. The scope
check uses complete overlay evidence, not just the already-filtered routable
links, and aggregates missing IDs across affected UCs.

## Reconstruction is bounded and conditional

[DeletionReconstructionService](../../../../packages/core/src/application/usecase-designer/use-case-creator/phases/topology-change-analysis/deletion-reconstruction.service.ts)
can attach successor paths when stored topology has one start and one end.
Its DFS stays within snapshot scope, follows routable directed adjacency and
avoids repeated nodes. No valid replacement produces an empty path list, not an
automatic phase failure. Later candidate generation can use the surviving paths.

For a legacy monolithic EC UC, reconstruction performs a narrow SGKV baseline
read for logical boundary endpoints. Requested/baseline compatibility controls
whether crossing that EC boundary is permitted. Missing endpoint evidence and
other read failures have distinct handling; do not replace this with a global
graph reload or assume every deletion performs a repository read.

## Worked example

Assume committed UC `100` stores `10 -> 30`, retains its GKV, and its direct data
link is deleted. The effective routable replacement is `10 -> 20 -> 30`, with
`20` MDF, no alternative path, and matching link semantics/type. Analysis can
emit MDF normalization: add member `20`, remove `10 -> 30`, add the two chain
pairs, keep UC identity. That maintenance alone does not add `100` to the
affected-selection gate. Making `20` an ordinary non-MDF SG uses ordinary
reconciliation instead; it is not the same transparent rewrite.

## Publication, debugging and tests

Gate failure returns before publishing analysis. Reconstruction failure also
prevents publication. Helpers can throw on repository errors; the handler owns
rollback. No database proposals are written by this phase.

Inspect `inventory`, deletion marks, candidate island/control removals, accepted
rewrites, `draft.decisions`, affected IDs and reconstructed paths in that order.
For an unexpected delete, check surviving directed versus unordered support.
For a missing MDF decision, locate its rejection gate before inspecting Phase 11.
For an empty reconstruction, check start/end uniqueness, inclusion and EC eligibility.

[Phase tests](../../../../packages/core/tests/unit/application/usecase-designer/use-case-creator/phases/topology-change-analysis/topology-change-analysis.phase.spec.ts)
cover cause precedence, gate/publication, MDF normalization, island warnings,
manual bypass and legacy EC reads. The same
[test directory](../../../../packages/core/tests/unit/application/usecase-designer/use-case-creator/phases/topology-change-analysis/)
contains dedicated expansion/collapse, inventory, manual-precedence and
reconstruction suites. Read those alongside the analyzer being changed.

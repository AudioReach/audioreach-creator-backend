/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {IssueFact} from '../../../../../domain/issues/issue-fact.js';
import {
  RESULT_KIND,
  Result,
} from '../../../../../application/shared/result/result.js';
import {USECASE_TOPOLOGY_DECISION_KIND} from '../../contracts/routing-state.js';
import type {SubgraphRepository} from '../../../../ports/persistence/repositories/subgraph/subgraph.repository.js';
import {ROUTING_MODE} from '../../contracts/routing-input.js';
import type {RoutingContext} from '../../contracts/routing-context.js';
import type {
  TopologyChangeAnalysis,
  UsecaseTopologyDecision,
} from '../../contracts/routing-state.js';
import type {TopologyImpactInventory} from './topology-impact-inventory.js';
import {RoutingIssueFactory} from '../../issues/routing-issue-factory.js';
import {effectiveExistingUsecasesWithManualEdits} from '../../shared/effective-usecase-catalog.js';
import {DeletionReconstructionService} from './deletion-reconstruction.service.js';
import {ManualMdfPrecedenceService} from './manual-mdf-precedence.service.js';
import {MdfExpansionAnalyzer} from './mdf-expansion-analyzer.js';
import {MdfCollapseAnalyzer} from './mdf-collapse-analyzer.js';
import {analyzeTopologyChanges} from './topology-decision-analysis.js';
import {
  deriveAffectedUsecaseSystemIds,
  validateAutomaticDeletionGate,
} from './topology-gate-validator.js';

function appendAutomaticIslandWarnings(
  context: RoutingContext,
  decisions: readonly UsecaseTopologyDecision[],
): void {
  for (const decision of decisions) {
    if (decision.kind !== USECASE_TOPOLOGY_DECISION_KIND.TransitionToIsland)
      continue;
    context.warnings.push(
      RoutingIssueFactory.usecaseAutoIsland(
        decision.usecase.systemId,
        decision.dataLinkLossPairs,
      ),
    );
  }
}

/**
 * Owns Phase 2 committed-UseCase impact analysis.
 *
 * The phase builds one inventory, aggregates deletion and MDF effects per UseCase,
 * finalizes topology decisions, validates selection gates, and publishes the result.
 * It does not persist changes; later staging consumes its output.
 */
export class TopologyChangeAnalysisPhase {
  constructor(
    private readonly deletionReconstruction = new DeletionReconstructionService(),
    private readonly manualMdfPrecedence = new ManualMdfPrecedenceService(),
    private readonly mdfExpansionAnalyzer = new MdfExpansionAnalyzer(),
    private readonly mdfCollapseAnalyzer = new MdfCollapseAnalyzer(),
  ) {}

  async run(
    context: RoutingContext,
    subgraphRepository: SubgraphRepository,
  ): Promise<Result<void, IssueFact>> {
    if (context.input.mode === ROUTING_MODE.Manual) {
      context.topologyChangeAnalysis = {
        affectedUsecaseSystemIds: new Set<number>(),
        decisions: [],
      };
      return Result.ok();
    }

    // Phase 2 reads no graph topology or UC catalog after snapshot construction. Legacy
    // EC Rule B makes one bounded SGKV baseline lookup through the supplied repository.
    const effectiveUsecases = effectiveExistingUsecasesWithManualEdits(
      context.input.graphSnapshot.committedUsecases,
      context.input.activeManualUsecaseEdits,
    );
    const {inventory, analysis} = analyzeTopologyChanges(
      {...context.input.graphSnapshot, committedUsecases: effectiveUsecases},
      this.mdfExpansionAnalyzer,
      this.mdfCollapseAnalyzer,
    );
    // Manual edits can already own the effective topology for an MDF replacement. Apply
    // that precedence before deriving affected UCs or validating client selection.
    const draft = this.applyManualPrecedence(context, analysis);
    const affectedUsecaseSystemIds = deriveAffectedUsecaseSystemIds(
      draft.decisions,
    );
    // Pending replacements change maintenance topology, but must not bypass
    // FR-DEL-02 selection checks for ordinary impacts on the committed owner.
    const hasManualExistingEdits = context.input.activeManualUsecaseEdits.some(
      edit =>
        edit.usecase !== null &&
        effectiveUsecases.some(
          usecase => usecase.systemId === edit.usecase?.systemId,
        ),
    );
    const committedGateAnalysis = hasManualExistingEdits
      ? this.applyManualPrecedence(
          context,
          analyzeTopologyChanges(
            context.input.graphSnapshot,
            this.mdfExpansionAnalyzer,
            this.mdfCollapseAnalyzer,
          ).analysis,
        )
      : draft;
    const gateAffectedUsecaseSystemIds = new Set([
      ...affectedUsecaseSystemIds,
      ...deriveAffectedUsecaseSystemIds(committedGateAnalysis.decisions),
    ]);
    const {selection} = context.input;
    const gateFailure = validateAutomaticDeletionGate({
      ...(selection.selectedUsecaseSystemIds !== undefined && {
        selectedUsecaseSystemIds: new Set(selection.selectedUsecaseSystemIds),
      }),
      affectedUsecaseSystemIds: gateAffectedUsecaseSystemIds,
      affectedUsecases: effectiveUsecases.filter(usecase =>
        gateAffectedUsecaseSystemIds.has(usecase.systemId),
      ),
      activeSubgraphSystemIds: new Set(
        selection.activeSubgraphs.map(subgraph => subgraph.systemId),
      ),
      includedDataLinkSystemIds: new Set(selection.includedDataLinkSystemIds),
      includedControlLinkSystemIds: new Set(
        selection.includedControlLinkSystemIds,
      ),
      overlayDataLinks: context.input.graphSnapshot.overlayDataLinks,
      overlayControlLinks: context.input.graphSnapshot.overlayControlLinks,
      deletedDataLinkSystemIds: new Set(
        inventory.topology.deletedDataLinks.map(link => link.systemId),
      ),
      deletedControlLinkSystemIds: new Set(
        inventory.topology.deletedControlLinks.map(link => link.systemId),
      ),
      deletedSubgraphSystemIds: inventory.topology.deletedSubgraphSystemIds,
    });
    if (gateFailure) return gateFailure;

    // Only automatic routing discovers replacement paths. Manual routing keeps the
    // deletion decision but requires the caller to provide any successor topology.
    const reconstructed = await this.reconstruct(
      context,
      inventory.topology,
      draft,
      subgraphRepository,
    );
    if (reconstructed.kind === RESULT_KIND.Fail) return reconstructed;

    const finalAnalysis: TopologyChangeAnalysis = {
      affectedUsecaseSystemIds,
      decisions: reconstructed.data,
    };
    // Publish only the complete, gate-validated analysis for all later routing phases.
    context.topologyChangeAnalysis = finalAnalysis;
    if (context.input.mode === ROUTING_MODE.Auto)
      appendAutomaticIslandWarnings(context, finalAnalysis.decisions);
    return Result.ok();
  }

  private applyManualPrecedence(
    context: RoutingContext,
    analysis: TopologyChangeAnalysis,
  ): TopologyChangeAnalysis {
    // Suppression is intentionally limited to duplicate MDF maintenance. Ordinary impacts
    // remain decisions and continue through the existing deletion gate.
    return {
      ...analysis,
      decisions: this.manualMdfPrecedence.apply(
        context.input,
        analysis.decisions,
      ),
    };
  }

  private async reconstruct(
    context: RoutingContext,
    inventory: TopologyImpactInventory,
    analysis: TopologyChangeAnalysis,
    subgraphRepository: SubgraphRepository,
  ): Promise<Result<readonly UsecaseTopologyDecision[], IssueFact>> {
    const result = await this.deletionReconstruction.run(
      {
        input: context.input,
        inventory,
        decisions: analysis.decisions,
      },
      subgraphRepository,
    );
    if (result.kind === 'FAIL') return Result.fail(...result.issues);
    return Result.ok(result.data);
  }
}

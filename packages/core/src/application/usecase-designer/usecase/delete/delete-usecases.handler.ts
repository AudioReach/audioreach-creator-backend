/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {EntityRef} from '../../../../domain/identity/entity-identity.js';
import type {IssueFact} from '../../../../domain/issues/issue-fact.js';
import {ENTITY_TYPE} from '../../../../shared/entity-type.js';
import {ISSUE_CODE} from '../../../../shared/issues/operational-codes.js';
import {IssueSeverity} from '../../../../shared/issues/severity.js';
import type {Logger} from '../../../../shared/types/logger.interface.js';
import {unique} from '../../../../shared/utilities/array-utils.js';
import {EntityNamer} from '../../../identity/entity-namer.js';
import type {Issue} from '../../../issues/issue.js';
import {IssueRenderer} from '../../../issues/issue-renderer.js';
import type {CommandHandler} from '../../../orchestration/cqrs/commands/command-handler.js';
import type {UnitOfWork} from '../../../ports/persistence/unit-of-work.js';
import {
  DomainRuleViolationException,
  ResourceNotFoundException,
} from '../../../shared/exceptions/index.js';
import {failedToIssues} from '../../../shared/result/failed-to-issues.js';
import {ControlLinkDeletionService} from '../../control-links/delete/control-link-deletion.service.js';
import {DataLinkDeletionService} from '../../data-links/delete/data-link-deletion.service.js';
import {SubgraphDeletionService} from '../../subgraph/delete/subgraph-deletion.service.js';
import {SubsystemDeletionService} from '../../subsystem/delete/subsystem-deletion.service.js';
import type {
  DeleteUsecasesConfirmationDetails,
  DeleteUsecasesResult,
} from '../dto/delete-usecases.schema.js';
import type {DeleteUsecasesCommand} from './delete-usecases.command.js';
import {
  UsecaseDeletionPlanner,
  type PlannedImportedSubgraph,
  type UsecaseDeletionPlan,
} from './usecase-deletion-planner.js';
import {buildUsecaseDeletionSummary} from './usecase-deletion-summary.js';

export type DeleteUsecasesInternalResult = {
  groupId: string;
  response: DeleteUsecasesResult;
};

/** What the deletes did, before the handler commits or rolls back. */
type Deletion = {
  readonly plan: UsecaseDeletionPlan;
  readonly response: DeleteUsecasesResult;
  /**
   * One issue per imported subgraph the request removes without confirming
   * it. The request commits only when there are none.
   */
  readonly confirmationIssues: readonly Issue[];
  readonly subgraphNames: readonly string[];
};

const COMPONENT = 'DeleteUsecasesHandler';
const TAG = 'usecase-delete';

const usecaseRef = (systemId: number): EntityRef<'UseCase'> => ({
  entityType: ENTITY_TYPE.UseCase,
  systemId,
});

const subgraphRef = (systemId: number): EntityRef<'Subgraph'> => ({
  entityType: ENTITY_TYPE.Subgraph,
  systemId,
});

export class DeleteUsecasesHandler implements CommandHandler<
  DeleteUsecasesCommand,
  DeleteUsecasesInternalResult
> {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly logger?: Logger,
    private readonly subgraphDeletion: SubgraphDeletionService = new SubgraphDeletionService(
      uow,
    ),
    private readonly subsystemDeletion: SubsystemDeletionService = new SubsystemDeletionService(
      uow,
    ),
    private readonly dataLinkDeletion: DataLinkDeletionService = new DataLinkDeletionService(
      uow,
    ),
    private readonly controlLinkDeletion: ControlLinkDeletionService = new ControlLinkDeletionService(
      uow,
    ),
  ) {}

  /**
   * Deletes the requested use cases and everything only they use, in one
   * transaction. It commits only when every requested use case exists and
   * every imported subgraph it removes is confirmed. Otherwise it rolls back
   * and throws:
   * - `ResourceNotFoundException` (404) when a requested use case does not
   *   exist, with one `ENTITY_NOT_FOUND` issue per missing use case.
   * - `DomainRuleViolationException` (422) when an imported subgraph would be
   *   removed without confirmation. Its `details` hold every imported
   *   subgraph to confirm and the summary the confirmed request returns.
   */
  async handle(
    command: DeleteUsecasesCommand,
  ): Promise<DeleteUsecasesInternalResult> {
    const namer = EntityNamer.forUnitOfWork(this.uow, this.logger);
    const usecaseRefs = unique(command.usecaseSystemIds).map(systemId =>
      usecaseRef(systemId),
    );
    let usecaseNames: readonly string[] | undefined;
    let deletion: Deletion;
    await this.uow.startTransaction();
    try {
      // Name before any write: a use case created in this session has no
      // name left to read once it is deleted.
      usecaseNames = await namer.names(usecaseRefs);
      deletion = await this.delete(
        usecaseRefs.map(ref => ref.systemId),
        command.confirmedImportedSubgraphSystemIds,
        namer,
      );
      if (deletion.confirmationIssues.length > 0) {
        const subgraphNames = deletion.confirmationIssues.map(
          issue => issue.impactedEntity?.displayName ?? 'a subgraph',
        );
        this.logger?.logInfo({
          eventName: 'usecase.delete.confirmation_required',
          description:
            `Deleting ${usecaseNames.join(', ')} would remove the imported ` +
            `${subgraphNames.join(', ')} without confirmation; rolled back.`,
          component: COMPONENT,
          tag: TAG,
        });
        await this.uow.rollback();
      } else {
        await this.uow.commit();
      }
    } catch (error) {
      // Name before the rollback. `names` never throws.
      const names = usecaseNames ?? (await namer.names(usecaseRefs));
      if (this.uow.isInTransaction()) await this.uow.rollback();
      this.logger?.logError({
        eventName: 'usecase.delete.failed',
        description: `Deleting ${names.join(', ')} failed; rolled back.`,
        component: COMPONENT,
        tag: TAG,
        error: error instanceof Error ? error : new Error(String(error)),
      });
      throw error;
    }

    if (deletion.confirmationIssues.length > 0) {
      throw new DomainRuleViolationException(
        deletion.confirmationIssues,
        undefined,
        confirmationDetails(deletion),
      );
    }
    this.logger?.logInfo({
      eventName: 'usecase.delete.committed',
      description:
        `Deleted ${usecaseNames.join(', ')}` +
        (deletion.subgraphNames.length > 0
          ? `, and the subgraphs only they used: ${deletion.subgraphNames.join(', ')}.`
          : '.'),
      component: COMPONENT,
      tag: TAG,
    });
    return {
      groupId: this.uow.getWriteContext().groupId,
      response: deletion.response,
    };
  }

  /**
   * Reads and plans before any write, then deletes: the use cases, the links
   * only they covered (FR-DU-03), the subgraphs only they used, and the
   * subsystems that are left empty.
   */
  private async delete(
    usecaseSystemIds: readonly number[],
    confirmedImportedSubgraphSystemIds: readonly number[],
    namer: EntityNamer,
  ): Promise<Deletion> {
    const fileSystemId = this.uow.getWriteContext().session.fileSystemId;
    const usecaseRepository = this.uow.getUsecaseRepository();
    const subsystemRepository = this.uow.getSubsystemRepository();

    const requested = await usecaseRepository.findUseCases(
      fileSystemId,
      usecaseSystemIds,
    );
    if (requested.failed.length > 0) {
      const issues = failedToIssues(requested);
      throw new ResourceNotFoundException(issues[0].message, issues);
    }

    // Read before any write. The subsystems that are already empty stay, and
    // the summary's subsystem fields depend on the file as it was.
    const [
      allUsecases,
      members,
      dataLinks,
      controlLinks,
      orphanSubsystemsBefore,
      hasSubsystems,
    ] = await Promise.all([
      usecaseRepository.findAllUseCases(fileSystemId),
      this.uow
        .getSubgraphRepository()
        .findSubgraphAggregates(
          fileSystemId,
          unique(requested.items.flatMap(usecase => usecase.subgraphSystemIds)),
        ),
      this.uow.getDataLinkRepository().findIntraUcLinks(fileSystemId),
      this.uow.getControlLinkRepository().findIntraUcLinks(fileSystemId),
      subsystemRepository.findOrphanSubsystemSystemIds(fileSystemId),
      subsystemRepository.hasSubsystems(fileSystemId),
    ]);
    const plan = UsecaseDeletionPlanner.plan({
      requestedUsecases: requested.items,
      allUsecases,
      importedSubgraphSystemIds: new Set(
        members.items
          .filter(subgraph => subgraph.isImported)
          .map(subgraph => subgraph.systemId),
      ),
      dataLinks,
      controlLinks,
      confirmedImportedSubgraphSystemIds: new Set(
        confirmedImportedSubgraphSystemIds,
      ),
    });

    // Render and name before any write, so names come from the state before
    // the delete.
    const confirmationIssues = await IssueRenderer.forUnitOfWork(
      this.uow,
    ).render(
      plan.importedSubgraphs
        .filter(subgraph => !subgraph.confirmed)
        .map(subgraph => unconfirmedRemovalIssue(subgraph)),
    );
    const subgraphNames = await namer.names(
      plan.subgraphSystemIds.map(systemId => subgraphRef(systemId)),
    );

    // The use cases go first, so deleting their subgraphs finds no
    // membership of them.
    await usecaseRepository.deleteUsecaseAggregates(
      plan.usecaseSystemIds,
      fileSystemId,
    );
    const dataLinkDeletes = await deleteEach(plan.dataLinkSystemIds, systemId =>
      this.dataLinkDeletion.deleteBySystemId(systemId, fileSystemId),
    );
    const controlLinkDeletes = await deleteEach(
      plan.controlLinkSystemIds,
      systemId =>
        this.controlLinkDeletion.deleteBySystemId(systemId, fileSystemId),
    );
    // Every imported subgraph of the plan may be deleted, confirmed or not.
    // An unconfirmed one makes the handler roll back, and the summary of
    // this complete delete is the 422's `wouldDelete`.
    const subgraphs = await this.subgraphDeletion.deleteSubgraphs(
      plan.subgraphSystemIds,
      fileSystemId,
      new Set(plan.importedSubgraphs.map(subgraph => subgraph.systemId)),
    );
    const subsystems =
      await this.subsystemDeletion.findAndDeleteEmptiedSubsystems(
        new Set(orphanSubsystemsBefore),
        fileSystemId,
      );

    const response = buildUsecaseDeletionSummary({
      usecaseSystemIds: plan.usecaseSystemIds,
      hasSubsystems,
      subgraphs,
      dataLinks: dataLinkDeletes,
      controlLinks: controlLinkDeletes,
      subsystems,
    });
    return {plan, response, confirmationIssues, subgraphNames};
  }
}

/**
 * Deletes one ID at a time: the deletes share the unit of work, and each
 * reads the links the previous one left. `null` means the link no longer
 * exists, so there is nothing to report.
 */
async function deleteEach<T>(
  systemIds: readonly number[],
  deleteOne: (systemId: number) => Promise<T | null>,
): Promise<T[]> {
  const results: T[] = [];
  for (const systemId of systemIds) {
    const result = await deleteOne(systemId);
    if (result !== null) results.push(result);
  }
  return results;
}

/**
 * The issue for an imported subgraph that the request would remove without
 * confirming it. `impactedUsecases` are the requested use cases that contain
 * it; the plan always names at least one.
 */
function unconfirmedRemovalIssue(
  subgraph: PlannedImportedSubgraph,
): IssueFact<typeof ISSUE_CODE.UC_IMPORTED_SUBGRAPH_REMOVAL_UNCONFIRMED> {
  return {
    code: ISSUE_CODE.UC_IMPORTED_SUBGRAPH_REMOVAL_UNCONFIRMED,
    severity: IssueSeverity.Error,
    impactedEntity: subgraphRef(subgraph.systemId),
    impactedUsecases: subgraph.usecaseSystemIds.map(systemId =>
      usecaseRef(systemId),
    ),
  };
}

/** What the client sends back to confirm, and what that request deletes. */
function confirmationDetails({
  plan,
  response,
}: Deletion): DeleteUsecasesConfirmationDetails {
  return {
    requiredConfirmations: {
      confirmedImportedSubgraphSystemIds: plan.importedSubgraphs.map(subgraph =>
        String(subgraph.systemId),
      ),
    },
    wouldDelete: response,
  };
}

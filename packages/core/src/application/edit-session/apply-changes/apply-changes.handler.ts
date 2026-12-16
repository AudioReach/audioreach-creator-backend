/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {CommandHandler} from '../../orchestration/cqrs/commands/command-handler.js';
import type {IdGenerationPort} from '../../ports/id-generation/id-generation.port.js';
import type {UnitOfWork} from '../../ports/persistence/unit-of-work.js';
import type {Logger} from '../../../shared/types/logger.interface.js';
import {Result} from '../../shared/result/result.js';
import {IssueFactory} from '../../../shared/issues/factories.js';
import type {Issue} from '../../issues/issue.js';
import {SOURCE} from '../../shared/change-vocabulary.js';
import {CommitValidationFailedException} from '../../shared/exceptions/commit-validation-failed.exception.js';
import {IssueRenderer} from '../../issues/issue-renderer.js';
import {renderOrThrow} from '../../issues/render-or-throw.js';
import {withTransaction} from '../../shared/transaction/with-transaction.js';
import {SubsystemLinkResolutionService} from '../../usecase-designer/use-case-creator/services/subsystem-link-resolution.service.js';
import type {ApplyChangesCommand} from './apply-changes.command.js';
import {CommitValidationService} from './commit-validation/commit-validation.service.js';
import type {UsecaseCorrection} from './commit-validation/commit-validation.types.js';
import {SgkvMaterializationService} from './commit-validation/sgkv-materialization.service.js';

function toCommitBlocked(
  issues: readonly Issue[],
): CommitValidationFailedException {
  return new CommitValidationFailedException(
    'Commit blocked',
    undefined,
    issues,
  );
}

/**
 * Commits the session's STAGED changes:
 * ① resolve subsystem chains, ② load the projection, ③ run the commit
 * checks, ④ stage the ISLAND pair corrections, ⑤ stage the missing SGKVs,
 * ⑥ apply, ⑦ commit. Any failure rolls back everything. Joins the caller's
 * transaction when one is open; the caller then commits.
 */
export class ApplyChangesHandler implements CommandHandler<
  ApplyChangesCommand,
  Result<Record<string, never>>
> {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly idGeneration: IdGenerationPort,
    logger?: Logger,
    private readonly subsystemLinkResolutionService: SubsystemLinkResolutionService = new SubsystemLinkResolutionService(),
    private readonly commitValidationService: CommitValidationService = new CommitValidationService(),
    private readonly sgkvMaterializationService: SgkvMaterializationService = new SgkvMaterializationService(
      logger,
    ),
  ) {}

  async handle(
    _command: ApplyChangesCommand,
  ): Promise<Result<Record<string, never>>> {
    const renderer = IssueRenderer.forUnitOfWork(this.uow);
    return withTransaction(this.uow, async () => {
      await renderOrThrow(
        await this.subsystemLinkResolutionService.resolveAllChains(
          this.uow,
          this.idGeneration,
        ),
        renderer,
        toCommitBlocked,
      );

      const projection = await this.uow.getCommitProjectionQuery().load();
      const validation = await renderOrThrow(
        this.commitValidationService.validate(projection),
        renderer,
        toCommitBlocked,
      );
      await this.stageCorrections(validation.data.usecaseCorrections);
      await this.sgkvMaterializationService.materialize(
        this.uow,
        projection.fileSystemId,
        projection.stagedSgkvAssignments,
        projection.stagedDeletions.subgraphSystemIds,
      );

      const applied = await this.uow.applyChanges();
      if (!applied) return Result.ok({}, [IssueFactory.noStagedChanges()]);
      return Result.ok({});
    });
  }

  private async stageCorrections(
    corrections: readonly UsecaseCorrection[],
  ): Promise<void> {
    const repository = this.uow.getUsecaseRepository();
    const options = {source: SOURCE.Manual};
    for (const correction of corrections) {
      for (const pair of correction.pairCorrections)
        await repository.reverseSgPairDirection(
          correction.usecaseSystemId,
          pair.removePair.sourceSubgraphSystemId,
          pair.removePair.destSubgraphSystemId,
          options,
        );
      if (correction.newType !== undefined)
        await repository.changeType(
          correction.usecaseSystemId,
          correction.newType,
          options,
        );
    }
  }
}

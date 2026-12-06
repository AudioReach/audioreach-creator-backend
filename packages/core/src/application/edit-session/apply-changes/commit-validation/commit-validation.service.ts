/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {CommitProjection} from '../../../ports/persistence/commit-projection-query.js';
import type {IssueFact} from '../../../../domain/issues/issue-fact.js';
import {Result} from '../../../shared/result/result.js';
import type {Result as ResultType} from '../../../shared/result/result.js';
import {toEffectiveGraph} from './commit-state-effective-graph.js';
import type {CommitValidationOutcome} from './commit-validation.types.js';
import {normalizeIslandDirections} from './island-direction-normalizer.js';
import {validateNewUsecases} from './new-usecase-validator.js';
import {validateExistingUsecaseImpact} from './existing-usecase-impact-validator.js';
import {validateCommitOrphans} from './commit-orphan-validator.js';
import {validateManualDependencies} from './commit-manual-dependency-validator.js';
import {validateSgkvAssignments} from './commit-sgkv-validator.js';

/**
 * Runs the commit safety checks (FR-COMMIT-01) over the commit projection,
 * in the order a → b1 → b2 → c → d → e. Every check runs, so one failure
 * reports every problem. Returns the ISLAND pair corrections from (a) on
 * success; the handler stages them.
 */
export class CommitValidationService {
  validate(
    projection: CommitProjection,
  ): ResultType<CommitValidationOutcome, IssueFact> {
    const beforeGraph = toEffectiveGraph(projection.before);
    const afterGraph = toEffectiveGraph(projection.after);

    const {corrections, correctedUsecases} = normalizeIslandDirections(
      projection,
      afterGraph,
    );
    const scope = new Set([
      ...projection.stagedUsecaseSystemIds.created,
      ...projection.stagedUsecaseSystemIds.updated,
    ]);

    const issues: IssueFact[] = [
      ...validateNewUsecases(correctedUsecases, scope, afterGraph),
      ...validateExistingUsecaseImpact(projection, {
        before: beforeGraph,
        after: afterGraph,
      }),
      ...validateCommitOrphans(
        projection.before,
        projection.after,
        correctedUsecases,
      ),
      ...validateManualDependencies(projection),
      ...validateSgkvAssignments(projection),
    ];
    if (issues.length > 0) return Result.fail(...issues);
    return Result.ok({usecaseCorrections: corrections});
  }
}

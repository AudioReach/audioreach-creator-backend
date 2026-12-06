/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {CommitProjection} from '../../../ports/persistence/commit-projection-query.js';
import type {IssueFact} from '../../../../domain/issues/issue-fact.js';
import type {RoutingGraphSnapshot} from '../../../usecase-designer/use-case-creator/contracts/routing-input.js';
import {ManualUsecaseDependencyValidator} from '../../../usecase-designer/use-case-creator/phases/pre-validation/manual-usecase-dependency-validator.js';
import {CommitIssueFactory} from './issues/commit-issue-factory.js';

/**
 * The snapshot fields `ManualUsecaseDependencyValidator` reads, built from
 * the `after` state. The `deleted*` lists stay empty: a staged deletion has
 * already removed the subgraph from the edit's effective UseCase and the link
 * from `after`, so the validator reports it as missing either way.
 */
function toDependencySnapshot(
  projection: CommitProjection,
): RoutingGraphSnapshot {
  return {
    subgraphs: [],
    mdf: {effective: new Set(), deleted: new Set()},
    routableDataLinks: [],
    routableControlLinks: [],
    overlayDataLinks: projection.after.dataLinks,
    overlayControlLinks: projection.after.controlLinks,
    committedUsecases: [],
    sessionEdits: {
      addedSgs: [],
      deletedSgs: [],
      addedDataLinks: [],
      deletedDataLinks: [],
      addedControlLinks: [],
      deletedControlLinks: [],
    },
    committedDataLinks: [],
  };
}

/**
 * Check (d): every STAGED MANUAL UseCase edit still has the subgraphs and
 * links it was built from. Reuses the routing rules unchanged.
 */
export function validateManualDependencies(
  projection: CommitProjection,
  validator: ManualUsecaseDependencyValidator = new ManualUsecaseDependencyValidator(),
): IssueFact[] {
  const snapshot = toDependencySnapshot(projection);
  const issues: IssueFact[] = [];
  for (const edit of [...projection.activeManualUsecaseEdits].sort(
    (left, right) => left.changeId - right.changeId,
  )) {
    const missing = validator.validate(edit, snapshot);
    if (missing !== null)
      issues.push(
        CommitIssueFactory.manualUsecaseDependenciesBroken(edit, missing),
      );
  }
  return issues;
}

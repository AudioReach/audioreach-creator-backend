/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {CommitUsecaseProjectionModel} from '../../../ports/persistence/commit-projection-query.js';
import type {SubgraphPair} from '../../../ports/persistence/repositories/shared/links-for-pair.js';
import type {IssueFact} from '../../../../domain/issues/issue-fact.js';
import type {EffectiveGraph} from '../../../usecase-designer/use-case-creator/phases/island-transition/effective-graph.js';
import {CommitIssueFactory} from './issues/commit-issue-factory.js';
import {isPairSupported} from './commit-state-effective-graph.js';
import {sortedUnique} from '../../../../shared/utilities/array-utils.js';

/**
 * Check (b1): every staged created or updated UseCase is valid on the `after`
 * graph. `usecases` are the post-(a) use cases.
 */
export function validateNewUsecases(
  usecases: readonly CommitUsecaseProjectionModel[],
  scope: ReadonlySet<number>,
  afterGraph: EffectiveGraph,
): IssueFact[] {
  const issues: IssueFact[] = [];
  for (const usecase of [...usecases].sort(
    (left, right) => left.systemId - right.systemId,
  )) {
    if (!scope.has(usecase.systemId)) continue;
    const missing = sortedUnique(
      usecase.subgraphSystemIds.filter(
        id => !afterGraph.scopeSubgraphSystemIds.has(id),
      ),
    );
    if (missing.length > 0) {
      issues.push(
        CommitIssueFactory.usecaseSubgraphMissing(usecase.systemId, missing),
      );
      continue;
    }
    for (const pair of usecase.pairs) {
      const issue = validatePair(usecase, pair, afterGraph);
      if (issue !== null) issues.push(issue);
    }
  }
  return issues;
}

function validatePair(
  usecase: CommitUsecaseProjectionModel,
  pair: SubgraphPair,
  afterGraph: EffectiveGraph,
): IssueFact | null {
  if (
    isPairSupported(
      afterGraph,
      pair.sourceSubgraphSystemId,
      pair.destSubgraphSystemId,
    )
  )
    return null;
  return CommitIssueFactory.usecasePairUnsupported(usecase.systemId, pair);
}

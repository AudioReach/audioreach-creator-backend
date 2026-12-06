/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {
  CommitGraphState,
  CommitUsecaseView,
} from '../../../ports/persistence/commit-projection-query.js';
import type {IssueFact} from '../../../../domain/issues/issue-fact.js';
import {
  buildUsecaseCoverage,
  isIntraUsecaseLink,
  isOrphanControlLink,
  isOrphanDataLink,
  isOrphanSubgraph,
  type UsecaseStructure,
} from '../../../usecase-designer/use-case-creator/shared/orphan-predicates.js';
import {CommitIssueFactory} from './issues/commit-issue-factory.js';
import {sortedUnique} from '../../../../shared/utilities/array-utils.js';

interface OrphanSets {
  readonly subgraphs: ReadonlySet<number>;
  readonly dataLinks: ReadonlySet<number>;
  readonly controlLinks: ReadonlySet<number>;
  readonly subsystems: ReadonlySet<number>;
}

function findOrphans(
  state: CommitGraphState,
  usecases: readonly CommitUsecaseView[],
): OrphanSets {
  const structures: UsecaseStructure[] = usecases.map(usecase => ({
    subgraphSystemIds: usecase.subgraphSystemIds,
    subgraphPairs: usecase.pairs,
  }));
  const coverage = buildUsecaseCoverage(structures);
  return {
    subgraphs: new Set(
      state.subgraphSystemIds.filter(id => isOrphanSubgraph(id, coverage)),
    ),
    dataLinks: new Set(
      state.dataLinks
        .filter(
          link =>
            isIntraUsecaseLink(link, structures) &&
            isOrphanDataLink(link, coverage),
        )
        .map(link => link.systemId),
    ),
    controlLinks: new Set(
      state.controlLinks
        .filter(
          link =>
            isIntraUsecaseLink(link, structures) &&
            isOrphanControlLink(link, coverage),
        )
        .map(link => link.systemId),
    ),
    subsystems: new Set(state.orphanSubsystemSystemIds),
  };
}

function introduced(
  after: ReadonlySet<number>,
  before: ReadonlySet<number>,
): number[] {
  return sortedUnique([...after].filter(id => !before.has(id)));
}

/**
 * Check (c): only orphans that this commit introduces block it
 * (`orphans(after) \ orphans(before)`). A data or control link counts only
 * when both of its subgraphs are members of one UseCase. `afterUsecases` are
 * the post-(a) views.
 */
export function validateCommitOrphans(
  before: CommitGraphState,
  after: CommitGraphState,
  afterUsecases: readonly CommitUsecaseView[],
): IssueFact[] {
  const beforeOrphans = findOrphans(before, before.usecases);
  const afterOrphans = findOrphans(after, afterUsecases);
  return [
    ...introduced(afterOrphans.subgraphs, beforeOrphans.subgraphs).map(id =>
      CommitIssueFactory.orphanSubgraph(id),
    ),
    ...introduced(afterOrphans.dataLinks, beforeOrphans.dataLinks).map(id =>
      CommitIssueFactory.orphanDataLink(id),
    ),
    ...introduced(afterOrphans.controlLinks, beforeOrphans.controlLinks).map(
      id => CommitIssueFactory.orphanControlLink(id),
    ),
    ...introduced(afterOrphans.subsystems, beforeOrphans.subsystems).map(id =>
      CommitIssueFactory.orphanSubsystem(id),
    ),
  ];
}

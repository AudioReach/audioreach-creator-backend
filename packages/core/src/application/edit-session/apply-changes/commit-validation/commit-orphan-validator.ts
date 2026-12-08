/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {
  CommitGraphSnapshot,
  CommitUsecaseProjectionModel,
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
  snapshot: CommitGraphSnapshot,
  usecases: readonly CommitUsecaseProjectionModel[],
): OrphanSets {
  const structures: UsecaseStructure[] = usecases.map(usecase => ({
    subgraphSystemIds: usecase.subgraphSystemIds,
    subgraphPairs: usecase.pairs,
  }));
  const coverage = buildUsecaseCoverage(structures);
  return {
    subgraphs: new Set(
      snapshot.subgraphSystemIds.filter(id => isOrphanSubgraph(id, coverage)),
    ),
    dataLinks: new Set(
      snapshot.dataLinks
        .filter(
          link =>
            isIntraUsecaseLink(link, structures) &&
            isOrphanDataLink(link, coverage),
        )
        .map(link => link.systemId),
    ),
    controlLinks: new Set(
      snapshot.controlLinks
        .filter(
          link =>
            isIntraUsecaseLink(link, structures) &&
            isOrphanControlLink(link, coverage),
        )
        .map(link => link.systemId),
    ),
    subsystems: new Set(snapshot.orphanSubsystemSystemIds),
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
 * the post-(a) use cases.
 */
export function validateCommitOrphans(
  before: CommitGraphSnapshot,
  after: CommitGraphSnapshot,
  afterUsecases: readonly CommitUsecaseProjectionModel[],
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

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
  isOrphanControlLink,
  isOrphanDataLink,
  isOrphanSubgraph,
  type LinkEndpoints,
  type UsecaseCoverage,
} from '../../../usecase-designer/use-case-creator/shared/orphan-predicates.js';
import {CommitIssueFactory} from './issues/commit-issue-factory.js';
import {sortedUnique} from '../../../../shared/utilities/array-utils.js';

interface OrphanSets {
  readonly subgraphs: ReadonlySet<number>;
  readonly dataLinks: ReadonlySet<number>;
  readonly controlLinks: ReadonlySet<number>;
  readonly subsystems: ReadonlySet<number>;
}

/** An inter-usecase link with an endpoint that is a member of no use case. */
function hasOrphanEndpoint(
  link: LinkEndpoints,
  coverage: UsecaseCoverage,
): boolean {
  return (
    isOrphanSubgraph(link.sourceSubgraphSystemId, coverage) ||
    isOrphanSubgraph(link.destSubgraphSystemId, coverage)
  );
}

function findOrphans(
  snapshot: CommitGraphSnapshot,
  usecases: readonly CommitUsecaseProjectionModel[],
): OrphanSets {
  const coverage = buildUsecaseCoverage(
    usecases.map(usecase => ({
      subgraphSystemIds: usecase.subgraphSystemIds,
      subgraphPairs: usecase.pairs,
    })),
  );
  const orphanDataLinks = [
    ...snapshot.dataLinks.filter(link => isOrphanDataLink(link, coverage)),
    ...snapshot.interUsecaseDataLinks.filter(link =>
      hasOrphanEndpoint(link, coverage),
    ),
  ];
  const orphanControlLinks = [
    ...snapshot.controlLinks.filter(link =>
      isOrphanControlLink(link, coverage),
    ),
    ...snapshot.interUsecaseControlLinks.filter(link =>
      hasOrphanEndpoint(link, coverage),
    ),
  ];
  return {
    subgraphs: new Set(
      snapshot.subgraphSystemIds.filter(id => isOrphanSubgraph(id, coverage)),
    ),
    dataLinks: new Set(orphanDataLinks.map(link => link.systemId)),
    controlLinks: new Set(orphanControlLinks.map(link => link.systemId)),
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
 * (`orphans(after) \ orphans(before)`). A routed data link is an orphan when
 * no use case has its directed pair, a routed control link when no use case
 * has its pair in either direction. An inter-usecase link is an orphan when
 * one of its subgraphs is a member of no use case; its subgraphs need not
 * share one. `afterUsecases` are the post-(a) use cases.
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

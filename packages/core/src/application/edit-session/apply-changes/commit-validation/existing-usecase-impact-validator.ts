/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {
  CommitProjection,
  CommitUsecaseProjectionModel,
} from '../../../ports/persistence/commit-projection-query.js';
import type {SubgraphPair} from '../../../ports/persistence/repositories/shared/links-for-pair.js';
import type {IssueFact} from '../../../../domain/issues/issue-fact.js';
import {USECASE_TYPE} from '../../../../domain/entities/usecase-data/usecase/usecase-type.js';
import {hasDirectedDataLink} from '../../../usecase-designer/use-case-creator/phases/island-transition/effective-graph.js';
import type {EffectiveGraph} from '../../../usecase-designer/use-case-creator/phases/island-transition/effective-graph.js';
import {CommitIssueFactory} from './issues/commit-issue-factory.js';
import {isPairSupported} from './commit-state-effective-graph.js';
import {sortedUnique} from '../../../../shared/utilities/array-utils.js';

interface ImpactGraphs {
  readonly before: EffectiveGraph;
  readonly after: EffectiveGraph;
}

interface DeletedIds {
  readonly subgraphs: ReadonlySet<number>;
  readonly dataLinks: ReadonlySet<number>;
  readonly controlLinks: ReadonlySet<number>;
}

interface LinkEnds {
  readonly systemId: number;
  readonly sourceSubgraphSystemId: number;
  readonly destSubgraphSystemId: number;
}

interface BrokenLinks {
  readonly dataLinks: readonly number[];
  readonly controlLinks: readonly number[];
}

/**
 * Check (b2): a committed UseCase that this commit does not delete or update
 * must not be broken by the staged changes. Uses the UseCase's `before`
 * topology, because a deleted subgraph also drops its memberships and pairs
 * from `after`.
 */
export function validateExistingUsecaseImpact(
  projection: CommitProjection,
  graphs: ImpactGraphs,
): IssueFact[] {
  const {stagedDeletions, stagedUsecaseSystemIds} = projection;
  const skipped = new Set([
    ...stagedUsecaseSystemIds.deleted,
    ...stagedUsecaseSystemIds.updated,
  ]);
  const deleted: DeletedIds = {
    subgraphs: new Set(stagedDeletions.subgraphSystemIds),
    dataLinks: new Set(stagedDeletions.dataLinkSystemIds),
    controlLinks: new Set(stagedDeletions.controlLinkSystemIds),
  };
  const issues: IssueFact[] = [];
  for (const usecase of [...projection.before.usecases].sort(
    (left, right) => left.systemId - right.systemId,
  )) {
    if (skipped.has(usecase.systemId)) continue;
    const issue = validateUsecase(usecase, deleted, projection, graphs);
    if (issue !== null) issues.push(issue);
  }
  return issues;
}

function validateUsecase(
  usecase: CommitUsecaseProjectionModel,
  deleted: DeletedIds,
  projection: CommitProjection,
  graphs: ImpactGraphs,
): IssueFact | null {
  const subgraphs = usecase.subgraphSystemIds.filter(id =>
    deleted.subgraphs.has(id),
  );
  const broken = usecase.pairs
    .map(pair => brokenPairLinks(usecase, pair, deleted, projection, graphs))
    .filter(links => links !== null);
  if (subgraphs.length === 0 && broken.length === 0) return null;

  return CommitIssueFactory.routingRequired(usecase.systemId, {
    subgraphSystemIds: sortedUnique(subgraphs),
    dataLinkSystemIds: sortedUnique(broken.flatMap(links => links.dataLinks)),
    controlLinkSystemIds: sortedUnique(
      broken.flatMap(links => links.controlLinks),
    ),
  });
}

/** The deleted links that broke this pair, or `null` if the pair still works. */
function brokenPairLinks(
  usecase: CommitUsecaseProjectionModel,
  pair: SubgraphPair,
  deleted: DeletedIds,
  projection: CommitProjection,
  graphs: ImpactGraphs,
): BrokenLinks | null {
  const source = pair.sourceSubgraphSystemId;
  const dest = pair.destSubgraphSystemId;
  const {dataLinks, controlLinks} = projection.before;

  const lostSupport =
    isPairSupported(graphs.before, source, dest) &&
    !isPairSupported(graphs.after, source, dest);
  if (lostSupport)
    return {
      dataLinks: deletedLinksForward(dataLinks, deleted.dataLinks, pair),
      controlLinks: deletedLinksEitherWay(
        controlLinks,
        deleted.controlLinks,
        pair,
      ),
    };

  const lostLinkedDirection =
    usecase.type === USECASE_TYPE.Linked &&
    hasDirectedDataLink(graphs.before, source, dest) &&
    !hasDirectedDataLink(graphs.after, source, dest);
  if (lostLinkedDirection)
    return {
      dataLinks: deletedLinksForward(dataLinks, deleted.dataLinks, pair),
      controlLinks: [],
    };

  return null;
}

function isForward(link: LinkEnds, pair: SubgraphPair): boolean {
  return (
    link.sourceSubgraphSystemId === pair.sourceSubgraphSystemId &&
    link.destSubgraphSystemId === pair.destSubgraphSystemId
  );
}

function isReverse(link: LinkEnds, pair: SubgraphPair): boolean {
  return (
    link.sourceSubgraphSystemId === pair.destSubgraphSystemId &&
    link.destSubgraphSystemId === pair.sourceSubgraphSystemId
  );
}

/** Deleted links from the pair's source subgraph to its destination. */
function deletedLinksForward(
  links: readonly LinkEnds[],
  deleted: ReadonlySet<number>,
  pair: SubgraphPair,
): number[] {
  return links
    .filter(link => deleted.has(link.systemId) && isForward(link, pair))
    .map(link => link.systemId);
}

/** Deleted links between the pair's two subgraphs, in either direction. */
function deletedLinksEitherWay(
  links: readonly LinkEnds[],
  deleted: ReadonlySet<number>,
  pair: SubgraphPair,
): number[] {
  return links
    .filter(
      link =>
        deleted.has(link.systemId) &&
        (isForward(link, pair) || isReverse(link, pair)),
    )
    .map(link => link.systemId);
}

/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {SubgraphPair} from '../../../ports/persistence/repositories/shared/links-for-pair.js';
import {directedPairKey, unorderedPairKey} from './usecase-topology.js';

/** The structure of a use case that decides which components it covers. */
export interface UsecaseStructure {
  readonly subgraphSystemIds: readonly number[];
  readonly subgraphPairs: readonly SubgraphPair[];
}

/** The subgraphs and pairs that a set of use cases covers. */
export interface UsecaseCoverage {
  readonly subgraphSystemIds: ReadonlySet<number>;
  readonly directedPairKeys: ReadonlySet<string>;
  readonly unorderedPairKeys: ReadonlySet<string>;
}

/** A data or control link, by the subgraphs it joins. */
export interface LinkEndpoints {
  readonly sourceSubgraphSystemId: number;
  readonly destSubgraphSystemId: number;
}

export function buildUsecaseCoverage(
  usecases: Iterable<UsecaseStructure>,
): UsecaseCoverage {
  const subgraphSystemIds = new Set<number>();
  const directedPairKeys = new Set<string>();
  const unorderedPairKeys = new Set<string>();
  for (const usecase of usecases) {
    for (const systemId of usecase.subgraphSystemIds)
      subgraphSystemIds.add(systemId);
    for (const pair of usecase.subgraphPairs) {
      directedPairKeys.add(
        directedPairKey(pair.sourceSubgraphSystemId, pair.destSubgraphSystemId),
      );
      unorderedPairKeys.add(
        unorderedPairKey(
          pair.sourceSubgraphSystemId,
          pair.destSubgraphSystemId,
        ),
      );
    }
  }
  return {subgraphSystemIds, directedPairKeys, unorderedPairKeys};
}

/** A subgraph that is a member of no use case. */
export function isOrphanSubgraph(
  subgraphSystemId: number,
  coverage: UsecaseCoverage,
): boolean {
  return !coverage.subgraphSystemIds.has(subgraphSystemId);
}

/** A data link whose directed pair is in no use case. */
export function isOrphanDataLink(
  link: LinkEndpoints,
  coverage: UsecaseCoverage,
): boolean {
  return !coverage.directedPairKeys.has(
    directedPairKey(link.sourceSubgraphSystemId, link.destSubgraphSystemId),
  );
}

/** A control link whose pair, in either direction, is in no use case. */
export function isOrphanControlLink(
  link: LinkEndpoints,
  coverage: UsecaseCoverage,
): boolean {
  return !coverage.unorderedPairKeys.has(
    unorderedPairKey(link.sourceSubgraphSystemId, link.destSubgraphSystemId),
  );
}

/** A link whose two subgraphs are both members of one use case. */
export function isIntraUsecaseLink(
  link: LinkEndpoints,
  usecases: Iterable<UsecaseStructure>,
): boolean {
  for (const usecase of usecases) {
    const members = new Set(usecase.subgraphSystemIds);
    if (
      members.has(link.sourceSubgraphSystemId) &&
      members.has(link.destSubgraphSystemId)
    )
      return true;
  }
  return false;
}

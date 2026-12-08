/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {CommitGraphSnapshot} from '../../../ports/persistence/commit-projection-query.js';
import {
  hasControlLinkBetween,
  hasDirectedDataLink,
} from '../../../usecase-designer/use-case-creator/phases/island-transition/effective-graph.js';
import type {EffectiveGraph} from '../../../usecase-designer/use-case-creator/phases/island-transition/effective-graph.js';
import {
  directedPairKey,
  unorderedPairKey,
} from '../../../usecase-designer/use-case-creator/shared/usecase-topology.js';

/**
 * Builds the routing `EffectiveGraph` for one commit snapshot, so the commit
 * checks use the same link predicates as routing (`hasDirectedDataLink`,
 * `hasControlLinkBetween`).
 *
 * The projection links are already the routed ones (data Normal/Ec, control
 * Normal, between two different subgraphs).
 */
export function toEffectiveGraph(
  snapshot: CommitGraphSnapshot,
): EffectiveGraph {
  const scopeSubgraphSystemIds = new Set(snapshot.subgraphSystemIds);
  const inScope = (link: {
    readonly sourceSubgraphSystemId: number;
    readonly destSubgraphSystemId: number;
  }): boolean =>
    scopeSubgraphSystemIds.has(link.sourceSubgraphSystemId) &&
    scopeSubgraphSystemIds.has(link.destSubgraphSystemId);

  const directedDataLinkKeys = new Set<string>();
  const destinationsBySource = new Map<number, Set<number>>();
  for (const link of snapshot.dataLinks) {
    if (!inScope(link)) continue;
    directedDataLinkKeys.add(
      directedPairKey(link.sourceSubgraphSystemId, link.destSubgraphSystemId),
    );
    const destinations =
      destinationsBySource.get(link.sourceSubgraphSystemId) ?? new Set();
    destinations.add(link.destSubgraphSystemId);
    destinationsBySource.set(link.sourceSubgraphSystemId, destinations);
  }

  const controlLinkPairKeys = new Set<string>();
  for (const link of snapshot.controlLinks) {
    if (!inScope(link)) continue;
    controlLinkPairKeys.add(
      unorderedPairKey(link.sourceSubgraphSystemId, link.destSubgraphSystemId),
    );
  }

  const dataLinkDestinationsBySource = new Map<number, readonly number[]>();
  for (const [source, destinations] of destinationsBySource) {
    dataLinkDestinationsBySource.set(
      source,
      [...destinations].sort((left, right) => left - right),
    );
  }

  return {
    scopeSubgraphSystemIds,
    mdfSubgraphSystemIds: new Set(),
    directedDataLinkKeys,
    controlLinkPairKeys,
    dataLinkDestinationsBySource,
  };
}

/**
 * True when a link backs the pair `source → dest`. A data link decides the
 * direction: the pair needs a data link `source → dest`, and a data link
 * `dest → source` makes it unsupported even when a control link joins the
 * two. A control link backs the pair in either direction, but only when no
 * data link joins the two subgraphs.
 */
export function isPairSupported(
  graph: EffectiveGraph,
  source: number,
  dest: number,
): boolean {
  if (hasDirectedDataLink(graph, source, dest)) return true;
  if (hasDirectedDataLink(graph, dest, source)) return false;
  return hasControlLinkBetween(graph, source, dest);
}

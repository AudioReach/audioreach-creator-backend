/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {CommitProjection} from '../../../ports/persistence/commit-projection-query.js';
import type {IssueFact} from '../../../../domain/issues/issue-fact.js';
import {RoutingIssueFactory} from '../../../usecase-designer/use-case-creator/issues/routing-issue-factory.js';
import {sortedUnique} from '../../../../shared/utilities/array-utils.js';

/**
 * Check (e): the staged SGKV assignments can be materialized.
 *
 * - E1: a value definition that does not exist gives one VALUE-NOT-FOUND fact
 *   per subgraph.
 * - E3: one assignment (one UseCase's selection on one subgraph) with two
 *   values of the same key gives MALFORMED. Assignments are never merged, so
 *   two UseCases may select different values of one key on a shared subgraph.
 * - E2: an empty assignment is valid and is skipped.
 */
export function validateSgkvAssignments(
  projection: CommitProjection,
): IssueFact[] {
  const missing = new Set(projection.missingValueDefinitionSystemIds);
  const keyByValue = projection.keySystemIdByValueDefinitionSystemId;
  const missingBySubgraph = new Map<number, number[]>();
  const malformed: IssueFact[] = [];

  for (const assignment of projection.stagedSgkvAssignments) {
    const valueIds = assignment.valueDefinitionSystemIds;
    if (valueIds.length === 0) continue;
    const absent = valueIds.filter(id => missing.has(id));
    if (absent.length > 0) {
      const list = missingBySubgraph.get(assignment.subgraphSystemId) ?? [];
      list.push(...absent);
      missingBySubgraph.set(assignment.subgraphSystemId, list);
    }
    const known = sortedUnique(valueIds.filter(id => keyByValue.has(id)));
    const keys = new Set(known.map(id => keyByValue.get(id)));
    if (keys.size < known.length)
      malformed.push(
        RoutingIssueFactory.sgkvMalformed(assignment.subgraphSystemId, known),
      );
  }

  const notFound = [...missingBySubgraph.entries()]
    .sort(([left], [right]) => left - right)
    .map(([subgraphSystemId, ids]) =>
      RoutingIssueFactory.sgkvValuesNotFound(
        subgraphSystemId,
        sortedUnique(ids),
      ),
    );
  return [...notFound, ...malformed];
}

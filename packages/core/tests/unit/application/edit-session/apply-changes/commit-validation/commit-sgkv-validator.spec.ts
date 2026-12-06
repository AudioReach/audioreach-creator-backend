/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {describe, expect, it} from '@jest/globals';
import {validateSgkvAssignments} from '../../../../../../src/application/edit-session/apply-changes/commit-validation/commit-sgkv-validator.js';
import {RoutingIssueFactory} from '../../../../../../src/application/usecase-designer/use-case-creator/issues/routing-issue-factory.js';
import {projection} from './commit-projection.fixture.js';

/** Values 11 and 12 belong to key 1; value 21 to key 2. */
const keySystemIdByValueDefinitionSystemId = new Map([
  [11, 1],
  [12, 1],
  [21, 2],
]);

const assign = (subgraphSystemId: number, ...valueIds: number[]) => ({
  subgraphSystemId,
  valueDefinitionSystemIds: valueIds,
});

describe('validateSgkvAssignments', () => {
  it('accepts one value per key and empty assignments', () => {
    const issues = validateSgkvAssignments(
      projection({
        keySystemIdByValueDefinitionSystemId,
        stagedSgkvAssignments: [assign(5, 11, 21), assign(6)],
      }),
    );

    expect(issues).toEqual([]);
  });

  it('reports the missing values of each subgraph once', () => {
    const issues = validateSgkvAssignments(
      projection({
        keySystemIdByValueDefinitionSystemId,
        missingValueDefinitionSystemIds: [98, 99],
        stagedSgkvAssignments: [
          assign(5, 11, 99),
          assign(5, 98),
          assign(6, 21),
        ],
      }),
    );

    expect(issues).toEqual([
      RoutingIssueFactory.sgkvValuesNotFound(5, [98, 99]),
    ]);
  });

  it('reports an assignment with two values of the same key', () => {
    const issues = validateSgkvAssignments(
      projection({
        keySystemIdByValueDefinitionSystemId,
        stagedSgkvAssignments: [assign(5, 12, 11, 21)],
      }),
    );

    expect(issues).toEqual([
      RoutingIssueFactory.sgkvMalformed(5, [11, 12, 21]),
    ]);
  });

  it('accepts two use cases selecting different values of one key on a shared subgraph', () => {
    const issues = validateSgkvAssignments(
      projection({
        keySystemIdByValueDefinitionSystemId,
        stagedSgkvAssignments: [assign(5, 11), assign(5, 12)],
      }),
    );

    expect(issues).toEqual([]);
  });
});

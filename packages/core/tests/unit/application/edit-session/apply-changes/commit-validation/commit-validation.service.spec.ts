/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {describe, expect, it} from '@jest/globals';
import {RESULT_KIND} from '../../../../../../src/application/shared/result/result.js';
import {CommitValidationService} from '../../../../../../src/application/edit-session/apply-changes/commit-validation/commit-validation.service.js';
import {CommitIssueFactory} from '../../../../../../src/application/edit-session/apply-changes/commit-validation/issues/commit-issue-factory.js';
import {RoutingIssueFactory} from '../../../../../../src/application/usecase-designer/use-case-creator/issues/routing-issue-factory.js';
import {
  controlLink,
  dataLink,
  graphState,
  projection,
  usecase,
} from './commit-projection.fixture.js';

const twoSubgraphs = graphState({
  subgraphSystemIds: [1, 2],
  dataLinks: [dataLink(100, 1, 2)],
});

describe('CommitValidationService', () => {
  it('returns the ISLAND corrections when every check passes', () => {
    const service = new CommitValidationService();
    const after = graphState({
      ...twoSubgraphs,
      subgraphSystemIds: [1, 2, 3],
      controlLinks: [controlLink(200, 2, 3)],
      usecases: [
        usecase(
          30,
          [1, 2, 3],
          [
            [2, 1],
            [2, 3],
          ],
        ),
      ],
    });

    const result = service.validate(
      projection({
        after,
        before: graphState({...after, usecases: []}),
        stagedUsecaseSystemIds: {created: [30]},
      }),
    );

    expect(result.kind).toBe(RESULT_KIND.Ok);
    if (result.kind === RESULT_KIND.Ok)
      expect(result.data.usecaseCorrections).toEqual([
        expect.objectContaining({usecaseSystemId: 30}),
      ]);
  });

  it('collects the facts of every failing check into one failure', () => {
    const service = new CommitValidationService();
    const before = graphState({
      ...twoSubgraphs,
      usecases: [usecase(30, [1, 2], [[1, 2]])],
    });

    const result = service.validate(
      projection({
        before,
        after: graphState({...before, dataLinks: []}),
        stagedDeletions: {dataLinkSystemIds: [100]},
        missingValueDefinitionSystemIds: [99],
        stagedSgkvAssignments: [
          {subgraphSystemId: 1, valueDefinitionSystemIds: [99]},
        ],
      }),
    );

    expect(result.kind).toBe(RESULT_KIND.Fail);
    if (result.kind === RESULT_KIND.Fail)
      expect(result.issues).toEqual([
        CommitIssueFactory.routingRequired(30, {
          subgraphSystemIds: [],
          dataLinkSystemIds: [100],
          controlLinkSystemIds: [],
        }),
        RoutingIssueFactory.sgkvValuesNotFound(1, [99]),
      ]);
  });
});

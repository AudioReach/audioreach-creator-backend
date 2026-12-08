/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {describe, expect, it} from '@jest/globals';
import type {CommitUsecaseProjectionModel} from '../../../../../../src/application/ports/persistence/commit-projection-query.js';
import {toEffectiveGraph} from '../../../../../../src/application/edit-session/apply-changes/commit-validation/commit-state-effective-graph.js';
import {CommitIssueFactory} from '../../../../../../src/application/edit-session/apply-changes/commit-validation/issues/commit-issue-factory.js';
import {validateNewUsecases} from '../../../../../../src/application/edit-session/apply-changes/commit-validation/new-usecase-validator.js';
import {USECASE_TYPE} from '../../../../../../src/domain/entities/usecase-data/usecase/usecase-type.js';
import {
  controlLink,
  dataLink,
  graphState,
  usecase,
} from './commit-projection.fixture.js';

const after = graphState({
  subgraphSystemIds: [1, 2, 3, 4],
  dataLinks: [dataLink(100, 1, 2), dataLink(101, 2, 3)],
  controlLinks: [controlLink(200, 3, 4)],
});

function validate(usecases: readonly CommitUsecaseProjectionModel[]) {
  return validateNewUsecases(
    usecases,
    new Set(usecases.map(item => item.systemId)),
    toEffectiveGraph(after),
  );
}

const pair = (source: number, dest: number) => ({
  sourceSubgraphSystemId: source,
  destSubgraphSystemId: dest,
});

describe('validateNewUsecases', () => {
  it('reports all missing subgraphs of a use case once, without pair facts', () => {
    const issues = validate([usecase(30, [1, 8, 9], [[1, 9]])]);

    expect(issues).toEqual([
      CommitIssueFactory.usecaseSubgraphMissing(30, [8, 9]),
    ]);
  });

  it('reports a pair with no link in either direction', () => {
    const issues = validate([usecase(30, [1, 4], [[1, 4]])]);

    expect(issues).toEqual([
      CommitIssueFactory.usecasePairUnsupported(30, pair(1, 4)),
    ]);
  });

  it('accepts a pair backed by a data link in its direction or by a control link alone', () => {
    const issues = validate([
      usecase(
        30,
        [1, 2, 3, 4],
        [
          [1, 2],
          [4, 3],
          [3, 4],
        ],
        USECASE_TYPE.Linked,
      ),
    ]);

    expect(issues).toEqual([]);
  });

  it('reports a pair whose only data link runs the other way, even with a control link', () => {
    const graph = graphState({
      ...after,
      controlLinks: [controlLink(201, 1, 2)],
    });

    const issues = validateNewUsecases(
      [usecase(30, [1, 2], [[2, 1]])],
      new Set([30]),
      toEffectiveGraph(graph),
    );

    expect(issues).toEqual([
      CommitIssueFactory.usecasePairUnsupported(30, pair(2, 1)),
    ]);
  });

  it('checks only the use cases in scope', () => {
    const issues = validateNewUsecases(
      [usecase(30, [1, 9]), usecase(31, [1, 8])],
      new Set([31]),
      toEffectiveGraph(after),
    );

    expect(issues).toEqual([
      CommitIssueFactory.usecaseSubgraphMissing(31, [8]),
    ]);
  });
});

/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {describe, expect, it} from '@jest/globals';
import type {CommitProjection} from '../../../../../../src/application/ports/persistence/commit-projection-query.js';
import {toEffectiveGraph} from '../../../../../../src/application/edit-session/apply-changes/commit-validation/commit-state-effective-graph.js';
import {validateExistingUsecaseImpact} from '../../../../../../src/application/edit-session/apply-changes/commit-validation/existing-usecase-impact-validator.js';
import {CommitIssueFactory} from '../../../../../../src/application/edit-session/apply-changes/commit-validation/issues/commit-issue-factory.js';
import {USECASE_TYPE} from '../../../../../../src/domain/entities/usecase-data/usecase/usecase-type.js';
import {
  controlLink,
  dataLink,
  graphState,
  projection,
  usecase,
} from './commit-projection.fixture.js';

const committed = usecase(
  30,
  [1, 2, 3],
  [
    [1, 2],
    [2, 3],
  ],
);
const before = graphState({
  subgraphSystemIds: [1, 2, 3],
  dataLinks: [dataLink(100, 1, 2), dataLink(101, 1, 2)],
  controlLinks: [controlLink(200, 2, 3)],
  usecases: [committed],
});

function validate(commit: CommitProjection) {
  return validateExistingUsecaseImpact(commit, {
    before: toEffectiveGraph(commit.before),
    after: toEffectiveGraph(commit.after),
  });
}

const noDeletions = {
  subgraphSystemIds: [],
  dataLinkSystemIds: [],
  controlLinkSystemIds: [],
};

describe('validateExistingUsecaseImpact', () => {
  it('requires routing for a committed use case whose subgraph and its link are deleted', () => {
    const issues = validate(
      projection({
        before,
        after: graphState({
          subgraphSystemIds: [1, 2],
          dataLinks: before.dataLinks,
          usecases: [usecase(30, [1, 2], [[1, 2]])],
        }),
        stagedDeletions: {subgraphSystemIds: [3], controlLinkSystemIds: [200]},
      }),
    );

    expect(issues).toEqual([
      CommitIssueFactory.routingRequired(30, {
        ...noDeletions,
        subgraphSystemIds: [3],
        controlLinkSystemIds: [200],
      }),
    ]);
  });

  it('names the deleted links that were the only support of a pair', () => {
    const issues = validate(
      projection({
        before,
        after: graphState({...before, controlLinks: []}),
        stagedDeletions: {controlLinkSystemIds: [200]},
      }),
    );

    expect(issues).toEqual([
      CommitIssueFactory.routingRequired(30, {
        ...noDeletions,
        controlLinkSystemIds: [200],
      }),
    ]);
  });

  it('accepts deleting a data link when another link still supports the pair', () => {
    const issues = validate(
      projection({
        before,
        after: graphState({...before, dataLinks: [dataLink(101, 1, 2)]}),
        stagedDeletions: {dataLinkSystemIds: [100]},
      }),
    );

    expect(issues).toEqual([]);
  });

  it('requires routing when only a data link in the other direction is left', () => {
    const island = usecase(32, [1, 2], [[1, 2]]);
    const islandBefore = graphState({
      subgraphSystemIds: [1, 2],
      dataLinks: [dataLink(100, 1, 2), dataLink(102, 2, 1)],
      controlLinks: [controlLink(200, 1, 2)],
      usecases: [island],
    });

    const issues = validate(
      projection({
        before: islandBefore,
        after: graphState({...islandBefore, dataLinks: [dataLink(102, 2, 1)]}),
        stagedDeletions: {dataLinkSystemIds: [100]},
      }),
    );

    expect(issues).toEqual([
      CommitIssueFactory.routingRequired(32, {
        ...noDeletions,
        dataLinkSystemIds: [100],
      }),
    ]);
  });

  it('requires routing when a LINKED use case keeps only a control link for a pair', () => {
    const linked = usecase(31, [1, 2], [[1, 2]], USECASE_TYPE.Linked);
    const linkedBefore = graphState({
      subgraphSystemIds: [1, 2],
      dataLinks: [dataLink(100, 1, 2)],
      controlLinks: [controlLink(200, 1, 2)],
      usecases: [linked],
    });

    const issues = validate(
      projection({
        before: linkedBefore,
        after: graphState({...linkedBefore, dataLinks: []}),
        stagedDeletions: {dataLinkSystemIds: [100]},
      }),
    );

    expect(issues).toEqual([
      CommitIssueFactory.routingRequired(31, {
        ...noDeletions,
        dataLinkSystemIds: [100],
      }),
    ]);
  });

  it('ignores use cases that the same commit deletes or updates', () => {
    const after = graphState({...before, controlLinks: []});
    const deletions = {controlLinkSystemIds: [200]};

    expect(
      validate(
        projection({
          before,
          after,
          stagedDeletions: deletions,
          stagedUsecaseSystemIds: {deleted: [30]},
        }),
      ),
    ).toEqual([]);
    expect(
      validate(
        projection({
          before,
          after,
          stagedDeletions: deletions,
          stagedUsecaseSystemIds: {updated: [30]},
        }),
      ),
    ).toEqual([]);
  });
});

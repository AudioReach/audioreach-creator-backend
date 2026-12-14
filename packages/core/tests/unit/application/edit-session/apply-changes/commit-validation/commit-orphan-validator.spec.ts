/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {describe, expect, it} from '@jest/globals';
import type {CommitGraphSnapshot} from '../../../../../../src/application/ports/persistence/commit-projection-query.js';
import {validateCommitOrphans} from '../../../../../../src/application/edit-session/apply-changes/commit-validation/commit-orphan-validator.js';
import {CommitIssueFactory} from '../../../../../../src/application/edit-session/apply-changes/commit-validation/issues/commit-issue-factory.js';
import {IssueSeverity} from '../../../../../../src/shared/issues/severity.js';
import {
  controlLink,
  dataLink,
  graphState,
  usecase,
} from './commit-projection.fixture.js';

const before = graphState({
  subgraphSystemIds: [1, 2, 3],
  dataLinks: [dataLink(100, 1, 2)],
  controlLinks: [controlLink(200, 2, 3)],
  usecases: [
    usecase(
      30,
      [1, 2, 3],
      [
        [1, 2],
        [2, 3],
      ],
    ),
  ],
});

const validate = (after: CommitGraphSnapshot) =>
  validateCommitOrphans(before, after, after.usecases);

describe('validateCommitOrphans', () => {
  it('reports a new subgraph that no use case contains', () => {
    const issues = validate(
      graphState({...before, subgraphSystemIds: [1, 2, 3, 4]}),
    );

    expect(issues).toEqual([CommitIssueFactory.orphanSubgraph(4)]);
  });

  it('reports an existing subgraph that the commit leaves without a use case', () => {
    const issues = validate(
      graphState({
        ...before,
        controlLinks: [],
        usecases: [usecase(30, [1, 2], [[1, 2]])],
      }),
    );

    expect(issues).toEqual([CommitIssueFactory.orphanSubgraph(3)]);
  });

  it('reports new data and control links inside a use case that no pair uses', () => {
    const issues = validate(
      graphState({
        ...before,
        dataLinks: [...before.dataLinks, dataLink(101, 3, 1)],
        controlLinks: [...before.controlLinks, controlLink(201, 1, 3)],
      }),
    );

    expect(issues).toEqual([
      CommitIssueFactory.orphanDataLink(101),
      CommitIssueFactory.orphanControlLink(201),
    ]);
    expect(issues.every(issue => issue.severity === IssueSeverity.Error)).toBe(
      true,
    );
  });

  it('reports a subsystem that becomes an orphan', () => {
    const issues = validate(
      graphState({...before, orphanSubsystemSystemIds: [7]}),
    );

    expect(issues).toEqual([CommitIssueFactory.orphanSubsystem(7)]);
  });

  it('reports the subgraphs and links of new connected subgraphs in no use case', () => {
    const added = graphState({
      ...before,
      subgraphSystemIds: [1, 2, 3, 4, 5],
      dataLinks: [...before.dataLinks, dataLink(101, 4, 5)],
      controlLinks: [...before.controlLinks, controlLink(201, 4, 5)],
    });

    expect(validate(added)).toEqual([
      CommitIssueFactory.orphanSubgraph(4),
      CommitIssueFactory.orphanSubgraph(5),
      CommitIssueFactory.orphanDataLink(101),
      CommitIssueFactory.orphanControlLink(201),
    ]);
  });

  it('reports a Normal link between two use cases that no pair covers', () => {
    const split = graphState({
      subgraphSystemIds: [1, 2, 3, 4],
      dataLinks: [dataLink(100, 1, 2), dataLink(101, 2, 3)],
      usecases: [usecase(30, [1, 2], [[1, 2]]), usecase(31, [3, 4], [[3, 4]])],
    });

    expect(validateCommitOrphans(graphState(), split, split.usecases)).toEqual([
      CommitIssueFactory.orphanDataLink(101),
    ]);
  });

  it('accepts inter-usecase links whose subgraphs are in different use cases', () => {
    const split = graphState({
      subgraphSystemIds: [1, 2, 3, 4],
      interUsecaseDataLinks: [dataLink(101, 2, 3)],
      interUsecaseControlLinks: [controlLink(201, 3, 2)],
      usecases: [usecase(30, [1, 2]), usecase(31, [3, 4])],
    });

    expect(validateCommitOrphans(graphState(), split, split.usecases)).toEqual(
      [],
    );
  });

  it('reports inter-usecase links once a use case removal orphans an endpoint', () => {
    const split = graphState({
      subgraphSystemIds: [1, 2, 3, 4],
      interUsecaseDataLinks: [dataLink(101, 2, 3)],
      interUsecaseControlLinks: [controlLink(201, 3, 2)],
      usecases: [usecase(30, [1, 2]), usecase(31, [3, 4])],
    });
    const after = graphState({...split, usecases: [usecase(30, [1, 2])]});

    expect(validateCommitOrphans(split, after, after.usecases)).toEqual([
      CommitIssueFactory.orphanSubgraph(3),
      CommitIssueFactory.orphanSubgraph(4),
      CommitIssueFactory.orphanDataLink(101),
      CommitIssueFactory.orphanControlLink(201),
    ]);
  });

  it('does not report orphans that were already committed', () => {
    const withOrphans = graphState({
      ...before,
      subgraphSystemIds: [1, 2, 3, 4],
      dataLinks: [...before.dataLinks, dataLink(101, 3, 1)],
      orphanSubsystemSystemIds: [7],
    });

    expect(
      validateCommitOrphans(withOrphans, withOrphans, withOrphans.usecases),
    ).toEqual([]);
  });
});

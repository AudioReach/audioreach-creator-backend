/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {describe, expect, it} from '@jest/globals';
import type {ActiveManualUsecaseEdit} from '../../../../../../src/application/ports/persistence/repositories/usecase/usecase.repository.js';
import {validateManualDependencies} from '../../../../../../src/application/edit-session/apply-changes/commit-validation/commit-manual-dependency-validator.js';
import {CommitIssueFactory} from '../../../../../../src/application/edit-session/apply-changes/commit-validation/issues/commit-issue-factory.js';
import {CHANGE_OPERATION} from '../../../../../../src/application/shared/change-vocabulary.js';
import type {UseCase} from '../../../../../../src/domain/entities/usecase-data/usecase/usecase.js';
import {
  controlLink,
  dataLink,
  graphState,
  projection,
} from './commit-projection.fixture.js';

/** A STAGED manual edit of UC 30 built from SGs 1–2, link 100 and link 200. */
function manualEdit(
  changeId: number,
  effectiveSubgraphSystemIds: readonly number[] = [1, 2],
): ActiveManualUsecaseEdit {
  return {
    changeId,
    operation: CHANGE_OPERATION.Create,
    usecase: {
      systemId: 30,
      subgraphSystemIds: effectiveSubgraphSystemIds,
    } as unknown as UseCase,
    referencedComponents: {
      sgSystemIds: [1, 2],
      dataLinkSystemIds: [100],
      controlLinkSystemIds: [200],
    },
  };
}

const after = graphState({
  subgraphSystemIds: [1, 2],
  dataLinks: [dataLink(100, 1, 2)],
  controlLinks: [controlLink(200, 1, 2)],
});

const missing = {
  subgraphSystemIds: [] as number[],
  dataLinkSystemIds: [] as number[],
  controlLinkSystemIds: [] as number[],
};

describe('validateManualDependencies', () => {
  it('accepts an edit whose subgraphs and links are all still there', () => {
    expect(
      validateManualDependencies(
        projection({after, activeManualUsecaseEdits: [manualEdit(5)]}),
      ),
    ).toEqual([]);
  });

  it('reports a referenced subgraph that the commit removes from the use case', () => {
    const edit = manualEdit(5, [1]);

    const issues = validateManualDependencies(
      projection({after, activeManualUsecaseEdits: [edit]}),
    );

    expect(issues).toEqual([
      CommitIssueFactory.manualUsecaseDependenciesBroken(edit, {
        ...missing,
        subgraphSystemIds: [2],
      }),
    ]);
  });

  it('reports deleted links and offers to delete the stale edit', () => {
    const edit = manualEdit(5);

    const issues = validateManualDependencies(
      projection({
        after: graphState({...after, dataLinks: [], controlLinks: []}),
        activeManualUsecaseEdits: [edit],
      }),
    );

    expect(issues).toEqual([
      CommitIssueFactory.manualUsecaseDependenciesBroken(edit, {
        ...missing,
        dataLinkSystemIds: [100],
        controlLinkSystemIds: [200],
      }),
    ]);
    expect(issues[0].fixOptions).toEqual([
      expect.objectContaining({
        kind: 'DELETE_STALE_EDIT',
        commandPayload: {changeIds: [5]},
      }),
    ]);
  });
});

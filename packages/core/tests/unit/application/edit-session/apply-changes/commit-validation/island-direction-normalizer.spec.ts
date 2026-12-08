/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {describe, expect, it} from '@jest/globals';
import type {CommitUsecaseProjectionModel} from '../../../../../../src/application/ports/persistence/commit-projection-query.js';
import {toEffectiveGraph} from '../../../../../../src/application/edit-session/apply-changes/commit-validation/commit-state-effective-graph.js';
import {normalizeIslandDirections} from '../../../../../../src/application/edit-session/apply-changes/commit-validation/island-direction-normalizer.js';
import {USECASE_TYPE} from '../../../../../../src/domain/entities/usecase-data/usecase/usecase-type.js';
import {
  controlLink,
  dataLink,
  graphState,
  projection,
  usecase,
  type ProjectionOverrides,
} from './commit-projection.fixture.js';

function normalize(
  usecases: readonly CommitUsecaseProjectionModel[],
  links: {
    dataLinks?: ReturnType<typeof dataLink>[];
    controlLinks?: ReturnType<typeof controlLink>[];
  },
  staged: ProjectionOverrides['stagedUsecaseSystemIds'] = {
    created: usecases.map(item => item.systemId),
  },
) {
  const after = graphState({
    subgraphSystemIds: [1, 2, 3],
    usecases,
    ...links,
  });
  const commit = projection({after, stagedUsecaseSystemIds: staged});
  return normalizeIslandDirections(commit, toEffectiveGraph(after));
}

describe('normalizeIslandDirections', () => {
  it('flips an ISLAND pair whose data link runs the other way', () => {
    const result = normalize([usecase(30, [1, 2, 3], [[2, 1]])], {
      dataLinks: [dataLink(100, 1, 2)],
    });

    expect(result.corrections).toEqual([
      {
        usecaseSystemId: 30,
        pairCorrections: [
          {
            usecaseSystemId: 30,
            removePair: {sourceSubgraphSystemId: 2, destSubgraphSystemId: 1},
            addPair: {sourceSubgraphSystemId: 1, destSubgraphSystemId: 2},
          },
        ],
      },
    ]);
    expect(result.correctedUsecases[0].pairs).toEqual([
      {sourceSubgraphSystemId: 1, destSubgraphSystemId: 2},
    ]);
  });

  it('keeps pairs that follow their data link or have only a control link', () => {
    const result = normalize(
      [
        usecase(
          30,
          [1, 2, 3],
          [
            [1, 2],
            [3, 2],
          ],
        ),
      ],
      {
        dataLinks: [dataLink(100, 1, 2)],
        controlLinks: [controlLink(200, 2, 3)],
      },
    );

    expect(result.corrections).toEqual([]);
  });

  it('gives type LINKED when the flip makes data links cover every member', () => {
    const result = normalize([usecase(30, [1, 2], [[2, 1]])], {
      dataLinks: [dataLink(100, 1, 2)],
    });

    expect(result.corrections[0].newType).toBe(USECASE_TYPE.Linked);
    expect(result.correctedUsecases[0].type).toBe(USECASE_TYPE.Linked);
  });

  it('stays ISLAND when a member is still without a data link after the flip', () => {
    const result = normalize(
      [
        usecase(
          30,
          [1, 2, 3],
          [
            [2, 1],
            [2, 3],
          ],
        ),
      ],
      {
        dataLinks: [dataLink(100, 1, 2)],
        controlLinks: [controlLink(200, 2, 3)],
      },
    );

    expect(result.corrections).toHaveLength(1);
    expect(result.corrections[0]).not.toHaveProperty('newType');
    expect(result.correctedUsecases[0].type).toBe(USECASE_TYPE.Island);
  });

  it('does not flip when the use case already holds the reversed pair', () => {
    const result = normalize(
      [
        usecase(
          30,
          [1, 2, 3],
          [
            [2, 1],
            [1, 2],
          ],
        ),
      ],
      {dataLinks: [dataLink(100, 1, 2)]},
    );

    expect(result.corrections).toEqual([]);
  });

  it('leaves LINKED and unstaged use cases alone', () => {
    const linked = usecase(30, [1, 2], [[2, 1]], USECASE_TYPE.Linked);
    const committed = usecase(31, [1, 2], [[2, 1]]);

    const result = normalize(
      [linked, committed],
      {dataLinks: [dataLink(100, 1, 2)]},
      {created: [30]},
    );

    expect(result.corrections).toEqual([]);
    expect(result.correctedUsecases).toEqual([linked, committed]);
  });

  it('also corrects a staged update of a committed use case', () => {
    const result = normalize(
      [usecase(30, [1, 2, 3], [[2, 1]])],
      {dataLinks: [dataLink(100, 1, 2)]},
      {updated: [30]},
    );

    expect(result.corrections.map(item => item.usecaseSystemId)).toEqual([30]);
  });
});

/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {describe, expect, it} from '@jest/globals';
import {
  UsecaseDeletionPlanner,
  type PlannedLink,
  type PlannedUsecase,
  type UsecaseDeletionPlanInput,
} from '../../../../../../src/application/usecase-designer/usecase/delete/usecase-deletion-planner.js';

const usecase = (
  systemId: number,
  subgraphSystemIds: number[],
  pairs: Array<[number, number]> = [],
): PlannedUsecase => ({
  systemId,
  subgraphSystemIds,
  subgraphPairs: pairs.map(
    ([sourceSubgraphSystemId, destSubgraphSystemId]) => ({
      sourceSubgraphSystemId,
      destSubgraphSystemId,
    }),
  ),
});

const link = (
  systemId: number,
  sourceSubgraphSystemId: number,
  destSubgraphSystemId: number,
): PlannedLink => ({systemId, sourceSubgraphSystemId, destSubgraphSystemId});

/** Plans the deletion of `requested` out of `usecases`, which holds them all. */
function plan(
  requested: number[],
  usecases: PlannedUsecase[],
  extra: Partial<
    Omit<UsecaseDeletionPlanInput, 'requestedUsecases' | 'allUsecases'>
  > = {},
) {
  return UsecaseDeletionPlanner.plan({
    requestedUsecases: usecases.filter(item =>
      requested.includes(item.systemId),
    ),
    allUsecases: usecases,
    importedSubgraphSystemIds: new Set(),
    dataLinks: [],
    controlLinks: [],
    confirmedImportedSubgraphSystemIds: new Set(),
    ...extra,
  });
}

describe('UsecaseDeletionPlanner', () => {
  describe('subgraphs', () => {
    it('deletes the subgraphs that only the requested use cases contain and keeps those another use case contains', () => {
      const result = plan([10], [usecase(10, [3, 1, 2]), usecase(20, [3, 4])]);

      expect(result.usecaseSystemIds).toEqual([10]);
      expect(result.subgraphSystemIds).toEqual([1, 2]);
    });

    it('deletes a subgraph that several requested use cases share and no other use case contains', () => {
      const result = plan(
        [11, 10],
        [usecase(10, [1, 2]), usecase(11, [2, 3]), usecase(20, [4])],
      );

      expect(result.usecaseSystemIds).toEqual([10, 11]);
      expect(result.subgraphSystemIds).toEqual([1, 2, 3]);
    });
  });

  describe('data links between surviving subgraphs (FR-DU-03)', () => {
    it('deletes a data link that only a requested pair covers in its direction', () => {
      const result = plan(
        [10],
        [usecase(10, [1, 2], [[1, 2]]), usecase(20, [1]), usecase(21, [2])],
        {dataLinks: [link(100, 1, 2)]},
      );

      expect(result.subgraphSystemIds).toEqual([]);
      expect(result.dataLinkSystemIds).toEqual([100]);
    });

    it('keeps a data link that another use case covers in its direction', () => {
      const result = plan(
        [10],
        [usecase(10, [1, 2], [[1, 2]]), usecase(20, [1, 2], [[1, 2]])],
        {dataLinks: [link(100, 1, 2)]},
      );

      expect(result.dataLinkSystemIds).toEqual([]);
    });

    it('deletes a data link that another use case covers only in the reverse direction', () => {
      const result = plan(
        [10],
        [usecase(10, [1, 2], [[1, 2]]), usecase(20, [1, 2], [[2, 1]])],
        {dataLinks: [link(100, 1, 2)]},
      );

      expect(result.dataLinkSystemIds).toEqual([100]);
    });
  });

  describe('control links between surviving subgraphs (FR-DU-03)', () => {
    it('keeps a control link that another use case covers in either direction', () => {
      const result = plan(
        [10],
        [usecase(10, [1, 2], [[1, 2]]), usecase(20, [1, 2], [[2, 1]])],
        {controlLinks: [link(200, 1, 2)]},
      );

      expect(result.controlLinkSystemIds).toEqual([]);
    });

    it('deletes a control link that only requested pairs cover, in either direction', () => {
      const result = plan(
        [10],
        [usecase(10, [1, 2], [[2, 1]]), usecase(20, [1]), usecase(21, [2])],
        {controlLinks: [link(201, 1, 2)]},
      );

      expect(result.controlLinkSystemIds).toEqual([201]);
    });
  });

  describe('links the plan leaves alone', () => {
    it('leaves links that no requested pair covers', () => {
      const result = plan(
        [10],
        [usecase(10, [1, 2], [[1, 2]]), usecase(20, [1, 2, 3], [[2, 3]])],
        {
          dataLinks: [link(100, 2, 3), link(101, 1, 3)],
          controlLinks: [link(200, 3, 2)],
        },
      );

      expect(result.dataLinkSystemIds).toEqual([]);
      expect(result.controlLinkSystemIds).toEqual([]);
    });

    it('leaves a link with an end in a deleted subgraph to that subgraph module deletes', () => {
      const result = plan(
        [10],
        [usecase(10, [1, 2], [[1, 2]]), usecase(20, [2])],
        {dataLinks: [link(100, 1, 2)], controlLinks: [link(200, 2, 1)]},
      );

      expect(result.subgraphSystemIds).toEqual([1]);
      expect(result.dataLinkSystemIds).toEqual([]);
      expect(result.controlLinkSystemIds).toEqual([]);
    });
  });

  describe('imported subgraphs (FR-DU-05)', () => {
    it('lists each imported subgraph the request removes, with the requested use cases that contain it', () => {
      const result = plan(
        [10, 11],
        [usecase(10, [1, 2]), usecase(11, [2, 5]), usecase(20, [5])],
        {importedSubgraphSystemIds: new Set([1, 2, 5])},
      );

      expect(result.importedSubgraphs).toEqual([
        {systemId: 1, usecaseSystemIds: [10], confirmed: false},
        {systemId: 2, usecaseSystemIds: [10, 11], confirmed: false},
      ]);
    });

    it('marks the confirmed imported subgraphs and ignores confirmed IDs the request does not remove', () => {
      const result = plan([10], [usecase(10, [1, 2, 3]), usecase(20, [3])], {
        importedSubgraphSystemIds: new Set([1, 2, 3]),
        confirmedImportedSubgraphSystemIds: new Set([2, 3, 99]),
      });

      expect(result.importedSubgraphs).toEqual([
        {systemId: 1, usecaseSystemIds: [10], confirmed: false},
        {systemId: 2, usecaseSystemIds: [10], confirmed: true},
      ]);
    });
  });
});

/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {describe, expect, it} from '@jest/globals';
import {
  buildUsecaseCoverage,
  isIntraUsecaseLink,
  isOrphanControlLink,
  isOrphanDataLink,
  isOrphanSubgraph,
} from '../../../../../../src/application/usecase-designer/use-case-creator/shared/orphan-predicates.js';

// UC A: 1 → 2, plus member 3 with no pair. UC B: 4 → 5.
const usecases = [
  {
    subgraphSystemIds: [1, 2, 3],
    subgraphPairs: [{sourceSubgraphSystemId: 1, destSubgraphSystemId: 2}],
  },
  {
    subgraphSystemIds: [4, 5],
    subgraphPairs: [{sourceSubgraphSystemId: 4, destSubgraphSystemId: 5}],
  },
];
const coverage = buildUsecaseCoverage(usecases);
const link = (source: number, dest: number) => ({
  sourceSubgraphSystemId: source,
  destSubgraphSystemId: dest,
});

describe('orphan predicates', () => {
  it('treats a member without pairs as covered and a non-member as orphan', () => {
    expect(isOrphanSubgraph(3, coverage)).toBe(false);
    expect(isOrphanSubgraph(6, coverage)).toBe(true);
  });

  it('needs the directed pair for a data link', () => {
    expect(isOrphanDataLink(link(1, 2), coverage)).toBe(false);
    expect(isOrphanDataLink(link(2, 1), coverage)).toBe(true);
    expect(isOrphanDataLink(link(1, 3), coverage)).toBe(true);
  });

  it('accepts the pair in either direction for a control link', () => {
    expect(isOrphanControlLink(link(2, 1), coverage)).toBe(false);
    expect(isOrphanControlLink(link(2, 3), coverage)).toBe(true);
  });

  it('tells intra-use-case links from links between use cases', () => {
    expect(isIntraUsecaseLink(link(2, 3), usecases)).toBe(true);
    expect(isIntraUsecaseLink(link(2, 4), usecases)).toBe(false);
    expect(isIntraUsecaseLink(link(6, 1), usecases)).toBe(false);
  });
});

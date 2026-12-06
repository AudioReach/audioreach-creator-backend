/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {describe, expect, it} from '@jest/globals';
import {computeOrphanSubsystemSystemIds} from '../../../../../../src/application/usecase-designer/use-case-creator/shared/compute-orphan-subsystems.js';

describe('computeOrphanSubsystemSystemIds', () => {
  it('counts a module deep in the tree for every ancestor subsystem', () => {
    // 1 → 2 → 3, the module sits in 3; 4 is a sibling of 2 with nothing in it.
    const subsystems = [
      {systemId: 4, parentSystemId: 1},
      {systemId: 1, parentSystemId: null},
      {systemId: 2, parentSystemId: 1},
      {systemId: 3, parentSystemId: 2},
    ];

    expect(computeOrphanSubsystemSystemIds(subsystems, [3])).toEqual([4]);
  });

  it('returns every subsystem, sorted, when no module has a subsystem parent', () => {
    const subsystems = [
      {systemId: 9, parentSystemId: null},
      {systemId: 5, parentSystemId: 9},
    ];

    expect(
      computeOrphanSubsystemSystemIds(subsystems, [null, undefined, 77]),
    ).toEqual([5, 9]);
  });

  it('stops at a parent cycle', () => {
    const subsystems = [
      {systemId: 1, parentSystemId: 2},
      {systemId: 2, parentSystemId: 1},
      {systemId: 3, parentSystemId: null},
    ];

    expect(computeOrphanSubsystemSystemIds(subsystems, [1])).toEqual([3]);
  });
});

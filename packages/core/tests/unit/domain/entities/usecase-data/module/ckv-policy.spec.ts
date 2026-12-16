/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {describe, it, expect} from '@jest/globals';
import {
  deriveCkvPolicy,
  findCkvPolicyMismatches,
} from '../../../../../../src/domain/entities/usecase-data/module/ckv-policy.js';

describe('deriveCkvPolicy (REQ-POL-UP-01, REQ-POL-UP-03)', () => {
  it('returns an empty policy for a module with no CKVs', () => {
    expect(deriveCkvPolicy([])).toEqual({policy: [], mismatches: []});
  });

  it('is the sorted union with no mismatches when CKVs agree', () => {
    expect(
      deriveCkvPolicy([
        {systemId: 1, parameterSystemIds: [3, 1]},
        {systemId: 2, parameterSystemIds: [1, 3]},
      ]),
    ).toEqual({policy: [1, 3], mismatches: []});
  });

  it('reports each CKV that lacks part of the union', () => {
    expect(
      deriveCkvPolicy([
        {systemId: 1, parameterSystemIds: [1, 2]},
        {systemId: 2, parameterSystemIds: [3]},
        {systemId: 3, parameterSystemIds: [1, 2, 3]},
      ]),
    ).toEqual({
      policy: [1, 2, 3],
      mismatches: [
        {ckvSystemId: 1, missing: [3], extra: []},
        {ckvSystemId: 2, missing: [1, 2], extra: []},
      ],
    });
  });
});

describe('findCkvPolicyMismatches (REQ-POL-VAL-02)', () => {
  it('reports missing and extra parameters, each ascending', () => {
    expect(
      findCkvPolicyMismatches(
        [{systemId: 1, parameterSystemIds: [9, 2, 7]}],
        [4, 2, 1],
      ),
    ).toEqual([{ckvSystemId: 1, missing: [1, 4], extra: [7, 9]}]);
  });

  it('ignores duplicate parameter ids on a CKV', () => {
    expect(
      findCkvPolicyMismatches([{systemId: 1, parameterSystemIds: [1, 1]}], [1]),
    ).toEqual([]);
  });
});

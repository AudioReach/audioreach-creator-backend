/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {describe, it, expect} from '@jest/globals';
import {groupRawFailures} from '../../../../src/persistence-typeorm-sqllite/repositories/bulk-import/common/group-raw-failures.js';
import {INSERT_FAILURE_PART, INSERT_FAILURE_REASON} from '@arc/core';

describe('groupRawFailures', () => {
  it('returns ok when there are no failures', () => {
    expect(groupRawFailures([], new Set())).toEqual({ok: true});
  });

  it('sets parentSaved from the refused parent IDs, one error per aggregate', () => {
    const result = groupRawFailures(
      [
        {systemId: 1, failedRowJson: '{}', dbError: 'UNIQUE constraint failed'},
        {
          systemId: 1,
          part: INSERT_FAILURE_PART.DATA_PORT,
          failedRowJson: '{}',
          dbError: 'FOREIGN KEY constraint failed',
        },
        {
          systemId: 2,
          part: INSERT_FAILURE_PART.CKV,
          failedRowJson: '{}',
          dbError: 'NOT NULL constraint failed',
        },
      ],
      new Set([1]),
    );

    expect(result).toEqual({
      ok: false,
      errors: [
        {
          systemId: 1,
          parentSaved: false,
          failures: [
            {
              reason: INSERT_FAILURE_REASON.DUPLICATE,
              dbText: 'UNIQUE constraint failed',
            },
            {
              part: INSERT_FAILURE_PART.DATA_PORT,
              reason: INSERT_FAILURE_REASON.MISSING_REFERENCE,
              dbText: 'FOREIGN KEY constraint failed',
            },
          ],
        },
        {
          systemId: 2,
          parentSaved: true,
          failures: [
            {
              part: INSERT_FAILURE_PART.CKV,
              reason: INSERT_FAILURE_REASON.INVALID_VALUE,
              dbText: 'NOT NULL constraint failed',
            },
          ],
        },
      ],
    });
  });
});

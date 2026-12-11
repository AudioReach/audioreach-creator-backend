/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {describe, it, expect} from '@jest/globals';
import {classifyDbError} from '../../../../src/persistence-typeorm-sqllite/repositories/bulk-import/common/classify-db-error.js';
import {INSERT_FAILURE_REASON} from '@arc/core';

describe('classifyDbError', () => {
  it('returns DUPLICATE for UNIQUE constraint errors', () => {
    expect(
      classifyDbError('UNIQUE constraint failed: spf_modules.instance_id'),
    ).toBe(INSERT_FAILURE_REASON.DUPLICATE);
  });

  it('returns MISSING_REFERENCE for FOREIGN KEY constraint errors', () => {
    expect(classifyDbError('FOREIGN KEY constraint failed')).toBe(
      INSERT_FAILURE_REASON.MISSING_REFERENCE,
    );
  });

  it('returns INVALID_VALUE for NOT NULL constraint errors', () => {
    expect(classifyDbError('NOT NULL constraint failed: modules.name')).toBe(
      INSERT_FAILURE_REASON.INVALID_VALUE,
    );
  });

  it('returns INVALID_VALUE for CHECK constraint errors', () => {
    expect(classifyDbError('CHECK constraint failed: modules_check')).toBe(
      INSERT_FAILURE_REASON.INVALID_VALUE,
    );
  });

  it('skips the result code the sqlite3 driver puts in front of the text', () => {
    expect(
      classifyDbError('SQLITE_CONSTRAINT: UNIQUE constraint failed: t.v'),
    ).toBe(INSERT_FAILURE_REASON.DUPLICATE);
    expect(
      classifyDbError('SQLITE_CONSTRAINT: FOREIGN KEY constraint failed'),
    ).toBe(INSERT_FAILURE_REASON.MISSING_REFERENCE);
  });

  it('returns UNKNOWN for any other error text', () => {
    expect(classifyDbError('disk I/O error')).toBe(
      INSERT_FAILURE_REASON.UNKNOWN,
    );
    expect(classifyDbError('')).toBe(INSERT_FAILURE_REASON.UNKNOWN);
  });
});

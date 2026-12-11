/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {INSERT_FAILURE_REASON, type InsertFailureReason} from '@arc/core';

/** The result code the `sqlite3` driver puts in front of its error text, e.g. `SQLITE_CONSTRAINT: `. */
const SQLITE_RESULT_CODE_PREFIX = /^SQLITE_[A-Z_]+: /;

/**
 * Classifies a SQLite constraint error text into an `InsertFailureReason`
 * (§5.9.6). The DB driver gives `SQLITE_CONSTRAINT` for every constraint
 * violation; the kind is only in the error text.
 *
 * | DB error text starts with | Reason |
 * |---|---|
 * | `UNIQUE constraint failed` | `DUPLICATE` |
 * | `FOREIGN KEY constraint failed` | `MISSING_REFERENCE` |
 * | `NOT NULL constraint failed`, `CHECK constraint failed` | `INVALID_VALUE` |
 * | anything else | `UNKNOWN` |
 *
 * The `sqlite3` driver puts its result code in front of the text, e.g.
 * `SQLITE_CONSTRAINT: UNIQUE constraint failed: t.v`; that prefix is skipped.
 */
export function classifyDbError(dbText: string): InsertFailureReason {
  const text = dbText.replace(SQLITE_RESULT_CODE_PREFIX, '');
  if (text.startsWith('UNIQUE constraint failed')) {
    return INSERT_FAILURE_REASON.DUPLICATE;
  }
  if (text.startsWith('FOREIGN KEY constraint failed')) {
    return INSERT_FAILURE_REASON.MISSING_REFERENCE;
  }
  if (
    text.startsWith('NOT NULL constraint failed') ||
    text.startsWith('CHECK constraint failed')
  ) {
    return INSERT_FAILURE_REASON.INVALID_VALUE;
  }
  return INSERT_FAILURE_REASON.UNKNOWN;
}

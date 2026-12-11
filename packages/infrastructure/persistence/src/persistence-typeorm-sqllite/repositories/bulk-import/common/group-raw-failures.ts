/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {RawFailure} from './batch-inserter.js';
import {classifyDbError} from './classify-db-error.js';
import {okBulkInsert, errBulkInsert} from '@arc/core';
import type {BulkInsertResult, InsertRowFailure} from '@arc/core';

/**
 * Groups the raw failures of every insert step by aggregate, keeping each
 * refused row as an `InsertRowFailure` in insert order (§5.9.6).
 */
export function groupRawFailures(rawFailures: RawFailure[]): BulkInsertResult {
  if (rawFailures.length === 0) return okBulkInsert();

  const byAggregate = new Map<number, InsertRowFailure[]>();
  for (const f of rawFailures) {
    const failures = byAggregate.get(f.systemId) ?? [];
    failures.push({
      ...(f.part !== undefined && {part: f.part}),
      reason: classifyDbError(f.dbError),
      dbText: f.dbError,
    });
    byAggregate.set(f.systemId, failures);
  }

  const errors = [...byAggregate.entries()].map(([systemId, failures]) => ({
    systemId,
    failures,
  }));

  return errBulkInsert(errors);
}

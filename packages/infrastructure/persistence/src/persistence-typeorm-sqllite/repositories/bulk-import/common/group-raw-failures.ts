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
 * refused row as an `InsertRowFailure` in the order of `rawFailures`.
 *
 * @param rawFailures       Every failure of the inserter. Own-row failures
 *                          must come before child-row failures, so that the
 *                          first failure of a refused aggregate is its own row.
 * @param refusedParentIds  The systemIds of the aggregates whose own rows were
 *                          refused, from the inserter's own-row steps. Every
 *                          other aggregate gets `parentSaved: true`.
 */
export function groupRawFailures(
  rawFailures: readonly RawFailure[],
  refusedParentIds: ReadonlySet<number>,
): BulkInsertResult {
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
    parentSaved: !refusedParentIds.has(systemId),
    failures,
  }));

  return errBulkInsert(errors);
}

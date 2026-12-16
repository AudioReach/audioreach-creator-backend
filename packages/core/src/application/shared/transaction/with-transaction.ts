/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {UnitOfWork} from '../../ports/persistence/unit-of-work.js';

/**
 * Runs `work` in the UoW's transaction.
 *
 * No transaction open: starts one, commits on success, rolls back on failure.
 * A transaction already open: joins it. Flushes cached actions (what the
 * skipped commit would have done) but never commits or rolls back; a failure
 * propagates to the caller that owns the transaction.
 */
export async function withTransaction<T>(
  uow: UnitOfWork,
  work: () => Promise<T>,
): Promise<T> {
  if (uow.isInTransaction()) {
    const result = await work();
    await uow.applyCachedActions();
    return result;
  }

  await uow.startTransaction();
  try {
    const result = await work();
    await uow.commit();
    return result;
  } catch (error) {
    if (uow.isInTransaction()) await uow.rollback();
    throw error;
  }
}

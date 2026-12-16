/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {describe, expect, it} from '@jest/globals';
import {withTransaction} from '../../../../../src/application/shared/transaction/with-transaction.js';
import type {UnitOfWork} from '../../../../../src/application/ports/persistence/unit-of-work.js';
import {createMockTransaction} from '../../../../helpers/index.js';

function makeUow() {
  const tx = createMockTransaction();
  return {tx, uow: tx as unknown as UnitOfWork};
}

describe('withTransaction', () => {
  describe('no transaction open', () => {
    it('starts a transaction, runs the work, commits, and returns its result', async () => {
      const {tx, uow} = makeUow();

      const result = await withTransaction(uow, async () => 'done');

      expect(result).toBe('done');
      expect(tx.startTransaction).toHaveBeenCalledTimes(1);
      expect(tx.commit).toHaveBeenCalledTimes(1);
      expect(tx.rollback).not.toHaveBeenCalled();
      expect(tx.isInTransaction()).toBe(false);
    });

    it('rolls back and rethrows when the work fails', async () => {
      const {tx, uow} = makeUow();

      await expect(
        withTransaction(uow, async () => {
          throw new Error('boom');
        }),
      ).rejects.toThrow('boom');

      expect(tx.commit).not.toHaveBeenCalled();
      expect(tx.rollback).toHaveBeenCalledTimes(1);
      expect(tx.isInTransaction()).toBe(false);
    });
  });

  describe('a transaction already open', () => {
    it('joins it: no second start, no commit, and cached actions are flushed', async () => {
      const {tx, uow} = makeUow();
      await uow.startTransaction();
      tx.startTransaction.mockClear();

      const result = await withTransaction(uow, async () => 42);

      expect(result).toBe(42);
      expect(tx.startTransaction).not.toHaveBeenCalled();
      expect(tx.commit).not.toHaveBeenCalled();
      expect(tx.applyCachedActions).toHaveBeenCalledTimes(1);
      expect(tx.isInTransaction()).toBe(true);
    });

    it('does not roll back on failure; the error reaches the owner', async () => {
      const {tx, uow} = makeUow();
      await uow.startTransaction();

      await expect(
        withTransaction(uow, async () => {
          throw new Error('inner');
        }),
      ).rejects.toThrow('inner');

      expect(tx.rollback).not.toHaveBeenCalled();
      expect(tx.isInTransaction()).toBe(true);
    });
  });

  it('nested calls share one transaction; only the outer call commits', async () => {
    const {tx, uow} = makeUow();

    await withTransaction(uow, async () => {
      await withTransaction(uow, async () => undefined);
      await withTransaction(uow, async () => undefined);
      expect(tx.commit).not.toHaveBeenCalled();
    });

    expect(tx.startTransaction).toHaveBeenCalledTimes(1);
    expect(tx.commit).toHaveBeenCalledTimes(1);
  });

  it('a failure in a nested call rolls back the outer transaction once', async () => {
    const {tx, uow} = makeUow();

    await expect(
      withTransaction(uow, async () => {
        await withTransaction(uow, async () => undefined);
        await withTransaction(uow, async () => {
          throw new Error('nested');
        });
      }),
    ).rejects.toThrow('nested');

    expect(tx.commit).not.toHaveBeenCalled();
    expect(tx.rollback).toHaveBeenCalledTimes(1);
  });
});

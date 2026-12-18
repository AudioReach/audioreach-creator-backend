/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {jest} from '@jest/globals';

/**
 * UnitOfWork transaction methods that track whether a transaction is open,
 * so `withTransaction` starts and commits as it would on a real UoW.
 * Spread into a UoW mock.
 */
export function createMockTransaction() {
  let open = false;
  return {
    startTransaction: jest.fn(async () => {
      open = true;
    }),
    commit: jest.fn(async () => {
      open = false;
    }),
    rollback: jest.fn(async () => {
      open = false;
    }),
    isInTransaction: jest.fn(() => open),
    applyCachedActions: jest.fn(async () => {}),
  };
}

/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {type CanActivate, Injectable, NotFoundException} from '@nestjs/common';

/** Environment variable that enables test-only routes (set by the E2E runner). */
export const TEST_API_ENV = 'ARC_ENABLE_TEST_API';

/**
 * Answers 404 unless the backend was started with ARC_ENABLE_TEST_API=1.
 * Checked on every request, so a normal backend never exposes the route.
 */
@Injectable()
export class TestOnlyRouteGuard implements CanActivate {
  canActivate(): boolean {
    if (process.env[TEST_API_ENV] !== '1') {
      throw new NotFoundException();
    }
    return true;
  }
}

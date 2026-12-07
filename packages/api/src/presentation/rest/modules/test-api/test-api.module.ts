/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {Module} from '@nestjs/common';
import {TestApiController} from './test-api.controller.js';
import {TestOnlyRouteGuard} from './test-only-route.guard.js';
import {ArcCqrsModule} from '../../../../infrastructure-wrapper/arc-cqrs.module.js';

@Module({
  imports: [ArcCqrsModule],
  controllers: [TestApiController],
  providers: [TestOnlyRouteGuard],
})
export class TestApiModule {}

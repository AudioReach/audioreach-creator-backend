/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {createZodDto} from 'nestjs-zod';
import {
  DeleteUsecasesConfirmationDetailsSchema,
  DeleteUsecasesRequestSchema,
  DeleteUsecasesResultSchema,
} from '@arc/core';

/**
 * Body of POST /usecases/delete, for Swagger only. The controller parses the
 * body with `DeleteUsecasesRequestSchema`, because the global class-validator
 * `ValidationPipe` (`whitelist`, `forbidNonWhitelisted`) would reject this
 * class: it has no class-validator metadata.
 */
export class DeleteUsecasesRequestDto extends createZodDto(
  DeleteUsecasesRequestSchema,
) {}

/** The `data` of a 200 from POST /usecases/delete. */
export class DeleteUsecasesResponseDto extends createZodDto(
  DeleteUsecasesResultSchema,
) {}

/**
 * The `details` of the 422 from POST /usecases/delete: the confirmations to
 * merge into the request, and what the request deletes once they are sent.
 */
export class DeleteUsecasesConfirmationDetailsDto extends createZodDto(
  DeleteUsecasesConfirmationDetailsSchema,
) {}

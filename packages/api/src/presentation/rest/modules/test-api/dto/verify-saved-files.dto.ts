/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {createZodDto} from 'nestjs-zod';
import {z} from 'zod';
import {
  ExpectedDifferencesSchema,
  SavedFilesVerificationSchema,
} from '@arc/core';

export class VerifySavedFilesResponseDto extends createZodDto(
  SavedFilesVerificationSchema,
) {}

/**
 * The `expectedDifferences` multipart field: a JSON string holding
 * `{acdb?: FileDifference[], awsp?: FileDifference[]}`. Defaults to `{}`,
 * which means the saved files must not differ from the originals.
 */
export const ExpectedDifferencesFieldSchema = z
  .string()
  .default('{}')
  .transform((text, ctx): unknown => {
    try {
      return JSON.parse(text);
    } catch {
      ctx.addIssue({code: 'custom', message: 'must be a JSON string'});
      return z.NEVER;
    }
  })
  .pipe(ExpectedDifferencesSchema);

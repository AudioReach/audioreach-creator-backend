/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {ApiProperty, ApiPropertyOptional} from '@nestjs/swagger';
import {IsObject, IsOptional, IsString} from 'class-validator';

/** Empty response body for `POST /:projectId/upload-issues/fix` (FR-REST-006). */
export class FixUploadIssueResponseDto {}

/** Request body for `POST /:projectId/upload-issues/fix` (FR-REST-006). */
export class FixUploadIssueRequestDto {
  /** Key of the stored upload issue to fix (§5.9.3). */
  @ApiProperty({description: 'Key of the stored upload issue to fix'})
  @IsString()
  uploadIssueKey!: string;

  /** ID of the fix option to apply; matched against the stored issue. */
  @ApiProperty({description: 'ID of the fix option to apply'})
  @IsString()
  fixOptionId!: string;

  /**
   * Client-supplied inputs the fix option requires. Omit or send `{}` when
   * no inputs are needed.
   */
  @ApiPropertyOptional({
    description: 'Client-supplied inputs required by the chosen fix option',
    type: 'object',
    additionalProperties: {type: 'string'},
  })
  @IsObject()
  @IsOptional()
  clientInputs?: Record<string, string>;
}

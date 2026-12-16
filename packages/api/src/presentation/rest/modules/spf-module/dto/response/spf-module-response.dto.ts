/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {ApiProperty} from '@nestjs/swagger';
import {createZodDto} from 'nestjs-zod';
import {DeleteSpfModuleResultSchema} from '@arc/core';
import {CkvResponseDto} from '../shared/ckv-response.dto.js';
import {ParamInfoDto} from '../shared/param-info.dto.js';

/**
 * Response DTO for CKV parameter operations.
 * Returns the list of parameters that support CALIBRATION for the module.
 */
export class CkvParametersResponseDto {
  @ApiProperty({
    description: 'Array of parameters that support CALIBRATION for this module',
    type: [ParamInfoDto],
  })
  parameters!: ParamInfoDto[];
}

/**
 * Single entry mapping one TKV to its supported parameters.
 */
export class TkvParameterItem {
  @ApiProperty({
    description: 'TKV system ID',
    type: String,
  })
  tkvSystemId!: string;

  @ApiProperty({
    description: 'Parameters supported by this TKV',
    type: [ParamInfoDto],
  })
  parameters!: ParamInfoDto[];
}

/**
 * Response DTO for TKV parameter GET operations.
 * Returns a list of TKV system IDs paired with their supported parameters.
 */
export class TkvParametersResponseDto {
  @ApiProperty({
    description: 'List of TKV system IDs with their supported parameter lists',
    type: [TkvParameterItem],
  })
  tkvParameters!: TkvParameterItem[];
}

/**
 * Response DTO for POST /ckv-parameters.
 * Returns the CKV system IDs that had parameters added.
 * Use GET /spf-modules?include=ckvs to retrieve the updated supportedParameters per CKV.
 */
export class AddCkvParametersResponseDto {
  @ApiProperty({
    description: 'CKV system IDs that had parameters added',
    type: [String],
  })
  affectedCkvSystemIds!: string[];
}

/**
 * Response DTO for CKV parameter removal operations.
 * Returns information about which parameters were removed and which CKVs were affected.
 */
export class CkvParameterRemovalResponseDto {
  @ApiProperty({
    description: 'Array of parameter system IDs that were removed',
    type: [String],
  })
  removedParameterSystemIds!: string[];

  @ApiProperty({
    description:
      'Array of CKV system IDs that were deleted because their last parameter was removed. ' +
      'Empty array if no CKVs were deleted.',
    type: [String],
  })
  removedCkvSystemIds!: string[];

  @ApiProperty({
    description:
      'Array of CKV system IDs that still exist but had the parameter stripped from them.',
    type: [String],
  })
  affectedCkvSystemIds!: string[];
}

/**
 * Single TKV parameter removal result item.
 */
export class TkvParameterRemovalItem {
  @ApiProperty({
    description: 'TKV system ID that was updated',
    type: String,
  })
  tkvSystemId!: string;

  @ApiProperty({
    description:
      'Array of parameter system IDs that were removed from this TKV',
    type: [String],
  })
  removedParameterSystemIds!: string[];
}

/**
 * Response DTO for TKV parameter removal operations.
 * Returns information about which parameters were removed from which TKVs.
 */
export class TkvParameterRemovalResponseDto {
  @ApiProperty({
    description: 'Array of TKV parameter removal results',
    type: [TkvParameterRemovalItem],
  })
  updates!: TkvParameterRemovalItem[];

  @ApiProperty({
    description: 'TKV system IDs deleted because no parameter was left on them',
    type: [String],
  })
  removedTkvSystemIds!: string[];
}

/**
 * Response DTO for adding CKVs to an SPF module.
 * Returns the created calibration bins and any CKVs removed as a domain side effect
 * (e.g. the zero placeholder CKV is removed when the first real CKV is added).
 */
export class AddCkvsResponseDto {
  @ApiProperty({
    description: 'Array of CKVs that were created',
    type: [CkvResponseDto],
  })
  addedCkvs!: CkvResponseDto[];

  @ApiProperty({
    description:
      'System ID of the zero placeholder CKV that was implicitly removed when the first real CKV was added. ' +
      'Absent if no zero CKV was removed.',
    type: String,
    required: false,
  })
  removedZeroCkvSystemId?: string;
}

/**
 * Response DTO for removing CKVs from an SPF module.
 * Returns the removed CKV system IDs and any CKVs added as a domain side effect
 * (e.g. the zero placeholder CKV is created when the last non-zero CKV is removed).
 */
export class RemoveCkvsResponseDto {
  @ApiProperty({
    description: 'System IDs of the removed CKVs',
    type: [String],
  })
  removedCkvSystemIds!: string[];

  @ApiProperty({
    description:
      'CKVs implicitly added as a side effect. The zero placeholder CKV is created ' +
      'when the last non-zero CKV is removed. Empty if no CKVs were auto-created.',
    type: [CkvResponseDto],
  })
  addedCkvs!: CkvResponseDto[];
}

/**
 * Response DTO for DELETE /spf-modules/:id.
 *
 * deleted.spfModules: always exactly one entry — the deleted module.
 * deleted.subgraphs:  one entry if this was the last module in its subgraph; absent otherwise.
 * deleted.containers: the module container when it is cascade-deleted; absent otherwise.
 * updated.containers: the surviving module container with its recalculated stack size; empty otherwise.
 * deleted.dataLinks:  IDs of all DataLinks cascade-deleted from the module's data ports.
 * deleted.controlLinks: IDs of all ControlLinks cascade-deleted from the module's control ports.
 */
export class RemoveSpfModuleResponseDto extends createZodDto(
  DeleteSpfModuleResultSchema,
) {}

/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {ApiProperty, ApiPropertyOptional} from '@nestjs/swagger';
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
 * Response DTO for PUT /ckv-parameters. The ID arrays are empty when the
 * request makes no corresponding changes. `addedZeroCkvSystemId` is returned
 * only when a nonempty parameter list causes a ZeroCKV to be created.
 */
export class PutCkvParametersResponseDto {
  @ApiProperty({
    description:
      'Parameter IDs in the submitted list that were not in the previous ' +
      'module CKV policy. Empty when no policy parameters were added.',
    type: [String],
  })
  addedParameterSystemIds!: string[];

  @ApiProperty({
    description:
      'Parameter IDs from the previous policy omitted from the submitted ' +
      'list. Their payloads are removed from CKVs. Empty when none were ' +
      'omitted.',
    type: [String],
  })
  removedParameterSystemIds!: string[];

  @ApiProperty({
    description:
      'CKV IDs deleted when the submitted parameter list is empty. Empty ' +
      'when the list is nonempty or no CKVs needed deletion.',
    type: [String],
  })
  removedCkvSystemIds!: string[];

  @ApiProperty({
    description:
      'CKV IDs whose parameter payloads changed, plus all remaining CKVs ' +
      'when the module policy changed. Empty when no CKV was affected.',
    type: [String],
  })
  affectedCkvSystemIds!: string[];

  @ApiPropertyOptional({
    description:
      'Present only when a nonempty valid parameter list is applied to a ' +
      'module with no CKVs and causes a ZeroCKV to be created.',
    type: String,
  })
  addedZeroCkvSystemId?: string;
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
 * Returns the removed CKV system IDs.
 */
export class RemoveCkvsResponseDto {
  @ApiProperty({
    description: 'System IDs of the removed CKVs',
    type: [String],
  })
  removedCkvSystemIds!: string[];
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

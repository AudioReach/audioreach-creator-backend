/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {ApiProperty, ApiPropertyOptional} from '@nestjs/swagger';
import {createZodDto} from 'nestjs-zod';
import {DeleteSpfModuleResultSchema, TagInfoDtoSchema} from '@arc/core';
import {CkvResponseDto} from '../shared/ckv-response.dto.js';
import {ParamInfoDto} from '../shared/param-info.dto.js';

export class AddTagResponseDto extends createZodDto(
  TagInfoDtoSchema.omit({tkvs: true}),
) {}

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
 * TKV parameter changes made by PUT /tkv-parameters.
 */
export class PutTkvParametersUpdateItem {
  @ApiProperty({
    description: 'TKV system ID that was updated',
    type: String,
  })
  tkvSystemId!: string;

  @ApiProperty({
    description: 'Parameter system IDs added to this TKV with default data',
    type: [String],
  })
  addedParameterSystemIds!: string[];

  @ApiProperty({
    description: 'Parameter system IDs removed from this TKV',
    type: [String],
  })
  removedParameterSystemIds!: string[];
}

/**
 * Response DTO for PUT /tkv-parameters.
 */
export class PutTkvParametersResponseDto {
  @ApiProperty({
    description:
      'Changes for each TKV updated by the request. Both ID arrays are empty ' +
      'when that TKV already matched the requested parameter list.',
    type: [PutTkvParametersUpdateItem],
  })
  updates!: PutTkvParametersUpdateItem[];

  @ApiProperty({
    description:
      'TKV system IDs deleted because their requested parameter list was empty',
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

export class RemoveTagsResponseDto {
  @ApiProperty({description: 'System ID of the removed tag', type: String})
  removedTagSystemId!: string;
}

export class RemoveTkvsResponseDto {
  @ApiProperty({description: 'System ID of the removed TKV', type: String})
  removedTkvSystemId!: string;
}

/**
 * Response DTO for removing one CKV from an SPF module.
 */
export class RemoveCkvsResponseDto {
  @ApiProperty({
    description: 'System ID of the removed CKV',
    type: String,
  })
  removedCkvSystemId!: string;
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

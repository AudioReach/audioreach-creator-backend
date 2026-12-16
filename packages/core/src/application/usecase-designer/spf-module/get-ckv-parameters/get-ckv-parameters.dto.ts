/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */
import {z} from 'zod';
import {ParamInfoDtoSchema, mapParamInfo} from '../query/spf-module-dto.js';
import type {ParamInfoReadModel} from '../../../ports/persistence/query-services/spf-module/tuning/tuning-config-read-model.js';

export const CkvParametersDtoSchema = z.object({
  parameters: z
    .array(ParamInfoDtoSchema)
    .describe('CKV policy: calibratable parameters supported by every CKV'),
});

export type CkvParametersDto = z.infer<typeof CkvParametersDtoSchema>;

export function mapCkvParametersDto(
  policy: readonly ParamInfoReadModel[],
): CkvParametersDto {
  return {parameters: policy.map(param => mapParamInfo(param))};
}

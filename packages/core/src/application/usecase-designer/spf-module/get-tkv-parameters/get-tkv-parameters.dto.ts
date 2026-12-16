/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */
import {z} from 'zod';
import {ParamInfoDtoSchema, mapParamInfo} from '../query/spf-module-dto.js';
import type {TagReadModel} from '../../../ports/persistence/query-services/spf-module/tuning/tuning-config-read-model.js';

export const TkvParametersDtoSchema = z.object({
  tkvParameters: z
    .array(
      z.object({
        tkvSystemId: z.string().describe('TKV system ID'),
        parameters: z
          .array(ParamInfoDtoSchema)
          .describe('Parameters supported by this TKV'),
      }),
    )
    .describe('Every TKV of the module (all tags) with its parameters'),
});

export type TkvParametersDto = z.infer<typeof TkvParametersDtoSchema>;

export function mapTkvParametersDto(
  tags: readonly TagReadModel[],
): TkvParametersDto {
  return {
    tkvParameters: tags.flatMap(tag =>
      tag.tkvs.map(tkv => ({
        tkvSystemId: String(tkv.systemId),
        parameters: (tkv.supportedParameters ?? []).map(param =>
          mapParamInfo(param),
        ),
      })),
    ),
  };
}

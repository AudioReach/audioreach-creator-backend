/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */
import {describe, it, expect, jest} from '@jest/globals';
import type {QueryServices} from '../../../../../../src/application/ports/persistence/query-services/query-services.js';
import type {
  ParamInfoReadModel,
  TagReadModel,
} from '../../../../../../src/application/ports/persistence/query-services/spf-module/tuning/tuning-config-read-model.js';
import {Result} from '../../../../../../src/application/shared/result/result.js';
import {ResourceNotFoundException} from '../../../../../../src/application/shared/exceptions/resource-not-found.exception.js';
import {ERROR_CODES} from '../../../../../../src/shared/errors/error-codes.js';
import {IssueSeverity} from '../../../../../../src/shared/issues/index.js';
import {CONFIGURATION_INCLUDES} from '../../../../../../src/application/ports/persistence/query-services/configuration-includes.js';
import {GetCkvParametersHandler} from '../../../../../../src/application/usecase-designer/spf-module/get-ckv-parameters/get-ckv-parameters.handler.js';
import {GetCkvParametersQuery} from '../../../../../../src/application/usecase-designer/spf-module/get-ckv-parameters/get-ckv-parameters.query.js';
import {CkvParametersDtoSchema} from '../../../../../../src/application/usecase-designer/spf-module/get-ckv-parameters/get-ckv-parameters.dto.js';
import {GetTkvParametersHandler} from '../../../../../../src/application/usecase-designer/spf-module/get-tkv-parameters/get-tkv-parameters.handler.js';
import {GetTkvParametersQuery} from '../../../../../../src/application/usecase-designer/spf-module/get-tkv-parameters/get-tkv-parameters.query.js';
import {TkvParametersDtoSchema} from '../../../../../../src/application/usecase-designer/spf-module/get-tkv-parameters/get-tkv-parameters.dto.js';

const FILE_ID = 5;
const MODULE_ID = 0x50;

const gain: ParamInfoReadModel = {
  systemId: 100,
  naturalId: 0x0800_1000,
  name: 'PARAM_ID_GAIN',
  description: 'gain',
};
const mute: ParamInfoReadModel = {systemId: 101, naturalId: 2, name: 'MUTE'};

const notFound = Result.fail({
  code: ERROR_CODES.ENTITY_NOT_FOUND,
  message: 'SpfModule not found',
  severity: IssueSeverity.Error,
});

function makeServices(tuning: Record<string, unknown>): QueryServices {
  return {
    projectQueryService: {
      getFileIdByProjectId: jest.fn().mockResolvedValue(FILE_ID),
    },
    spfTuningConfigService: tuning,
  } as unknown as QueryServices;
}

describe('GetCkvParametersHandler (REQ-POL-GET-03)', () => {
  const query = new GetCkvParametersQuery('1', String(MODULE_ID), 'client');

  it('returns the module CKV policy', async () => {
    const getModuleCkvPolicy = jest
      .fn()
      .mockResolvedValue(Result.ok([gain, mute]));
    const result = await new GetCkvParametersHandler(
      makeServices({getModuleCkvPolicy}),
    ).handle(query);

    expect(getModuleCkvPolicy).toHaveBeenCalledWith(MODULE_ID, FILE_ID);
    expect(CkvParametersDtoSchema.parse(result.data)).toEqual({
      parameters: [
        {
          naturalId: gain.naturalId,
          systemId: '100',
          name: 'PARAM_ID_GAIN',
          description: 'gain',
        },
        {naturalId: 2, systemId: '101', name: 'MUTE', description: ''},
      ],
    });
  });

  it('returns an empty list when the module has no policy', async () => {
    const result = await new GetCkvParametersHandler(
      makeServices({
        getModuleCkvPolicy: jest.fn().mockResolvedValue(Result.ok([])),
      }),
    ).handle(query);
    expect(result.data).toEqual({parameters: []});
  });

  it('throws ResourceNotFoundException for an unknown module', async () => {
    await expect(
      new GetCkvParametersHandler(
        makeServices({
          getModuleCkvPolicy: jest.fn().mockResolvedValue(notFound),
        }),
      ).handle(query),
    ).rejects.toThrow(ResourceNotFoundException);
  });
});

describe('GetTkvParametersHandler (REQ-POL-GET-04)', () => {
  const query = new GetTkvParametersQuery('1', String(MODULE_ID), 'client');

  const tags: TagReadModel[] = [
    {
      systemId: 1,
      tagDefinitionSystemId: 9,
      naturalId: 1,
      tagName: 'tag-a',
      tkvs: [
        {
          systemId: 11,
          moduleTagIdMapSystemId: 1,
          keyValuePairs: [],
          supportedParameters: [gain],
        },
        {systemId: 12, moduleTagIdMapSystemId: 1, keyValuePairs: []},
      ],
    } as unknown as TagReadModel,
    {
      systemId: 2,
      tagDefinitionSystemId: 9,
      naturalId: 2,
      tagName: 'tag-b',
      tkvs: [
        {
          systemId: 21,
          moduleTagIdMapSystemId: 2,
          keyValuePairs: [],
          supportedParameters: [mute, gain],
        },
      ],
    } as unknown as TagReadModel,
  ];

  it('returns each TKV of every tag with its derived parameters', async () => {
    const getModuleTags = jest.fn().mockResolvedValue(Result.ok(tags));
    const result = await new GetTkvParametersHandler(
      makeServices({getModuleTags}),
    ).handle(query);

    expect(getModuleTags).toHaveBeenCalledWith(
      MODULE_ID,
      FILE_ID,
      CONFIGURATION_INCLUDES.Summary,
    );
    const dto = TkvParametersDtoSchema.parse(result.data);
    expect(
      dto.tkvParameters.map(t => [
        t.tkvSystemId,
        t.parameters.map(p => p.systemId),
      ]),
    ).toEqual([
      ['11', ['100']],
      ['12', []],
      ['21', ['101', '100']],
    ]);
  });

  it('throws ResourceNotFoundException for an unknown module', async () => {
    await expect(
      new GetTkvParametersHandler(
        makeServices({getModuleTags: jest.fn().mockResolvedValue(notFound)}),
      ).handle(query),
    ).rejects.toThrow(ResourceNotFoundException);
  });
});

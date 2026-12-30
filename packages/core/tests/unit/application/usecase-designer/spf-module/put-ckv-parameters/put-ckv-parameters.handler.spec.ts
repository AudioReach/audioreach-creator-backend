/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */
import {describe, expect, it, jest} from '@jest/globals';
import type {
  IdGenerationPort,
  ModuleDefinitionRepository,
  ModuleRepository,
  UnitOfWork,
} from '@arc/core';
import {PutCkvParametersCommand} from '../../../../../../src/application/usecase-designer/spf-module/put-ckv-parameters/put-ckv-parameters.command.js';
import {PutCkvParametersHandler} from '../../../../../../src/application/usecase-designer/spf-module/put-ckv-parameters/put-ckv-parameters.handler.js';

const MODULE_ID = 1;
const FILE_ID = 10;
const DEF_ID = 5;
const PARAM_ID = 200;
const EXTRA_PARAM_ID = 201;
const ADDED_PARAM_ID = 202;
const CKV_ID = 100;

const ELEMENTS = JSON.stringify([
  {elementType: 'ConfigElement', dataType: 'Int16', defaultValue: '0'},
]);

function makeDefinition(systemId: number) {
  return {
    systemId,
    name: `parameter_${systemId}`,
    naturalId: systemId,
    toolPolicy: 'CALIBRATION',
    elementsStructure: ELEMENTS,
  };
}

function makeModuleRepo(
  options: {
    ckvs?: Array<{
      systemId: number;
      spfModuleSystemId: number;
      valueDefinitionSystemIds: number[];
    }>;
    policy?: number[];
    payloads?: Array<{ckvSystemId: number; parameterSystemId: number}>;
  } = {},
): jest.Mocked<ModuleRepository> {
  return {
    findModuleById: jest.fn().mockResolvedValue({
      systemId: MODULE_ID,
      definitionSystemId: DEF_ID,
      subgraphSystemId: 3,
      containerSystemId: 4,
    }),
    getAllCkvsForModule: jest.fn().mockResolvedValue(
      options.ckvs ?? [
        {
          systemId: CKV_ID,
          spfModuleSystemId: MODULE_ID,
          valueDefinitionSystemIds: [1],
        },
      ],
    ),
    getCkvPolicy: jest.fn().mockResolvedValue(options.policy ?? [PARAM_ID]),
    getCkvPayloadsForParameters: jest
      .fn()
      .mockResolvedValue(options.payloads ?? []),
    addCkvPolicyParams: jest
      .fn()
      .mockImplementation(async (_moduleId: unknown, ids: number[]) => ids),
    removeCkvPolicyParams: jest
      .fn()
      .mockImplementation(async (_moduleId: unknown, ids: number[]) => ids),
    deleteParameterFromCkv: jest.fn().mockResolvedValue(undefined),
    addParameterToCkv: jest.fn().mockResolvedValue(undefined),
    createCkv: jest.fn().mockResolvedValue(undefined),
    deleteCkv: jest.fn().mockResolvedValue(undefined),
  } as unknown as jest.Mocked<ModuleRepository>;
}

function makeDefRepo(
  definitions: unknown[] = [
    makeDefinition(PARAM_ID),
    makeDefinition(ADDED_PARAM_ID),
  ],
): jest.Mocked<ModuleDefinitionRepository> {
  return {
    getParameterDefinitions: jest.fn().mockResolvedValue(definitions),
  } as unknown as jest.Mocked<ModuleDefinitionRepository>;
}

function makeIdGeneration(): jest.Mocked<IdGenerationPort> {
  return {
    getNextId: jest.fn().mockResolvedValue(1000),
  } as unknown as jest.Mocked<IdGenerationPort>;
}

function makeUow(
  moduleRepo: jest.Mocked<ModuleRepository>,
  defRepo: jest.Mocked<ModuleDefinitionRepository>,
): jest.Mocked<UnitOfWork> {
  return {
    getWriteContext: jest.fn().mockReturnValue({
      session: {sessionId: 7, fileSystemId: FILE_ID},
      groupId: 'grp',
    }),
    getModuleRepository: jest.fn().mockReturnValue(moduleRepo),
    getModuleDefinitionRepository: jest.fn().mockReturnValue(defRepo),
    startTransaction: jest.fn().mockResolvedValue(undefined),
    commit: jest.fn().mockResolvedValue(undefined),
    rollback: jest.fn().mockResolvedValue(undefined),
    isInTransaction: jest.fn().mockReturnValue(false),
  } as unknown as jest.Mocked<UnitOfWork>;
}

describe('PutCkvParametersHandler', () => {
  it('removes omitted parameters and adds requested defaults to each CKV', async () => {
    const moduleRepo = makeModuleRepo({
      policy: [PARAM_ID, EXTRA_PARAM_ID],
      payloads: [
        {ckvSystemId: CKV_ID, parameterSystemId: PARAM_ID},
        {ckvSystemId: CKV_ID, parameterSystemId: EXTRA_PARAM_ID},
      ],
    });
    const uow = makeUow(moduleRepo, makeDefRepo());

    const result = await new PutCkvParametersHandler(
      uow,
      makeIdGeneration(),
    ).handle(
      new PutCkvParametersCommand(String(MODULE_ID), [
        String(PARAM_ID),
        String(ADDED_PARAM_ID),
      ]),
    );

    expect(moduleRepo.removeCkvPolicyParams).toHaveBeenCalledWith(MODULE_ID, [
      EXTRA_PARAM_ID,
    ]);
    expect(moduleRepo.addCkvPolicyParams).toHaveBeenCalledWith(MODULE_ID, [
      ADDED_PARAM_ID,
    ]);
    expect(moduleRepo.deleteParameterFromCkv).toHaveBeenCalledWith(
      EXTRA_PARAM_ID,
      CKV_ID,
      MODULE_ID,
    );
    expect(moduleRepo.addParameterToCkv).toHaveBeenCalledWith(
      CKV_ID,
      MODULE_ID,
      ADDED_PARAM_ID,
      expect.anything(),
    );
    expect(result.data).toMatchObject({
      addedParameterSystemIds: [ADDED_PARAM_ID],
      removedParameterSystemIds: [EXTRA_PARAM_ID],
      removedCkvSystemIds: [],
      affectedCkvSystemIds: [CKV_ID],
    });
  });

  it('deletes CKVs when replacing the policy with an empty list', async () => {
    const moduleRepo = makeModuleRepo({
      policy: [PARAM_ID],
      payloads: [{ckvSystemId: CKV_ID, parameterSystemId: PARAM_ID}],
    });
    const defRepo = makeDefRepo([]);
    const uow = makeUow(moduleRepo, defRepo);

    const result = await new PutCkvParametersHandler(
      uow,
      makeIdGeneration(),
    ).handle(new PutCkvParametersCommand(String(MODULE_ID), []));

    expect(defRepo.getParameterDefinitions).not.toHaveBeenCalled();
    expect(moduleRepo.deleteParameterFromCkv).toHaveBeenCalledWith(
      PARAM_ID,
      CKV_ID,
      MODULE_ID,
    );
    expect(moduleRepo.deleteCkv).toHaveBeenCalledWith(CKV_ID, MODULE_ID);
    expect(result.data).toMatchObject({
      addedParameterSystemIds: [],
      removedParameterSystemIds: [PARAM_ID],
      removedCkvSystemIds: [CKV_ID],
      affectedCkvSystemIds: [],
    });
  });

  it('creates and seeds a zero CKV when the module has none', async () => {
    const moduleRepo = makeModuleRepo({ckvs: [], policy: []});
    const uow = makeUow(moduleRepo, makeDefRepo());

    const result = await new PutCkvParametersHandler(
      uow,
      makeIdGeneration(),
    ).handle(
      new PutCkvParametersCommand(String(MODULE_ID), [String(PARAM_ID)]),
    );

    expect(moduleRepo.createCkv).toHaveBeenCalledTimes(1);
    expect(moduleRepo.addParameterToCkv).toHaveBeenCalledWith(
      1000,
      MODULE_ID,
      PARAM_ID,
      expect.anything(),
    );
    expect(result.data).toMatchObject({
      addedParameterSystemIds: [PARAM_ID],
      affectedCkvSystemIds: [1000],
      addedZeroCkvSystemId: 1000,
    });
  });

  it('adds missing parameters without replacing the existing policy', async () => {
    const moduleRepo = makeModuleRepo({
      policy: [PARAM_ID, EXTRA_PARAM_ID],
      payloads: [{ckvSystemId: CKV_ID, parameterSystemId: PARAM_ID}],
    });
    const uow = makeUow(moduleRepo, makeDefRepo());

    const result = await new PutCkvParametersHandler(
      uow,
      makeIdGeneration(),
    ).handle(
      new PutCkvParametersCommand(
        String(MODULE_ID),
        [String(ADDED_PARAM_ID)],
        'add-missing',
      ),
    );

    expect(moduleRepo.addCkvPolicyParams).toHaveBeenCalledWith(MODULE_ID, [
      ADDED_PARAM_ID,
    ]);
    expect(moduleRepo.removeCkvPolicyParams).toHaveBeenCalledWith(
      MODULE_ID,
      [],
    );
    expect(moduleRepo.addParameterToCkv).toHaveBeenCalledWith(
      CKV_ID,
      MODULE_ID,
      ADDED_PARAM_ID,
      expect.anything(),
    );
    expect(result.data).toMatchObject({
      addedParameterSystemIds: [ADDED_PARAM_ID],
      removedParameterSystemIds: [],
      removedCkvSystemIds: [],
      affectedCkvSystemIds: [CKV_ID],
    });
  });
});

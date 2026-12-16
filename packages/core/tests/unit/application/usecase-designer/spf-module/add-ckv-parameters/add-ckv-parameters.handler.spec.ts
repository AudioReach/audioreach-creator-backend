/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */
import {describe, it, expect, jest} from '@jest/globals';
import type {
  UnitOfWork,
  ModuleRepository,
  ModuleDefinitionRepository,
  IdGenerationPort,
} from '@arc/core';
import {ResourceNotFoundException} from '../../../../../../src/application/shared/exceptions/index.js';
import {AddCkvParametersHandler} from '../../../../../../src/application/usecase-designer/spf-module/add-ckv-parameters/add-ckv-parameters.handler.js';
import {ISSUE_CODE} from '../../../../../../src/shared/issues/operational-codes.js';
import {AddCkvParametersCommand} from '../../../../../../src/application/usecase-designer/spf-module/add-ckv-parameters/add-ckv-parameters.command.js';

const MODULE_ID = 1;
const FILE_ID = 10;
const DEF_ID = 5;
const PARAM_ID = 200;
const CKV_ID = 100;

function makeModuleRepo(
  overrides: Partial<ModuleRepository> = {},
): jest.Mocked<ModuleRepository> {
  return {
    findModuleById: jest.fn().mockResolvedValue({
      systemId: MODULE_ID,
      definitionSystemId: DEF_ID,
      subgraphSystemId: 3,
      containerSystemId: 4,
    }),
    getAllCkvsForModule: jest.fn().mockResolvedValue([
      {
        systemId: CKV_ID,
        spfModuleSystemId: MODULE_ID,
        valueDefinitionSystemIds: [1],
      },
    ]),
    getCkvPayloadsForParameters: jest.fn().mockResolvedValue([]),
    addParameterToCkv: jest.fn().mockResolvedValue(undefined),
    findModuleForPatch: jest.fn(),
    renameModule: jest.fn(),
    changeContainer: jest.fn(),
    addDataPort: jest.fn(),
    removeDataPort: jest.fn(),
    addControlPort: jest.fn(),
    removeControlPort: jest.fn(),
    createModule: jest.fn(),
    ckvExists: jest.fn(),
    createCkv: jest.fn(),
    addCkvPolicyParams: jest
      .fn()
      .mockImplementation(async (_m: unknown, ids: unknown) => ids),
    ...overrides,
  } as unknown as jest.Mocked<ModuleRepository>;
}

const ELEMENTS = JSON.stringify([
  {elementType: 'ConfigElement', dataType: 'Int16', defaultValue: '0'},
]);

function makeDefRepo(
  defs: unknown[] = [
    {
      systemId: PARAM_ID,
      isReadOnly: false,
      toolPolicy: 'CALIBRATION',
      elementsStructure: ELEMENTS,
    },
  ],
): jest.Mocked<ModuleDefinitionRepository> {
  return {
    getParameterDefinitions: jest.fn().mockResolvedValue(defs),
    findBySystemId: jest.fn(),
    findByModuleIdAndProcId: jest.fn(),
  } as unknown as jest.Mocked<ModuleDefinitionRepository>;
}

function makeIdGen(): jest.Mocked<IdGenerationPort> {
  let c = 1000;
  return {
    getNextId: jest.fn().mockImplementation(() => Promise.resolve(c++)),
  } as any;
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

describe('AddCkvParametersHandler', () => {
  it('throws ResourceNotFoundException when SpfModule not found', async () => {
    const moduleRepo = makeModuleRepo({
      findModuleById: jest.fn().mockResolvedValue(null),
    });
    const uow = makeUow(moduleRepo, makeDefRepo());
    await expect(
      new AddCkvParametersHandler(uow, makeIdGen()).handle(
        new AddCkvParametersCommand(String(MODULE_ID), [String(PARAM_ID)]),
      ),
    ).rejects.toThrow(ResourceNotFoundException);
  });

  it('calls addParameterToCkv for non-zero CKV that does not have the param', async () => {
    const moduleRepo = makeModuleRepo();
    const uow = makeUow(moduleRepo, makeDefRepo());
    const result = await new AddCkvParametersHandler(uow, makeIdGen()).handle(
      new AddCkvParametersCommand(String(MODULE_ID), [String(PARAM_ID)]),
    );
    expect(moduleRepo.addParameterToCkv).toHaveBeenCalledTimes(1);
    expect(result.data?.affectedCkvSystemIds).toEqual([CKV_ID]);
  });

  it('skips parameter already present on CKV', async () => {
    const moduleRepo = makeModuleRepo({
      getCkvPayloadsForParameters: jest
        .fn()
        .mockResolvedValue([
          {ckvSystemId: CKV_ID, parameterSystemId: PARAM_ID},
        ]),
    });
    const uow = makeUow(moduleRepo, makeDefRepo());
    await new AddCkvParametersHandler(uow, makeIdGen()).handle(
      new AddCkvParametersCommand(String(MODULE_ID), [String(PARAM_ID)]),
    );
    expect(moduleRepo.addParameterToCkv).not.toHaveBeenCalled();
  });

  it('adds accepted params to the policy and to every CKV, zero CKV included (REQ-POL-CKV-05)', async () => {
    const moduleRepo = makeModuleRepo({
      getAllCkvsForModule: jest.fn().mockResolvedValue([
        {
          systemId: 90,
          spfModuleSystemId: MODULE_ID,
          valueDefinitionSystemIds: [],
        },
        {
          systemId: CKV_ID,
          spfModuleSystemId: MODULE_ID,
          valueDefinitionSystemIds: [1],
        },
      ]),
    });
    const uow = makeUow(moduleRepo, makeDefRepo());
    const result = await new AddCkvParametersHandler(uow, makeIdGen()).handle(
      new AddCkvParametersCommand(String(MODULE_ID), [String(PARAM_ID)]),
    );
    expect(moduleRepo.addCkvPolicyParams).toHaveBeenCalledWith(MODULE_ID, [
      PARAM_ID,
    ]);
    expect(
      (moduleRepo.addParameterToCkv as jest.Mock).mock.calls.map(c => c[0]),
    ).toEqual([90, CKV_ID]);
    expect(result.data?.affectedCkvSystemIds).toEqual([90, CKV_ID]);
  });

  it('creates a zero CKV carrying the param when the module has no CKVs', async () => {
    const moduleRepo = makeModuleRepo({
      getAllCkvsForModule: jest.fn().mockResolvedValue([]),
    });
    const uow = makeUow(moduleRepo, makeDefRepo());
    const result = await new AddCkvParametersHandler(uow, makeIdGen()).handle(
      new AddCkvParametersCommand(String(MODULE_ID), [String(PARAM_ID)]),
    );
    expect(moduleRepo.createCkv).toHaveBeenCalledTimes(1);
    expect(moduleRepo.addParameterToCkv).toHaveBeenCalledWith(
      1000,
      MODULE_ID,
      PARAM_ID,
      expect.anything(),
    );
    expect(result.data?.affectedCkvSystemIds).toEqual([1000]);
  });

  it('rejects a non-calibratable param without touching the policy (REQ-POL-CKV-04)', async () => {
    const moduleRepo = makeModuleRepo();
    const defRepo = makeDefRepo([
      {
        systemId: PARAM_ID,
        name: 'rtc_param',
        naturalId: 0x10,
        toolPolicy: 'RTC',
        elementsStructure: ELEMENTS,
      },
    ]);
    const uow = makeUow(moduleRepo, defRepo);
    const result = await new AddCkvParametersHandler(uow, makeIdGen()).handle(
      new AddCkvParametersCommand(String(MODULE_ID), [String(PARAM_ID)]),
    );
    expect(moduleRepo.addCkvPolicyParams).not.toHaveBeenCalled();
    expect(moduleRepo.addParameterToCkv).not.toHaveBeenCalled();
    expect(result.data?.affectedCkvSystemIds).toEqual([]);
    expect(result.issues).toEqual([
      expect.objectContaining({
        code: ISSUE_CODE.PARAM_NOT_CALIBRATABLE,
        message: expect.stringContaining("'rtc_param' (0x10)"),
      }),
    ]);
  });

  it('accepts calibratable params and reports the others in the same call', async () => {
    const moduleRepo = makeModuleRepo();
    const defRepo = makeDefRepo([
      {
        systemId: PARAM_ID,
        toolPolicy: 'CALIBRATION',
        elementsStructure: ELEMENTS,
      },
      {
        systemId: 201,
        name: 'rtm',
        naturalId: 1,
        toolPolicy: 'RTM',
        elementsStructure: ELEMENTS,
      },
    ]);
    const uow = makeUow(moduleRepo, defRepo);
    const result = await new AddCkvParametersHandler(uow, makeIdGen()).handle(
      new AddCkvParametersCommand(String(MODULE_ID), [
        String(PARAM_ID),
        '201',
        '999',
      ]),
    );
    expect(moduleRepo.addCkvPolicyParams).toHaveBeenCalledWith(MODULE_ID, [
      PARAM_ID,
    ]);
    expect(result.issues?.map(i => i.code)).toEqual([
      ISSUE_CODE.PARAM_NOT_CALIBRATABLE,
      expect.any(String),
    ]);
  });
});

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
import {AddCkvsHandler} from '../../../../../../src/application/usecase-designer/spf-module/add-ckvs/add-ckvs.handler.js';
import {AddCkvsCommand} from '../../../../../../src/application/usecase-designer/spf-module/add-ckvs/add-ckvs.command.js';

const MODULE_ID = 1;
const FILE_ID = 10;
const DEF_ID = 5;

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
    getAllCkvsForModule: jest.fn().mockResolvedValue([]),
    getCkvPayloadEntries: jest.fn().mockResolvedValue([]),
    createCkv: jest.fn().mockResolvedValue(undefined),
    deleteCkv: jest.fn().mockResolvedValue(undefined),
    findModuleForPatch: jest.fn(),
    renameModule: jest.fn(),
    changeContainer: jest.fn(),
    addDataPort: jest.fn(),
    removeDataPort: jest.fn(),
    addControlPort: jest.fn(),
    removeControlPort: jest.fn(),
    createModule: jest.fn(),
    ckvExists: jest.fn(),
    getCkvPolicy: jest.fn().mockResolvedValue([]),
    addCkvPolicyParams: jest
      .fn()
      .mockImplementation(async (_m: unknown, ids: unknown) => ids),
    ...overrides,
  } as unknown as jest.Mocked<ModuleRepository>;
}

function makeDefRepo(
  overrides: Partial<ModuleDefinitionRepository> = {},
): jest.Mocked<ModuleDefinitionRepository> {
  return {
    getParameterDefinitions: jest.fn().mockResolvedValue([
      {
        systemId: 200,
        isReadOnly: false,
        toolPolicy: 'CALIBRATION',
        elementsStructure: JSON.stringify([
          {elementType: 'ConfigElement', dataType: 'Int16', defaultValue: '0'},
        ]),
      },
    ]),
    findBySystemId: jest.fn(),
    findByModuleIdAndProcId: jest.fn(),
    ...overrides,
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

describe('AddCkvsHandler', () => {
  it('throws ResourceNotFoundException when SpfModule not found', async () => {
    const moduleRepo = makeModuleRepo({
      findModuleById: jest.fn().mockResolvedValue(null),
    });
    const uow = makeUow(moduleRepo, makeDefRepo());
    await expect(
      new AddCkvsHandler(uow, makeIdGen()).handle(
        new AddCkvsCommand(String(MODULE_ID), [{valueSystemIds: ['1', '2']}]),
      ),
    ).rejects.toThrow(ResourceNotFoundException);
  });

  it('skips duplicate CKV with same valueDefinitionSystemIds', async () => {
    const moduleRepo = makeModuleRepo({
      getAllCkvsForModule: jest.fn().mockResolvedValue([
        {
          systemId: 100,
          spfModuleSystemId: MODULE_ID,
          valueDefinitionSystemIds: [1, 2],
        },
      ]),
    });
    const uow = makeUow(moduleRepo, makeDefRepo());
    const result = await new AddCkvsHandler(uow, makeIdGen()).handle(
      new AddCkvsCommand(String(MODULE_ID), [{valueSystemIds: ['1', '2']}]),
    );
    expect(moduleRepo.createCkv).not.toHaveBeenCalled();
    expect(result.data.addedCkvSystemIds).toHaveLength(0);
  });

  it('removes zero CKV when first non-zero CKV is added', async () => {
    const zeroCkv = {
      systemId: 99,
      spfModuleSystemId: MODULE_ID,
      valueDefinitionSystemIds: [],
    };
    const moduleRepo = makeModuleRepo({
      getAllCkvsForModule: jest.fn().mockResolvedValue([zeroCkv]),
    });
    const uow = makeUow(moduleRepo, makeDefRepo());
    await new AddCkvsHandler(uow, makeIdGen()).handle(
      new AddCkvsCommand(String(MODULE_ID), [{valueSystemIds: ['1', '2']}]),
    );
    expect(moduleRepo.deleteCkv).toHaveBeenCalledWith(99, MODULE_ID);
  });

  it('calls createCkv and returns groupId on success', async () => {
    const moduleRepo = makeModuleRepo();
    const uow = makeUow(moduleRepo, makeDefRepo());
    const result = await new AddCkvsHandler(uow, makeIdGen()).handle(
      new AddCkvsCommand(String(MODULE_ID), [{valueSystemIds: ['3', '4']}]),
    );
    expect(moduleRepo.createCkv).toHaveBeenCalledTimes(1);
    expect(result.data.groupId).toBe('grp');
    expect(result.data.addedCkvSystemIds).toHaveLength(1);
  });

  it('deduplicates repeated value IDs within a CKV', async () => {
    const moduleRepo = makeModuleRepo();
    const uow = makeUow(moduleRepo, makeDefRepo());

    await new AddCkvsHandler(uow, makeIdGen()).handle(
      new AddCkvsCommand(String(MODULE_ID), [
        {valueSystemIds: ['3', '3', '4']},
      ]),
    );

    expect(moduleRepo.createCkv).toHaveBeenCalledWith(
      expect.objectContaining({valueDefinitionSystemIds: [3, 4]}),
      MODULE_ID,
    );
  });

  const payloadIds = (moduleRepo: jest.Mocked<ModuleRepository>) =>
    (moduleRepo.createCkv as jest.Mock).mock.calls.map(([kv]) =>
      (
        kv as {parameterPayloads: {paramDefintionSystemId: number}[]}
      ).parameterPayloads.map(p => p.paramDefintionSystemId),
    );

  it('seeds new CKVs from the CKV policy without changing it (REQ-POL-CKV-01)', async () => {
    const moduleRepo = makeModuleRepo({
      getAllCkvsForModule: jest.fn().mockResolvedValue([
        {
          systemId: 100,
          spfModuleSystemId: MODULE_ID,
          valueDefinitionSystemIds: [1],
        },
      ]),
      getCkvPolicy: jest.fn().mockResolvedValue([200]),
    });
    const defRepo = makeDefRepo();
    const uow = makeUow(moduleRepo, defRepo);

    await new AddCkvsHandler(uow, makeIdGen()).handle(
      new AddCkvsCommand(String(MODULE_ID), [
        {valueSystemIds: ['2']},
        {valueSystemIds: ['3']},
      ]),
    );

    expect(defRepo.getParameterDefinitions).toHaveBeenCalledWith(DEF_ID, [200]);
    expect(moduleRepo.addCkvPolicyParams).not.toHaveBeenCalled();
    expect(payloadIds(moduleRepo)).toEqual([[200], [200]]);
  });

  it('stages every calibratable parameter as the policy when it is empty (REQ-POL-CKV-02)', async () => {
    const moduleRepo = makeModuleRepo();
    const elements = JSON.stringify([
      {elementType: 'ConfigElement', dataType: 'Int16', defaultValue: '0'},
    ]);
    const defRepo = makeDefRepo({
      getParameterDefinitions: jest.fn().mockResolvedValue([
        {systemId: 200, toolPolicy: 'CALIBRATION', elementsStructure: elements},
        {systemId: 201, toolPolicy: 'RTC', elementsStructure: elements},
        {systemId: 202, toolPolicy: 'CALIBRATION', elementsStructure: elements},
      ]),
    } as Partial<ModuleDefinitionRepository>);
    const uow = makeUow(moduleRepo, defRepo);

    await new AddCkvsHandler(uow, makeIdGen()).handle(
      new AddCkvsCommand(String(MODULE_ID), [{valueSystemIds: ['1']}]),
    );

    expect(moduleRepo.addCkvPolicyParams).toHaveBeenCalledWith(
      MODULE_ID,
      [200, 202],
    );
    expect(payloadIds(moduleRepo)).toEqual([[200, 202]]);
  });

  it('rejects a CKV policy whose parameter definitions are missing', async () => {
    const moduleRepo = makeModuleRepo({
      getCkvPolicy: jest.fn().mockResolvedValue([200, 201]),
    });
    const uow = makeUow(moduleRepo, makeDefRepo());

    await expect(
      new AddCkvsHandler(uow, makeIdGen()).handle(
        new AddCkvsCommand(String(MODULE_ID), [{valueSystemIds: ['2']}]),
      ),
    ).rejects.toThrow(
      `Parameter definitions missing for CKV policy of module ${MODULE_ID}: 201`,
    );
    expect(moduleRepo.createCkv).not.toHaveBeenCalled();
  });
});

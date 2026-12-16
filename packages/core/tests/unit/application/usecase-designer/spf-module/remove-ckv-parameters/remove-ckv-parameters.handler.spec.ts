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
import {RemoveCkvParametersHandler} from '../../../../../../src/application/usecase-designer/spf-module/remove-ckv-parameters/remove-ckv-parameters.handler.js';
import {RemoveCkvParametersCommand} from '../../../../../../src/application/usecase-designer/spf-module/remove-ckv-parameters/remove-ckv-parameters.command.js';

const MODULE_ID = 1;
const FILE_ID = 10;
const DEF_ID = 5;
const PARAM_ID = 200;
const CKV_ID = 100;
const PAYLOAD_ID = 999;

/** Stateful CKV policy mock: removals are visible to later getCkvPolicy. */
function policyMocks(initial: number[]) {
  const policy = new Set(initial);
  return {
    getCkvPolicy: jest.fn().mockImplementation(async () => [...policy]),
    removeCkvPolicyParams: jest
      .fn()
      .mockImplementation(async (_m: unknown, ids: unknown) =>
        (ids as number[]).filter(id => policy.delete(id)),
      ),
  };
}

function makeModuleRepo(
  overrides: Partial<ModuleRepository> = {},
  policy: number[] = [PARAM_ID],
): jest.Mocked<ModuleRepository> {
  return {
    ...policyMocks(policy),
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
    getCkvPayloadsForParameters: jest.fn().mockResolvedValue([
      {
        ckvSystemId: CKV_ID,
        parameterSystemId: PARAM_ID,
      },
    ]),
    getCkvPayloadCountByCkvs: jest
      .fn()
      .mockResolvedValue(new Map([[CKV_ID, 0]])),
    deleteParameterFromCkv: jest.fn().mockResolvedValue(undefined),
    deleteCkv: jest.fn().mockResolvedValue(undefined),
    createCkv: jest.fn().mockResolvedValue(undefined),
    findModuleForPatch: jest.fn(),
    renameModule: jest.fn(),
    changeContainer: jest.fn(),
    addDataPort: jest.fn(),
    removeDataPort: jest.fn(),
    addControlPort: jest.fn(),
    removeControlPort: jest.fn(),
    createModule: jest.fn(),
    ckvExists: jest.fn(),
    ...overrides,
  } as unknown as jest.Mocked<ModuleRepository>;
}

function makeDefRepo(): jest.Mocked<ModuleDefinitionRepository> {
  return {
    getParameterDefinitions: jest.fn().mockResolvedValue([
      {
        systemId: PARAM_ID,
        isReadOnly: false,
        toolPolicy: 'CALIBRATION',
        elementsStructure: JSON.stringify([
          {elementType: 'ConfigElement', dataType: 'Int16', defaultValue: '0'},
        ]),
      },
    ]),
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

describe('RemoveCkvParametersHandler', () => {
  it('throws ResourceNotFoundException when SpfModule not found', async () => {
    const moduleRepo = makeModuleRepo({
      findModuleById: jest.fn().mockResolvedValue(null),
    });
    const uow = makeUow(moduleRepo, makeDefRepo());
    await expect(
      new RemoveCkvParametersHandler(uow, makeIdGen()).handle(
        new RemoveCkvParametersCommand(String(MODULE_ID), [String(PARAM_ID)]),
      ),
    ).rejects.toThrow(ResourceNotFoundException);
  });

  it('calls deleteParameterFromCkv for matching payload', async () => {
    const moduleRepo = makeModuleRepo();
    const uow = makeUow(moduleRepo, makeDefRepo());
    await new RemoveCkvParametersHandler(uow, makeIdGen()).handle(
      new RemoveCkvParametersCommand(String(MODULE_ID), [String(PARAM_ID)]),
    );
    expect(moduleRepo.deleteParameterFromCkv).toHaveBeenCalledWith(
      PARAM_ID,
      CKV_ID,
      MODULE_ID,
    );
  });

  it('removes the CKV and creates no zero CKV when the last policy parameter is removed (REQ-POL-CKV-07)', async () => {
    const moduleRepo = makeModuleRepo();
    const uow = makeUow(moduleRepo, makeDefRepo());
    const result = await new RemoveCkvParametersHandler(
      uow,
      makeIdGen(),
    ).handle(
      new RemoveCkvParametersCommand(String(MODULE_ID), [String(PARAM_ID)]),
    );
    expect(moduleRepo.deleteCkv).toHaveBeenCalledWith(CKV_ID, MODULE_ID);
    expect(moduleRepo.createCkv).not.toHaveBeenCalled();
    expect(result.data.removedCkvSystemIds).toEqual([CKV_ID]);
    expect(result.data.affectedCkvSystemIds).toEqual([]);
  });

  it('does not remove an already-empty CKV when no requested parameter exists', async () => {
    const moduleRepo = makeModuleRepo(
      {getCkvPayloadsForParameters: jest.fn().mockResolvedValue([])},
      [],
    );
    const uow = makeUow(moduleRepo, makeDefRepo());

    const result = await new RemoveCkvParametersHandler(
      uow,
      makeIdGen(),
    ).handle(
      new RemoveCkvParametersCommand(String(MODULE_ID), [String(PARAM_ID)]),
    );

    expect(moduleRepo.deleteCkv).not.toHaveBeenCalled();
    expect(moduleRepo.createCkv).not.toHaveBeenCalled();
    expect(result.data.removedCkvSystemIds).toEqual([]);
  });

  const ZERO_CKV_ID = 90;
  const OTHER_PARAM_ID = 201;
  const zeroAndKeyed = [
    {
      systemId: ZERO_CKV_ID,
      spfModuleSystemId: MODULE_ID,
      valueDefinitionSystemIds: [],
    },
    {
      systemId: CKV_ID,
      spfModuleSystemId: MODULE_ID,
      valueDefinitionSystemIds: [1],
    },
  ];

  it('removes the param from the policy and from every CKV, zero CKV included (REQ-POL-CKV-06)', async () => {
    const moduleRepo = makeModuleRepo(
      {
        getAllCkvsForModule: jest.fn().mockResolvedValue(zeroAndKeyed),
        getCkvPayloadsForParameters: jest.fn().mockResolvedValue([
          {ckvSystemId: ZERO_CKV_ID, parameterSystemId: PARAM_ID},
          {ckvSystemId: CKV_ID, parameterSystemId: PARAM_ID},
        ]),
        getCkvPayloadCountByCkvs: jest.fn().mockResolvedValue(
          new Map([
            [ZERO_CKV_ID, 1],
            [CKV_ID, 1],
          ]),
        ),
      },
      [PARAM_ID, OTHER_PARAM_ID],
    );
    const uow = makeUow(moduleRepo, makeDefRepo());
    const result = await new RemoveCkvParametersHandler(
      uow,
      makeIdGen(),
    ).handle(
      new RemoveCkvParametersCommand(String(MODULE_ID), [String(PARAM_ID)]),
    );

    expect(moduleRepo.removeCkvPolicyParams).toHaveBeenCalledWith(MODULE_ID, [
      PARAM_ID,
    ]);
    expect(
      (moduleRepo.deleteParameterFromCkv as jest.Mock).mock.calls.map(
        c => c[1],
      ),
    ).toEqual([ZERO_CKV_ID, CKV_ID]);
    expect(moduleRepo.deleteCkv).not.toHaveBeenCalled();
    expect(result.data).toEqual(
      expect.objectContaining({
        removedParameterSystemIds: [PARAM_ID],
        removedCkvSystemIds: [],
        affectedCkvSystemIds: [ZERO_CKV_ID, CKV_ID],
      }),
    );
  });

  it('deletes every CKV, zero CKV included, when the policy becomes empty (REQ-POL-CKV-07)', async () => {
    const moduleRepo = makeModuleRepo({
      getAllCkvsForModule: jest.fn().mockResolvedValue(zeroAndKeyed),
      getCkvPayloadsForParameters: jest.fn().mockResolvedValue([
        {ckvSystemId: ZERO_CKV_ID, parameterSystemId: PARAM_ID},
        {ckvSystemId: CKV_ID, parameterSystemId: PARAM_ID},
      ]),
    });
    const uow = makeUow(moduleRepo, makeDefRepo());
    const result = await new RemoveCkvParametersHandler(
      uow,
      makeIdGen(),
    ).handle(
      new RemoveCkvParametersCommand(String(MODULE_ID), [String(PARAM_ID)]),
    );

    expect(moduleRepo.deleteCkv).toHaveBeenCalledTimes(2);
    expect(moduleRepo.deleteCkv).toHaveBeenCalledWith(ZERO_CKV_ID, MODULE_ID);
    expect(moduleRepo.deleteCkv).toHaveBeenCalledWith(CKV_ID, MODULE_ID);
    expect(moduleRepo.createCkv).not.toHaveBeenCalled();
    expect(result.data.removedCkvSystemIds).toEqual([ZERO_CKV_ID, CKV_ID]);
    expect(result.data.affectedCkvSystemIds).toEqual([]);
  });

  it('collapses a keyed CKV emptied by drift and restores the zero CKV from the remaining policy', async () => {
    // CKV_ID carries only PARAM_ID although the policy also holds OTHER_PARAM_ID.
    const moduleRepo = makeModuleRepo({}, [PARAM_ID, OTHER_PARAM_ID]);
    const defRepo = makeDefRepo();
    defRepo.getParameterDefinitions.mockResolvedValue([
      {
        systemId: OTHER_PARAM_ID,
        toolPolicy: 'CALIBRATION',
        elementsStructure: JSON.stringify([
          {elementType: 'ConfigElement', dataType: 'Int16', defaultValue: '0'},
        ]),
      },
    ] as never);
    const uow = makeUow(moduleRepo, defRepo);
    const result = await new RemoveCkvParametersHandler(
      uow,
      makeIdGen(),
    ).handle(
      new RemoveCkvParametersCommand(String(MODULE_ID), [String(PARAM_ID)]),
    );

    expect(moduleRepo.deleteCkv).toHaveBeenCalledWith(CKV_ID, MODULE_ID);
    expect(defRepo.getParameterDefinitions).toHaveBeenCalledWith(DEF_ID, [
      OTHER_PARAM_ID,
    ]);
    const [kvData] = (moduleRepo.createCkv as jest.Mock).mock.calls[0] as [
      {parameterPayloads: {paramDefintionSystemId: number}[]},
    ];
    expect(kvData.parameterPayloads.map(p => p.paramDefintionSystemId)).toEqual(
      [OTHER_PARAM_ID],
    );
    expect(result.data.removedCkvSystemIds).toEqual([CKV_ID]);
  });
});

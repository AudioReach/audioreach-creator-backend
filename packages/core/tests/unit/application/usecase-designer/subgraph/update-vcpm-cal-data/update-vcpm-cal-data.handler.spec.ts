/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {describe, it, expect, jest} from '@jest/globals';
import {ENTITY_TYPE, type SubgraphRepository, type UnitOfWork} from '@arc/core';
import {ModuleParameterData} from '../../../../../../src/domain/entities/common/value-objects/module-parameter-data.js';
import {
  InvalidInputException,
  ResourceNotFoundException,
  InvalidOperationException,
} from '../../../../../../src/application/shared/exceptions/index.js';
import {UpdateVcpmCalDataHandler} from '../../../../../../src/application/usecase-designer/subgraph/update-vcpm-cal-data/update-vcpm-cal-data.handler.js';
import {UpdateVcpmCalDataCommand} from '../../../../../../src/application/usecase-designer/subgraph/update-vcpm-cal-data/update-vcpm-cal-data.command.js';
import {FAILED_ENTITY_REASON} from '../../../../../../src/application/ports/persistence/batch-read.js';

const FILE_ID = 10;
const SUBGRAPH_ID = 20;
const VCPM_INSTANCE_ID = 21;
const CKV_ID = 30;
const PAYLOAD_SYSTEM_ID = 100;
const PARAM_DEF_SYSTEM_ID = 200;
const SUBGRAPH_READ_MODEL = {
  systemId: SUBGRAPH_ID,
  naturalId: 1,
  name: 'Input',
  isImported: false,
  sgkvs: [],
};

const VALID_ELEMENTS_STRUCTURE = JSON.stringify([
  {elementType: 'ConfigElement', dataType: 'Int16'},
]);

const WRITABLE_PARAM_DEF = {
  systemId: PARAM_DEF_SYSTEM_ID,
  isReadOnly: false,
  elementsStructure: VALID_ELEMENTS_STRUCTURE,
};

function makeParam(parameterSystemId = PARAM_DEF_SYSTEM_ID, value = '42') {
  return {
    parameterSystemId,
    elements: [
      {
        type: 'ConfigElement' as const,
        name: 'x',
        value,
      },
    ],
  };
}

function makeRepo(
  overrides: Partial<SubgraphRepository> = {},
): jest.Mocked<SubgraphRepository> {
  return {
    findSubgraphs: jest.fn().mockResolvedValue({
      entityType: ENTITY_TYPE.Subgraph,
      items: [SUBGRAPH_READ_MODEL],
      failed: [],
    }),
    findVcpmInstance: jest.fn().mockResolvedValue({
      systemId: VCPM_INSTANCE_ID,
      subgraphSystemId: SUBGRAPH_ID,
      vcpmModuleDefinitionSystemId: 999,
    }),
    getAllVcpmCkvs: jest.fn().mockResolvedValue([
      {
        systemId: CKV_ID,
        vcpmInstanceSystemId: VCPM_INSTANCE_ID,
        valueDefinitionSystemIds: [],
      },
    ]),
    getVcpmPayloadEntries: jest.fn().mockResolvedValue([PARAM_DEF_SYSTEM_ID]),
    setVcpmCalData: jest.fn().mockResolvedValue(undefined),
    findVcpmAggregate: jest.fn().mockResolvedValue({
      ckvs: [{systemId: CKV_ID, values: []}],
      parameterCkvLinks: [],
      payloads: [
        {
          systemId: PAYLOAD_SYSTEM_ID,
          vcpmParameterSystemId: PARAM_DEF_SYSTEM_ID,
          vcpmCkvSystemId: CKV_ID,
          payload: null,
        },
      ],
      parameterDefinitions: [
        {
          systemId: PARAM_DEF_SYSTEM_ID,
          paramId: 1,
          name: 'x',
          isReadOnly: false,
          elementsStructure: VALID_ELEMENTS_STRUCTURE,
        },
      ],
    }),
    createSubgraph: jest.fn(),
    ...overrides,
  } as unknown as jest.Mocked<SubgraphRepository>;
}

function makeUow(
  repo: jest.Mocked<SubgraphRepository>,
  paramDefs: unknown[] = [WRITABLE_PARAM_DEF],
): jest.Mocked<UnitOfWork> {
  return {
    getWriteContext: jest.fn().mockReturnValue({
      session: {sessionId: 7, fileSystemId: FILE_ID},
      groupId: 'group-abc',
    }),
    getSubgraphRepository: jest.fn().mockReturnValue(repo),
    getVcpmDefinitionRepository: jest.fn().mockReturnValue({
      getAllVcpmModuleDefinitions: jest.fn().mockResolvedValue([
        {
          systemId: 999,
          parameters: paramDefs,
        },
      ]),
    }),
    startTransaction: jest.fn().mockResolvedValue(undefined),
    commit: jest.fn().mockResolvedValue(undefined),
    rollback: jest.fn().mockResolvedValue(undefined),
    isInTransaction: jest.fn().mockReturnValue(false),
  } as unknown as jest.Mocked<UnitOfWork>;
}

function makeCommand(parameters = [makeParam()]): UpdateVcpmCalDataCommand {
  return new UpdateVcpmCalDataCommand(SUBGRAPH_ID, CKV_ID, parameters);
}

describe('UpdateVcpmCalDataHandler', () => {
  it('throws when the subgraph is not found', async () => {
    const repo = makeRepo({
      findSubgraphs: jest.fn().mockResolvedValue({
        entityType: ENTITY_TYPE.Subgraph,
        items: [],
        failed: [
          {systemId: SUBGRAPH_ID, reason: FAILED_ENTITY_REASON.NotFound},
        ],
      }),
    });
    await expect(
      new UpdateVcpmCalDataHandler(makeUow(repo)).handle(makeCommand()),
    ).rejects.toThrow(ResourceNotFoundException);
    expect(repo.findVcpmInstance).not.toHaveBeenCalled();
  });

  it('throws when the VCPM instance is not found', async () => {
    const repo = makeRepo({
      findVcpmInstance: jest.fn().mockResolvedValue(null),
    });
    await expect(
      new UpdateVcpmCalDataHandler(makeUow(repo)).handle(makeCommand()),
    ).rejects.toThrow(
      "VCPM instance not found for Subgraph 'Input' (0x00000001)",
    );
    expect(repo.getAllVcpmCkvs).not.toHaveBeenCalled();
  });

  it('throws when the CKV is not found', async () => {
    const repo = makeRepo({
      getAllVcpmCkvs: jest.fn().mockResolvedValue([]),
    });
    await expect(
      new UpdateVcpmCalDataHandler(makeUow(repo)).handle(makeCommand()),
    ).rejects.toThrow("VCPM CKV not found for Subgraph 'Input' (0x00000001)");
  });

  it('throws when the VCPM module definition is not found', async () => {
    const repo = makeRepo();
    const uow = makeUow(repo);
    (uow.getVcpmDefinitionRepository as jest.Mock).mockReturnValue({
      getAllVcpmModuleDefinitions: jest.fn().mockResolvedValue([]),
    });

    await expect(
      new UpdateVcpmCalDataHandler(uow).handle(makeCommand()),
    ).rejects.toThrow(
      "VCPM module definition not found for Subgraph 'Input' (0x00000001)",
    );
  });

  it('rejects a parameter definition without a CKV payload', async () => {
    const repo = makeRepo({
      getVcpmPayloadEntries: jest.fn().mockResolvedValue([]),
    });
    await expect(
      new UpdateVcpmCalDataHandler(makeUow(repo)).handle(makeCommand()),
    ).rejects.toThrow(ResourceNotFoundException);
    expect(repo.setVcpmCalData).not.toHaveBeenCalled();
  });

  it('rejects a read-only parameter without staging updates', async () => {
    const definition = {...WRITABLE_PARAM_DEF, isReadOnly: true};
    const repo = makeRepo();
    await expect(
      new UpdateVcpmCalDataHandler(makeUow(repo, [definition])).handle(
        makeCommand(),
      ),
    ).rejects.toThrow(InvalidOperationException);
    expect(repo.setVcpmCalData).not.toHaveBeenCalled();
  });

  it('rejects serialization failures without staging updates', async () => {
    const repo = makeRepo();
    await expect(
      new UpdateVcpmCalDataHandler(makeUow(repo)).handle(
        makeCommand([makeParam(PARAM_DEF_SYSTEM_ID, '99999')]),
      ),
    ).rejects.toThrow(InvalidInputException);
    expect(repo.setVcpmCalData).not.toHaveBeenCalled();
  });

  it('updates all requested payloads atomically and returns the updated CKV', async () => {
    const repo = makeRepo();
    const uow = makeUow(repo);
    const result = await new UpdateVcpmCalDataHandler(uow).handle(
      makeCommand(),
    );
    expect(result).toEqual({
      systemId: String(CKV_ID),
      Ckv: [],
      parameters: [
        {
          systemId: String(PARAM_DEF_SYSTEM_ID),
          naturalId: '1',
          name: 'x',
          isReadOnly: false,
          elements: [],
        },
      ],
    });
    expect(repo.setVcpmCalData).toHaveBeenCalledWith(
      CKV_ID,
      VCPM_INSTANCE_ID,
      SUBGRAPH_ID,
      [
        expect.objectContaining({
          paramDefintionSystemId: PARAM_DEF_SYSTEM_ID,
        }),
      ],
    );
    const updates = (repo.setVcpmCalData as jest.Mock).mock.calls[0][3];
    expect(updates[0]).toBeInstanceOf(ModuleParameterData);
    expect(updates[0].getPayloadCopy()).toBeInstanceOf(Uint8Array);
    expect(repo.findVcpmAggregate).toHaveBeenCalledWith(FILE_ID, SUBGRAPH_ID, {
      ckvSystemId: CKV_ID,
    });
    expect(
      (repo.setVcpmCalData as jest.Mock).mock.invocationCallOrder[0],
    ).toBeLessThan(
      (repo.findVcpmAggregate as jest.Mock).mock.invocationCallOrder[0],
    );
    expect(
      (repo.findVcpmAggregate as jest.Mock).mock.invocationCallOrder[0],
    ).toBeLessThan((uow.commit as jest.Mock).mock.invocationCallOrder[0]);
  });

  it('rolls back when response construction fails before commit', async () => {
    const repo = makeRepo({
      findVcpmAggregate: jest
        .fn()
        .mockRejectedValue(new Error('response read error')),
    });
    const uow = makeUow(repo);
    (uow.isInTransaction as jest.Mock).mockReturnValue(true);

    await expect(
      new UpdateVcpmCalDataHandler(uow).handle(makeCommand()),
    ).rejects.toThrow('response read error');

    expect(uow.commit).not.toHaveBeenCalled();
    expect(uow.rollback).toHaveBeenCalled();
  });

  it('rejects the whole request when any parameter fails', async () => {
    const secondDefinitionId = 201;
    const repo = makeRepo({
      getVcpmPayloadEntries: jest
        .fn()
        .mockResolvedValue([PARAM_DEF_SYSTEM_ID, secondDefinitionId]),
    });
    await expect(
      new UpdateVcpmCalDataHandler(
        makeUow(repo, [
          WRITABLE_PARAM_DEF,
          {
            systemId: secondDefinitionId,
            isReadOnly: true,
            elementsStructure: VALID_ELEMENTS_STRUCTURE,
          },
        ]),
      ).handle(makeCommand([makeParam(), makeParam(secondDefinitionId, '10')])),
    ).rejects.toThrow(InvalidOperationException);
    expect(repo.setVcpmCalData).not.toHaveBeenCalled();
  });

  it('rolls back and rethrows a write failure', async () => {
    const repo = makeRepo({
      setVcpmCalData: jest.fn().mockRejectedValue(new Error('db write error')),
    });
    const uow = makeUow(repo);
    (uow.isInTransaction as jest.Mock).mockReturnValue(true);
    await expect(
      new UpdateVcpmCalDataHandler(uow).handle(makeCommand()),
    ).rejects.toThrow('db write error');
    expect(uow.rollback).toHaveBeenCalled();
  });
});

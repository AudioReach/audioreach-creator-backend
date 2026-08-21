/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {describe, it, expect, jest} from '@jest/globals';
import {
  ENTITY_TYPE,
  type IdGenerationPort,
  type KeyValueDefinitionRepository,
  type SubgraphRepository,
  type UnitOfWork,
} from '@arc/core';
import {
  ResourceNotFoundException,
  DomainRuleViolationException,
} from '../../../../../../src/application/shared/exceptions/index.js';
import {CreateVcpmCkvHandler} from '../../../../../../src/application/usecase-designer/subgraph/create-vcpm-ckv/create-vcpm-ckv.handler.js';
import {CreateVcpmCkvCommand} from '../../../../../../src/application/usecase-designer/subgraph/create-vcpm-ckv/create-vcpm-ckv.command.js';
import {FAILED_ENTITY_REASON} from '../../../../../../src/application/ports/persistence/batch-read.js';

const FILE_ID = 10;
const SUBGRAPH_ID = 1;
const INSTANCE_ID = 20;
const CKV_SYSTEM_ID = 99;
const VALUE_SYSTEM_IDS = [101, 102];
const GROUP_ID = 'group-abc';
const SUBGRAPH_READ_MODEL = {
  systemId: SUBGRAPH_ID,
  naturalId: 1,
  name: 'Test subgraph',
  isImported: false,
  sgkvs: null,
};

const VCPM_DEF = {
  systemId: 5,
  parameters: [{systemId: 300, isReadOnly: false, elementsStructure: '[]'}],
};

function makeSubgraphRepo(
  overrides: Partial<SubgraphRepository> = {},
): jest.Mocked<SubgraphRepository> {
  return {
    findSubgraphs: jest.fn().mockResolvedValue({
      entityType: ENTITY_TYPE.Subgraph,
      items: [SUBGRAPH_READ_MODEL],
      failed: [],
    }),
    findVcpmInstance: jest.fn().mockResolvedValue({
      systemId: INSTANCE_ID,
      subgraphSystemId: SUBGRAPH_ID,
      vcpmModuleDefinitionSystemId: VCPM_DEF.systemId,
    }),
    getAllVcpmCkvs: jest.fn().mockResolvedValue([]),
    createVcpmCkv: jest.fn().mockResolvedValue(undefined),
    deleteVcpmCkv: jest.fn(),
    setVcpmCalData: jest.fn(),
    ...overrides,
  } as unknown as jest.Mocked<SubgraphRepository>;
}

function makeIdGeneration(): jest.Mocked<IdGenerationPort> {
  return {
    getNextId: jest.fn().mockResolvedValue(CKV_SYSTEM_ID),
    reserveBlock: jest.fn(),
    persistLastUsedId: jest.fn(),
  } as unknown as jest.Mocked<IdGenerationPort>;
}

function makeKeyValueDefinitionRepository(): jest.Mocked<KeyValueDefinitionRepository> {
  return {
    findKeyValuePairs: jest.fn().mockResolvedValue({
      entityType: ENTITY_TYPE.ValueDefinition,
      items: [
        {
          key: {systemId: 201, naturalId: 1, name: 'Key', description: null},
          value: {
            systemId: VALUE_SYSTEM_IDS[0],
            naturalId: 2,
            name: 'Value A',
            description: null,
          },
        },
        {
          key: {systemId: 201, naturalId: 1, name: 'Key', description: null},
          value: {
            systemId: VALUE_SYSTEM_IDS[1],
            naturalId: 3,
            name: 'Value B',
            description: null,
          },
        },
      ],
      failed: [],
    }),
  } as unknown as jest.Mocked<KeyValueDefinitionRepository>;
}

function makeUow(
  repo: jest.Mocked<SubgraphRepository>,
  definition: typeof VCPM_DEF | null = VCPM_DEF,
  keyValueRepository: jest.Mocked<KeyValueDefinitionRepository> = makeKeyValueDefinitionRepository(),
): jest.Mocked<UnitOfWork> {
  return {
    getWriteContext: jest.fn().mockReturnValue({
      session: {sessionId: 7, fileSystemId: FILE_ID},
      groupId: GROUP_ID,
    }),
    getSubgraphRepository: jest.fn().mockReturnValue(repo),
    getVcpmDefinitionRepository: jest.fn().mockReturnValue({
      getAllVcpmModuleDefinitions: jest.fn().mockResolvedValue(
        definition === null
          ? []
          : [
              {
                systemId: VCPM_DEF.systemId,
                parameters: definition.parameters,
              },
            ],
      ),
    }),
    getKeyValueDefinitionRepository: jest
      .fn()
      .mockReturnValue(keyValueRepository),
    startTransaction: jest.fn().mockResolvedValue(undefined),
    commit: jest.fn().mockResolvedValue(undefined),
    rollback: jest.fn().mockResolvedValue(undefined),
    isInTransaction: jest.fn().mockReturnValue(false),
  } as unknown as jest.Mocked<UnitOfWork>;
}

function makeCommand(): CreateVcpmCkvCommand {
  return new CreateVcpmCkvCommand(SUBGRAPH_ID, [
    {valueSystemIds: VALUE_SYSTEM_IDS.map(String)},
  ]);
}

describe('CreateVcpmCkvHandler', () => {
  it('throws ResourceNotFoundException when subgraph is not found', async () => {
    const repo = makeSubgraphRepo({
      findSubgraphs: jest.fn().mockResolvedValue({
        entityType: ENTITY_TYPE.Subgraph,
        items: [],
        failed: [
          {systemId: SUBGRAPH_ID, reason: FAILED_ENTITY_REASON.NotFound},
        ],
      }),
    });
    await expect(
      new CreateVcpmCkvHandler(makeUow(repo), makeIdGeneration()).handle(
        makeCommand(),
      ),
    ).rejects.toThrow(ResourceNotFoundException);
    expect(repo.findVcpmInstance).not.toHaveBeenCalled();
    expect(repo.getAllVcpmCkvs).not.toHaveBeenCalled();
  });

  it('throws ResourceNotFoundException when no VCPM definitions are found', async () => {
    const repo = makeSubgraphRepo();
    const uow = makeUow(repo, null);
    await expect(
      new CreateVcpmCkvHandler(uow, makeIdGeneration()).handle(makeCommand()),
    ).rejects.toThrow(ResourceNotFoundException);
  });

  it('throws ResourceNotFoundException when the VCPM instance is not found', async () => {
    const repo = makeSubgraphRepo({
      findVcpmInstance: jest.fn().mockResolvedValue(null),
    });
    await expect(
      new CreateVcpmCkvHandler(makeUow(repo), makeIdGeneration()).handle(
        makeCommand(),
      ),
    ).rejects.toThrow(ResourceNotFoundException);
    expect(repo.getAllVcpmCkvs).not.toHaveBeenCalled();
  });

  it('throws DomainRuleViolationException when a duplicate CKV exists', async () => {
    const repo = makeSubgraphRepo({
      getAllVcpmCkvs: jest.fn().mockResolvedValue([
        {
          systemId: CKV_SYSTEM_ID,
          vcpmInstanceSystemId: INSTANCE_ID,
          valueDefinitionSystemIds: VALUE_SYSTEM_IDS,
        },
      ]),
    });
    await expect(
      new CreateVcpmCkvHandler(makeUow(repo), makeIdGeneration()).handle(
        makeCommand(),
      ),
    ).rejects.toThrow(DomainRuleViolationException);
  });

  it('rejects an unresolved value definition before allocating IDs or staging', async () => {
    const repo = makeSubgraphRepo();
    const keyValueRepository = makeKeyValueDefinitionRepository();
    keyValueRepository.findKeyValuePairs.mockResolvedValue({
      entityType: ENTITY_TYPE.ValueDefinition,
      items: [],
      failed: [{systemId: 999, reason: FAILED_ENTITY_REASON.NotFound}],
    });
    const uow = makeUow(repo, VCPM_DEF, keyValueRepository);
    const idGeneration = makeIdGeneration();

    await expect(
      new CreateVcpmCkvHandler(uow, idGeneration).handle(makeCommand()),
    ).rejects.toThrow(ResourceNotFoundException);

    expect(idGeneration.getNextId).not.toHaveBeenCalled();
    expect(uow.startTransaction).not.toHaveBeenCalled();
    expect(repo.createVcpmCkv).not.toHaveBeenCalled();
  });

  it('creates the CKV and returns its key/value summary', async () => {
    const repo = makeSubgraphRepo();
    const keyValueRepository = makeKeyValueDefinitionRepository();
    const uow = makeUow(repo, VCPM_DEF, keyValueRepository);
    const idGeneration = makeIdGeneration();
    const result = await new CreateVcpmCkvHandler(uow, idGeneration).handle(
      makeCommand(),
    );

    expect(idGeneration.getNextId).toHaveBeenNthCalledWith(1, FILE_ID);
    expect(idGeneration.getNextId).toHaveBeenCalledTimes(1);
    expect(repo.createVcpmCkv).toHaveBeenCalledWith(
      expect.objectContaining({
        systemId: CKV_SYSTEM_ID,
        valueDefinitionSystemIds: VALUE_SYSTEM_IDS,
      }),
      INSTANCE_ID,
      SUBGRAPH_ID,
    );
    expect(repo.findVcpmInstance).toHaveBeenCalledWith(FILE_ID, SUBGRAPH_ID);
    expect(repo.getAllVcpmCkvs).toHaveBeenCalledWith(FILE_ID, SUBGRAPH_ID);
    const createdCkv = repo.createVcpmCkv.mock.calls[0]?.[0];
    expect(createdCkv?.parameterPayloads).toHaveLength(1);
    expect(createdCkv?.parameterPayloads[0]?.paramDefintionSystemId).toBe(
      VCPM_DEF.parameters[0].systemId,
    );
    expect(createdCkv?.parameterPayloads[0]?.getPayloadCopy()).toEqual(
      new Uint8Array(0),
    );
    expect(uow.startTransaction).toHaveBeenCalled();
    expect(uow.commit).toHaveBeenCalled();
    expect(keyValueRepository.findKeyValuePairs).toHaveBeenCalledWith(
      FILE_ID,
      VALUE_SYSTEM_IDS,
    );
    expect(result).toEqual({
      ckvSystemId: String(CKV_SYSTEM_ID),
      ckv: [
        {keyNaturalId: 1, valueNaturalId: 2},
        {keyNaturalId: 1, valueNaturalId: 3},
      ],
    });
  });

  it('rolls back and rethrows a create failure', async () => {
    const repo = makeSubgraphRepo({
      createVcpmCkv: jest.fn().mockRejectedValue(new Error('db write failure')),
    });
    const uow = makeUow(repo);
    (uow.isInTransaction as jest.Mock).mockReturnValue(true);
    await expect(
      new CreateVcpmCkvHandler(uow, makeIdGeneration()).handle(makeCommand()),
    ).rejects.toThrow('db write failure');
    expect(uow.rollback).toHaveBeenCalled();
  });
});

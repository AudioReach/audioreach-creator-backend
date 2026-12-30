/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {describe, it, expect, jest, beforeEach} from '@jest/globals';
import {CreateModuleHandler} from '../../../../../../src/application/usecase-designer/spf-module/create-module/create-module.handler.js';
import {CreateModuleCommand} from '../../../../../../src/application/usecase-designer/spf-module/create-module/create-module.command.js';
import {PropertyDefinition} from '@arc/core';
import {ResourceNotFoundException} from '../../../../../../src/application/shared/exceptions/resource-not-found.exception.js';
import type {
  UnitOfWork,
  ModuleRepository,
  ContainerRepository,
  ModuleDefinitionRepository,
  SubgraphRepository,
  SubsystemRepository,
  IdGenerationPort,
  NaturalIdGenerationPort,
} from '@arc/core';
import {ENTITY_TYPE} from '../../../../../../src/shared/entity-type.js';
import {TOOL_POLICY} from '../../../../../../src/domain/entities/definitions/common/types/tool-policy-type.js';
import {batchOf, notFoundBatch} from '../../../../../helpers/index.js';
const FILE_ID = 10;
const GROUP_ID = 'test-group-uuid';
const MODULE_DEF_SYSTEM_ID = 200;
const CAP_LIST_PROP_SID = 901; // system ID for CAPABILITY_LIST property def in tests
const CAP_DOMAIN_VALUE = 0xb001001; // matches makeDefRepo mock Map([[50, 0xb001001]])

function makeCapabilityBlob(domainValue: number): Uint8Array {
  const buf = new Uint8Array(8);
  const view = new DataView(buf.buffer);
  view.setUint32(0, 1, true);
  view.setUint32(4, domainValue >>> 0, true);
  return buf;
}

function makeExistingContainerMock() {
  return {
    systemId: 88,
    naturalId: 1,
    fileSystemId: FILE_ID,
    properties: new Map([
      [
        CAP_LIST_PROP_SID,
        {getPayloadCopy: () => makeCapabilityBlob(CAP_DOMAIN_VALUE)},
      ],
    ]),
  };
}

function makeDefinition(
  overrides: Partial<{
    containerTypesSystemIds: Set<number>;
    dataPortGroups: unknown[];
    staticControlPorts: unknown[];
    stackSize: number;
  }> = {},
) {
  return {
    systemId: MODULE_DEF_SYSTEM_ID,
    naturalId: 42,
    processorSystemId: 7,
    containerTypesSystemIds: overrides.containerTypesSystemIds ?? new Set([50]),
    dataPortGroups: overrides.dataPortGroups ?? [
      {
        portIoType: 'INPUT',
        staticPortDefinitions: [{naturalId: 1, name: 'in_0'}],
        maxAllowedPortCount: 4,
      },
    ],
    staticControlPorts: overrides.staticControlPorts ?? [
      {naturalId: 1, portName: 'ctrl_0'},
    ],
    dynamicIntents: [],
    stackSize: overrides.stackSize ?? 0,
  };
}

function makeDefRepo(definition = makeDefinition()) {
  return {
    findBySystemId: jest.fn().mockResolvedValue(definition),
    findByDefIdAndProcId: jest.fn().mockResolvedValue(definition),
    getParameterDefinitions: jest.fn().mockResolvedValue([]),
    getProcessorNaturalId: jest.fn().mockResolvedValue(2),
    getContainerTypeValues: jest
      .fn()
      .mockResolvedValue(new Map([[50, 0xb001001]])),
  } as unknown as ModuleDefinitionRepository;
}

function makeSubgraphRepo(): SubgraphRepository {
  return {
    findSubgraphs: jest.fn().mockImplementation((_fs: number, ids: number[]) =>
      Promise.resolve(
        batchOf(
          ENTITY_TYPE.Subgraph,
          ids.map(systemId => ({systemId})),
        ),
      ),
    ),
    createSubgraph: jest.fn().mockResolvedValue(undefined),
    getPropertyDefinitions: jest.fn().mockResolvedValue([]),
  };
}

function makeContainerRepo(): ContainerRepository {
  return {
    containerExists: jest.fn().mockResolvedValue(true),
    getContainerById: jest.fn().mockResolvedValue(null),
    createContainer: jest.fn().mockResolvedValue(undefined),
    getPropertyDefinitions: jest.fn().mockResolvedValue([
      new PropertyDefinition({
        systemId: 900,
        fileSystemId: FILE_ID,
        naturalId: 0x08_00_10_13,
        name: 'Stack Size',
        type: 'SPF',
        elementsStructure: '',
        maxSize: 4,
      }),
    ]),
    getPropertyDefinitionByPropertyId: jest
      .fn()
      .mockImplementation((_fileSystemId: number, naturalId: number) =>
        Promise.resolve(
          new PropertyDefinition({
            systemId: naturalId === 0x08_00_10_11 ? CAP_LIST_PROP_SID : 900,
            fileSystemId: FILE_ID,
            naturalId,
            name:
              naturalId === 0x08_00_10_11 ? 'Capability List' : 'Stack Size',
            type: 'SPF',
            elementsStructure: '',
            maxSize: naturalId === 0x08_00_10_11 ? 20 : 4,
          }),
        ),
      ),
    getPropertyData: jest.fn().mockResolvedValue(null),
    setPropertyData: jest.fn().mockResolvedValue(undefined),
  };
}

function makeSubsystemRepo(): SubsystemRepository {
  return {subsystemExists: jest.fn().mockResolvedValue(true)};
}

function makeModuleRepo(): ModuleRepository {
  return {
    findModuleForPatch: jest.fn(),
    renameModule: jest.fn(),
    changeContainer: jest.fn(),
    addDataPort: jest.fn(),
    removeDataPort: jest.fn(),
    addControlPort: jest.fn(),
    removeControlPort: jest.fn(),
    createModule: jest.fn().mockResolvedValue(undefined),
    createCkv: jest.fn(),
    addCkvPolicyParams: jest
      .fn()
      .mockImplementation(async (_m: unknown, ids: unknown) => ids),
  };
}

function makeUow(
  overrides: {
    defRepo?: ModuleDefinitionRepository;
    subgraphRepo?: SubgraphRepository;
    containerRepo?: ContainerRepository;
    subsystemRepo?: SubsystemRepository;
    moduleRepo?: ModuleRepository;
  } = {},
): UnitOfWork {
  const commitSpy = jest.fn().mockResolvedValue(undefined);
  const rollbackSpy = jest.fn().mockResolvedValue(undefined);
  return {
    startTransaction: jest.fn().mockResolvedValue(undefined),
    commit: commitSpy,
    rollback: rollbackSpy,
    isInTransaction: jest.fn().mockReturnValue(true),
    getWriteContext: jest.fn().mockReturnValue({
      session: {sessionId: 1, fileSystemId: FILE_ID, mode: 'DESIGNER'},
      groupId: GROUP_ID,
    }),
    setWriteContext: jest.fn(),
    applyCachedActions: jest.fn().mockResolvedValue(undefined),
    getSessionRepository: jest.fn(),
    getBulkImportRepository: jest.fn(),
    getProjectRepository: jest.fn(),
    getValidationPreferencesRepository: jest.fn(),
    getValidationQueryService: jest.fn(),
    getModuleRepository: jest
      .fn()
      .mockReturnValue(overrides.moduleRepo ?? makeModuleRepo()),
    getContainerRepository: jest
      .fn()
      .mockReturnValue(overrides.containerRepo ?? makeContainerRepo()),
    getModuleDefinitionRepository: jest
      .fn()
      .mockReturnValue(overrides.defRepo ?? makeDefRepo()),
    getDataLinkRepository: jest.fn(),
    getControlLinkRepository: jest.fn(),
    getSubgraphRepository: jest
      .fn()
      .mockReturnValue(overrides.subgraphRepo ?? makeSubgraphRepo()),
    getSubsystemRepository: jest
      .fn()
      .mockReturnValue(overrides.subsystemRepo ?? makeSubsystemRepo()),
  } as unknown as UnitOfWork;
}

let idSeq = 100;
function makeIdGen(): IdGenerationPort {
  return {getNextId: jest.fn().mockImplementation(() => idSeq++)};
}

function makeNaturalIdGen(): NaturalIdGenerationPort {
  const counters: Record<string, number> = {};
  return {
    registerBatch: jest.fn(),
    register: jest.fn(),
    getNextId: jest.fn().mockImplementation((_fileId: number, type: string) => {
      counters[type] = (counters[type] ?? 0) + 1;
      return counters[type];
    }),
    release: jest.fn(),
    getRange: jest.fn(),
    setVmid: jest.fn(),
    getVmid: jest.fn(),
  } as unknown as NaturalIdGenerationPort;
}

describe('CreateModuleHandler — Variant 1 (auto-create subgraph + container)', () => {
  beforeEach(() => {
    idSeq = 100;
  });

  it('calls createSubgraph, createContainer and createModule; returns groupId + moduleSystemId', async () => {
    const subgraphRepo = makeSubgraphRepo();
    const containerRepo = makeContainerRepo();
    const moduleRepo = makeModuleRepo();
    const uow = makeUow({subgraphRepo, containerRepo, moduleRepo});
    const handler = new CreateModuleHandler(
      uow,
      makeIdGen(),
      makeNaturalIdGen(),
    );

    const result = await handler.handle(
      new CreateModuleCommand(42, 1, null, null, null),
    );
    expect(result.groupId).toBe(GROUP_ID);
    expect(result.moduleSystemId).toBeGreaterThan(0);
    expect(subgraphRepo.createSubgraph).toHaveBeenCalledTimes(1);
    expect(containerRepo.createContainer).toHaveBeenCalledTimes(1);
    expect(moduleRepo.createModule).toHaveBeenCalledTimes(1);
    expect(uow.commit).toHaveBeenCalled();
    expect(uow.rollback).not.toHaveBeenCalled();
  });

  it('seeds stack size from definition into the auto-created container and skips setPropertyData', async () => {
    const containerRepo = makeContainerRepo();
    const definition = makeDefinition({stackSize: 4096});
    const uow = makeUow({containerRepo, defRepo: makeDefRepo(definition)});
    const handler = new CreateModuleHandler(
      uow,
      makeIdGen(),
      makeNaturalIdGen(),
    );

    await handler.handle(new CreateModuleCommand(42, 1, null, null, null));

    const createdContainer = (
      containerRepo.createContainer as ReturnType<typeof jest.fn>
    ).mock.calls[0][0];
    expect(createdContainer.properties.has(900)).toBe(true);
    expect(containerRepo.setPropertyData).not.toHaveBeenCalled();
  });

  it('calls setPropertyData to update stack size when adding to an existing container', async () => {
    const containerRepo = makeContainerRepo();
    (
      containerRepo.getContainerById as ReturnType<typeof jest.fn>
    ).mockResolvedValue(makeExistingContainerMock());
    const definition = makeDefinition({stackSize: 4096});
    const uow = makeUow({containerRepo, defRepo: makeDefRepo(definition)});
    const handler = new CreateModuleHandler(
      uow,
      makeIdGen(),
      makeNaturalIdGen(),
    );

    await handler.handle(new CreateModuleCommand(42, 1, null, 77, 88));

    expect(containerRepo.createContainer).not.toHaveBeenCalled();
    expect(containerRepo.setPropertyData).toHaveBeenCalledTimes(1);
  });

  it('uses first containerTypesSystemIds entry for the new container', async () => {
    const containerRepo = makeContainerRepo();
    const definition = makeDefinition({
      containerTypesSystemIds: new Set([77, 88]),
    });
    const defRepo = makeDefRepo(definition);
    const uow = makeUow({containerRepo, defRepo});
    const handler = new CreateModuleHandler(
      uow,
      makeIdGen(),
      makeNaturalIdGen(),
    );

    await handler.handle(new CreateModuleCommand(42, 1, null, null, null));

    expect(containerRepo.createContainer).toHaveBeenCalledTimes(1);
    expect(defRepo.getContainerTypeValues).toHaveBeenCalledWith([77]);
  });

  it('materialises static data ports from definition', async () => {
    const moduleRepo = makeModuleRepo();
    const uow = makeUow({moduleRepo});
    const handler = new CreateModuleHandler(
      uow,
      makeIdGen(),
      makeNaturalIdGen(),
    );

    await handler.handle(new CreateModuleCommand(42, 1, null, null, null));

    const module = (moduleRepo.createModule as ReturnType<typeof jest.fn>).mock
      .calls[0][0];
    expect(module.dataPorts).toHaveLength(1);
    expect(module.dataPorts[0].naturalId).toBe(1);
    expect(module.dataPorts[0].isStatic).toBe(true);
  });

  it('materialises static control ports from definition', async () => {
    const moduleRepo = makeModuleRepo();
    const uow = makeUow({moduleRepo});
    const handler = new CreateModuleHandler(
      uow,
      makeIdGen(),
      makeNaturalIdGen(),
    );

    await handler.handle(new CreateModuleCommand(42, 1, null, null, null));

    const module = (moduleRepo.createModule as ReturnType<typeof jest.fn>).mock
      .calls[0][0];
    expect(module.controlPorts).toHaveLength(1);
    expect(module.controlPorts[0].naturalId).toBe(1);
    expect(module.controlPorts[0].isStatic).toBe(true);
  });
});

describe('CreateModuleHandler — Variant 2 (provided subgraph, auto-create container)', () => {
  beforeEach(() => {
    idSeq = 100;
  });

  it('validates that the provided subgraph exists', async () => {
    const subgraphRepo = makeSubgraphRepo();
    (
      subgraphRepo.findSubgraphs as ReturnType<typeof jest.fn>
    ).mockResolvedValue(notFoundBatch(ENTITY_TYPE.Subgraph, 999));
    const uow = makeUow({subgraphRepo});
    const handler = new CreateModuleHandler(
      uow,
      makeIdGen(),
      makeNaturalIdGen(),
    );

    await expect(
      handler.handle(new CreateModuleCommand(42, 1, null, 999, null)),
    ).rejects.toThrow(ResourceNotFoundException);
    expect(uow.rollback).toHaveBeenCalled();
    expect(subgraphRepo.createSubgraph).not.toHaveBeenCalled();
  });

  it('does not call createSubgraph when subgraphSystemId is provided', async () => {
    const subgraphRepo = makeSubgraphRepo();
    const uow = makeUow({subgraphRepo});
    const handler = new CreateModuleHandler(
      uow,
      makeIdGen(),
      makeNaturalIdGen(),
    );

    await handler.handle(new CreateModuleCommand(42, 1, null, 77, null));

    expect(subgraphRepo.createSubgraph).not.toHaveBeenCalled();
  });
});

describe('CreateModuleHandler — Variant 3 (both provided)', () => {
  beforeEach(() => {
    idSeq = 100;
  });

  it('validates that the provided container exists', async () => {
    const containerRepo = makeContainerRepo();
    (
      containerRepo.containerExists as ReturnType<typeof jest.fn>
    ).mockResolvedValue(false);
    const uow = makeUow({containerRepo});
    const handler = new CreateModuleHandler(
      uow,
      makeIdGen(),
      makeNaturalIdGen(),
    );

    await expect(
      handler.handle(new CreateModuleCommand(42, 1, null, 77, 88)),
    ).rejects.toThrow(ResourceNotFoundException);
    expect(uow.rollback).toHaveBeenCalled();
    expect(containerRepo.createContainer).not.toHaveBeenCalled();
  });
});

describe('CreateModuleHandler — failure paths', () => {
  beforeEach(() => {
    idSeq = 100;
  });

  it('throws ResourceNotFoundException when definition not found', async () => {
    const defRepo = makeDefRepo();
    (
      defRepo.findByDefIdAndProcId as ReturnType<typeof jest.fn>
    ).mockResolvedValue(null);
    const uow = makeUow({defRepo});
    const handler = new CreateModuleHandler(
      uow,
      makeIdGen(),
      makeNaturalIdGen(),
    );

    await expect(
      handler.handle(new CreateModuleCommand(99, 1, null, null, null)),
    ).rejects.toThrow(ResourceNotFoundException);
    expect(uow.rollback).toHaveBeenCalled();
  });

  it('throws ResourceNotFoundException when parentId subsystem not found', async () => {
    const subsystemRepo = makeSubsystemRepo();
    (
      subsystemRepo.subsystemExists as ReturnType<typeof jest.fn>
    ).mockResolvedValue(false);
    const uow = makeUow({subsystemRepo});
    const handler = new CreateModuleHandler(
      uow,
      makeIdGen(),
      makeNaturalIdGen(),
    );

    await expect(
      handler.handle(new CreateModuleCommand(42, 1, 555, null, null)),
    ).rejects.toThrow(ResourceNotFoundException);
    expect(uow.rollback).toHaveBeenCalled();
  });

  it('rolls back and rethrows on unexpected error from createModule', async () => {
    const moduleRepo = makeModuleRepo();
    (moduleRepo.createModule as ReturnType<typeof jest.fn>).mockRejectedValue(
      new Error('DB error'),
    );
    const uow = makeUow({moduleRepo});
    const handler = new CreateModuleHandler(
      uow,
      makeIdGen(),
      makeNaturalIdGen(),
    );

    await expect(
      handler.handle(new CreateModuleCommand(42, 1, null, null, null)),
    ).rejects.toThrow('DB error');
    expect(uow.rollback).toHaveBeenCalled();
    expect(uow.commit).not.toHaveBeenCalled();
  });
});

describe('CreateModuleHandler — container stack size (Step 4.5)', () => {
  beforeEach(() => {
    idSeq = 100;
  });

  it('bakes definition.stackSize into the new container via createContainer, skips setPropertyData', async () => {
    const containerRepo = makeContainerRepo();
    const definition = makeDefinition({stackSize: 8192});
    const uow = makeUow({containerRepo, defRepo: makeDefRepo(definition)});
    const handler = new CreateModuleHandler(
      uow,
      makeIdGen(),
      makeNaturalIdGen(),
    );

    await handler.handle(new CreateModuleCommand(42, 1, null, null, null));

    expect(containerRepo.createContainer).toHaveBeenCalledTimes(1);
    const created = (
      containerRepo.createContainer as ReturnType<typeof jest.fn>
    ).mock.calls[0][0];
    const stackSizeProp = created.properties.get(900);
    expect(stackSizeProp).toBeDefined();
    expect(
      new DataView(stackSizeProp!.getPayloadCopy()!.buffer).getUint32(0, true),
    ).toBe(8192);
    expect(containerRepo.setPropertyData).not.toHaveBeenCalled();
  });

  it('does not call setPropertyData for new container when definition.stackSize is 0', async () => {
    const containerRepo = makeContainerRepo();
    const uow = makeUow({containerRepo});
    const handler = new CreateModuleHandler(
      uow,
      makeIdGen(),
      makeNaturalIdGen(),
    );

    await handler.handle(new CreateModuleCommand(42, 1, null, null, null));

    expect(containerRepo.setPropertyData).not.toHaveBeenCalled();
  });

  it('updates existing container stack size when definition.stackSize exceeds it', async () => {
    const existingStackSizeBuf = new Uint8Array(4);
    new DataView(existingStackSizeBuf.buffer).setUint32(0, 4096, true);

    const containerRepo = makeContainerRepo();
    (
      containerRepo.getContainerById as ReturnType<typeof jest.fn>
    ).mockResolvedValue(makeExistingContainerMock());
    (
      containerRepo.getPropertyData as ReturnType<typeof jest.fn>
    ).mockResolvedValue(existingStackSizeBuf);

    const definition = makeDefinition({stackSize: 8192});
    const uow = makeUow({containerRepo, defRepo: makeDefRepo(definition)});
    const handler = new CreateModuleHandler(
      uow,
      makeIdGen(),
      makeNaturalIdGen(),
    );

    await handler.handle(new CreateModuleCommand(42, 1, null, 77, 88));

    expect(containerRepo.setPropertyData).toHaveBeenCalledTimes(1);
    const [, , encoded] = (
      containerRepo.setPropertyData as ReturnType<typeof jest.fn>
    ).mock.calls[0];
    expect(
      new DataView((encoded as Uint8Array).buffer).getUint32(0, true),
    ).toBe(8192);
  });

  it('does not update existing container stack size when definition.stackSize does not exceed it', async () => {
    const existingStackSizeBuf = new Uint8Array(4);
    new DataView(existingStackSizeBuf.buffer).setUint32(0, 16384, true);

    const containerRepo = makeContainerRepo();
    (
      containerRepo.getContainerById as ReturnType<typeof jest.fn>
    ).mockResolvedValue(makeExistingContainerMock());
    (
      containerRepo.getPropertyData as ReturnType<typeof jest.fn>
    ).mockResolvedValue(existingStackSizeBuf);

    const definition = makeDefinition({stackSize: 8192});
    const uow = makeUow({containerRepo, defRepo: makeDefRepo(definition)});
    const handler = new CreateModuleHandler(
      uow,
      makeIdGen(),
      makeNaturalIdGen(),
    );

    await handler.handle(new CreateModuleCommand(42, 1, null, 77, 88));

    expect(containerRepo.setPropertyData).not.toHaveBeenCalled();
  });
});

describe('CreateModuleHandler — zero-CKV seeding (Step 10, REQ-POL-CKV-08)', () => {
  beforeEach(() => {
    idSeq = 100;
  });

  it('creates a zero-CKV when calibration params are present', async () => {
    const moduleRepo = makeModuleRepo();
    const defRepo = {
      ...makeDefRepo(),
      getParameterDefinitions: jest.fn().mockResolvedValue([
        {
          systemId: 500,
          elementsStructure: JSON.stringify([
            {
              elementType: 'ConfigElement',
              name: 'v',
              dataType: 'UInt32',
              defaultValue: '0',
            },
          ]),
          toolPolicy: TOOL_POLICY.Calibration,
        },
      ]),
    } as unknown as ModuleDefinitionRepository;
    const uow = makeUow({moduleRepo, defRepo});
    const handler = new CreateModuleHandler(
      uow,
      makeIdGen(),
      makeNaturalIdGen(),
    );

    const {moduleSystemId} = await handler.handle(
      new CreateModuleCommand(42, 1, null, null, null),
    );

    expect(moduleRepo.addCkvPolicyParams).toHaveBeenCalledWith(
      moduleSystemId,
      [500],
    );
    expect(moduleRepo.createCkv).toHaveBeenCalledTimes(1);
    const [kvData] = (moduleRepo.createCkv as ReturnType<typeof jest.fn>).mock
      .calls[0];
    expect(
      kvData.parameterPayloads.map(
        (p: {paramDefintionSystemId: number}) => p.paramDefintionSystemId,
      ),
    ).toEqual([500]);
  });

  it('still creates a zero-CKV (empty params) when no calibration params are present', async () => {
    const moduleRepo = makeModuleRepo();
    const uow = makeUow({moduleRepo});
    const handler = new CreateModuleHandler(
      uow,
      makeIdGen(),
      makeNaturalIdGen(),
    );

    await handler.handle(new CreateModuleCommand(42, 1, null, null, null));

    expect(moduleRepo.createCkv).toHaveBeenCalledTimes(1);
    const [kvData] = (moduleRepo.createCkv as ReturnType<typeof jest.fn>).mock
      .calls[0];
    expect(kvData.parameterPayloads).toHaveLength(0);
    expect(moduleRepo.addCkvPolicyParams).toHaveBeenCalledWith(
      expect.any(Number),
      [],
    );
  });
});

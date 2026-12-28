/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {describe, expect, it, jest} from '@jest/globals';
import {DomainRuleViolationException} from '../../../../../../src/application/shared/exceptions/domain-rule-violation.exception.js';
import type {UnitOfWork} from '../../../../../../src/application/ports/persistence/unit-of-work.js';
import {SubgraphDeletionService} from '../../../../../../src/application/usecase-designer/subgraph/delete/subgraph-deletion.service.js';
import {ENTITY_TYPE} from '../../../../../../src/shared/entity-type.js';
import {batchOf} from '../../../../../helpers/index.js';

const FILE_ID = 7;
const SG_A = 300;
const SG_B = 301;
const SG_EMPTY = 302;

type ModuleSeed = {
  systemId: number;
  subgraphSystemId: number;
  containerSystemId: number;
};

/**
 * Repositories behind a real ModuleDeletionService. Modules keep state, so
 * the container and subgraph steps see the modules already deleted.
 */
function createFixture(options: {
  modules: ModuleSeed[];
  importedSubgraphSystemIds?: number[];
  dataLinksByModule?: Record<number, number[]>;
}) {
  const modules = new Map(
    options.modules.map(seed => [
      seed.systemId,
      {...seed, definitionSystemId: 10},
    ]),
  );
  const live = () => [...modules.values()];
  const imported = new Set(options.importedSubgraphSystemIds ?? []);

  const moduleRepository = {
    findModuleById: jest.fn((systemId: number) =>
      Promise.resolve(modules.get(systemId) ?? null),
    ),
    findModulesBySubgraphIds: jest.fn((subgraphSystemIds: readonly number[]) =>
      Promise.resolve(
        live().filter(module =>
          subgraphSystemIds.includes(module.subgraphSystemId),
        ),
      ),
    ),
    findModulesByContainerId: jest.fn((containerSystemId: number) =>
      Promise.resolve(
        live().filter(module => module.containerSystemId === containerSystemId),
      ),
    ),
    getModulesWithStackSizeByContainer: jest.fn((containerSystemId: number) =>
      Promise.resolve(
        live()
          .filter(module => module.containerSystemId === containerSystemId)
          .map(module => ({moduleSystemId: module.systemId, stackSize: 8})),
      ),
    ),
    deleteModule: jest.fn((systemId: number) => {
      modules.delete(systemId);
      return Promise.resolve();
    }),
  };
  const containerRepository = {
    deleteContainer: jest.fn(),
    setPropertyData: jest.fn(),
    getPropertyDefinitionByPropertyId: jest
      .fn()
      .mockResolvedValue({systemId: 900}),
  };
  const subgraphRepository = {
    findSubgraphAggregates: jest.fn(
      (_fileSystemId: number, subgraphSystemIds: readonly number[]) =>
        Promise.resolve(
          batchOf(
            ENTITY_TYPE.Subgraph,
            subgraphSystemIds.map(systemId => ({
              systemId,
              naturalId: systemId,
              name: `sg-${systemId}`,
              isImported: imported.has(systemId),
              fileSystemId: FILE_ID,
              properties: [],
            })),
          ),
        ),
    ),
    deleteSubgraph: jest.fn(),
  };
  const dataLinkRepository = {
    findLinksConnectedToModule: jest.fn((moduleSystemId: number) =>
      Promise.resolve(
        (options.dataLinksByModule?.[moduleSystemId] ?? []).map(systemId => ({
          systemId,
          subsystemDataLinks: [],
        })),
      ),
    ),
    findUnresolvedSubsystemLinksFromModule: jest.fn().mockResolvedValue([]),
    getAllLinks: jest
      .fn()
      .mockResolvedValue({dataLinks: [], unresolvedSubsystemDataLinks: []}),
    deleteAggregate: jest.fn(),
    deleteSubsystemDataLinks: jest.fn(),
  };
  const controlLinkRepository = {
    findLinksConnectedToModule: jest.fn().mockResolvedValue([]),
    findUnresolvedSubsystemLinksFromModule: jest.fn().mockResolvedValue([]),
    getAllLinks: jest.fn().mockResolvedValue({
      controlLinks: [],
      unresolvedSubsystemControlLinks: [],
    }),
    deleteAggregate: jest.fn(),
    deleteSubsystemControlLinks: jest.fn(),
  };
  const subsystemRepository = {
    hasSubsystems: jest.fn().mockResolvedValue(false),
    clearControlPortIntents: jest.fn(),
    getAllNodesWithParents: jest.fn().mockResolvedValue([]),
  };
  const usecaseRepository = {
    removeSubgraphReferences: jest
      .fn()
      .mockResolvedValue({affectedUseCaseSystemIds: []}),
  };
  const uow = {
    getModuleRepository: () => moduleRepository,
    getContainerRepository: () => containerRepository,
    getSubgraphRepository: () => subgraphRepository,
    getDataLinkRepository: () => dataLinkRepository,
    getControlLinkRepository: () => controlLinkRepository,
    getSubsystemRepository: () => subsystemRepository,
    getUsecaseRepository: () => usecaseRepository,
  } as unknown as UnitOfWork;

  return {
    service: new SubgraphDeletionService(uow),
    moduleRepository,
    containerRepository,
    subgraphRepository,
    dataLinkRepository,
    usecaseRepository,
  };
}

describe('SubgraphDeletionService', () => {
  it('deletes every module of each subgraph once with Delete Module in full mode and returns the results in deletion order', async () => {
    const fixture = createFixture({
      modules: [
        {systemId: 11, subgraphSystemId: SG_A, containerSystemId: 200},
        {systemId: 12, subgraphSystemId: SG_A, containerSystemId: 200},
        {systemId: 21, subgraphSystemId: SG_B, containerSystemId: 201},
      ],
      dataLinksByModule: {11: [40]},
    });

    const result = await fixture.service.deleteSubgraphs(
      [SG_A, SG_B, SG_A],
      FILE_ID,
    );

    expect(fixture.moduleRepository.deleteModule.mock.calls).toEqual([
      [11, FILE_ID],
      [12, FILE_ID],
      [21, FILE_ID],
    ]);
    // Full mode deletes a connected link as a whole aggregate.
    expect(fixture.dataLinkRepository.deleteAggregate).toHaveBeenCalledWith(
      40,
      FILE_ID,
    );
    expect(fixture.subgraphRepository.deleteSubgraph.mock.calls).toEqual([
      [SG_A, FILE_ID],
      [SG_B, FILE_ID],
    ]);
    expect(
      result.moduleResults.map(module => ({
        spfModules: module.deleted.spfModules,
        subgraphs: module.deleted.subgraphs,
        containers: module.deleted.containers,
        updatedContainers: module.updated.containers,
      })),
    ).toEqual([
      {
        spfModules: [{systemId: '11'}],
        subgraphs: [],
        containers: [],
        updatedContainers: [{systemId: '200', stackSize: 8}],
      },
      {
        spfModules: [{systemId: '12'}],
        subgraphs: [{systemId: String(SG_A)}],
        containers: [{systemId: '200'}],
        updatedContainers: [],
      },
      {
        spfModules: [{systemId: '21'}],
        subgraphs: [{systemId: String(SG_B)}],
        containers: [{systemId: '201'}],
        updatedContainers: [],
      },
    ]);
    expect(result.emptySubgraphSystemIds).toEqual([]);
  });

  it('deletes a subgraph without modules directly', async () => {
    const fixture = createFixture({modules: []});

    const result = await fixture.service.deleteSubgraphs([SG_EMPTY], FILE_ID);

    expect(fixture.subgraphRepository.deleteSubgraph).toHaveBeenCalledWith(
      SG_EMPTY,
      FILE_ID,
    );
    expect(
      fixture.usecaseRepository.removeSubgraphReferences,
    ).toHaveBeenCalledWith(SG_EMPTY, FILE_ID);
    expect(fixture.moduleRepository.deleteModule).not.toHaveBeenCalled();
    expect(result).toEqual({
      moduleResults: [],
      emptySubgraphSystemIds: [SG_EMPTY],
    });
  });

  it('deletes the modules of an imported subgraph that the caller allows', async () => {
    const fixture = createFixture({
      modules: [{systemId: 11, subgraphSystemId: SG_A, containerSystemId: 200}],
      importedSubgraphSystemIds: [SG_A],
    });

    const result = await fixture.service.deleteSubgraphs(
      [SG_A],
      FILE_ID,
      new Set([SG_A]),
    );

    expect(fixture.moduleRepository.deleteModule).toHaveBeenCalledWith(
      11,
      FILE_ID,
    );
    expect(result.moduleResults[0].deleted.subgraphs).toEqual([
      {systemId: String(SG_A)},
    ]);
  });

  it('rejects a module of an imported subgraph that the caller does not allow, as Delete Module does', async () => {
    const fixture = createFixture({
      modules: [
        {systemId: 11, subgraphSystemId: SG_A, containerSystemId: 200},
        {systemId: 21, subgraphSystemId: SG_B, containerSystemId: 201},
      ],
      importedSubgraphSystemIds: [SG_A, SG_B],
    });

    const deletion = fixture.service.deleteSubgraphs(
      [SG_A, SG_B],
      FILE_ID,
      new Set([SG_A]),
    );

    await expect(deletion).rejects.toBeInstanceOf(DomainRuleViolationException);
    await expect(deletion).rejects.toMatchObject({
      issues: [expect.objectContaining({code: 'ARC-MOD-SUBGRAPH-IMPORTED'})],
    });
    expect(fixture.moduleRepository.deleteModule.mock.calls).toEqual([
      [11, FILE_ID],
    ]);
  });
});

/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {describe, expect, it, jest} from '@jest/globals';
import type {UnitOfWork} from '../../../../../../src/application/ports/persistence/unit-of-work.js';
import type {IdGenerationPort} from '../../../../../../src/application/ports/id-generation/id-generation.port.js';
import {NaturalIdRegistry} from '../../../../../../src/application/services/natural-id-generator/natural-id.registry.js';
import {UpdateSubgraphContainerIdHandler} from '../../../../../../src/application/usecase-designer/subgraph/update-container-id/update-subgraph-container-id.handler.js';
import {UpdateSubgraphContainerIdCommand} from '../../../../../../src/application/usecase-designer/subgraph/update-container-id/update-subgraph-container-id.command.js';
import {Container} from '../../../../../../src/domain/entities/usecase-data/container/container.js';
import {ContainerPropertyValue} from '../../../../../../src/domain/entities/usecase-data/container/value-objects/container-property.js';
import {NaturalIdType} from '../../../../../../src/domain/services/natural-id-generator/natural-id-type.js';
import {CONTAINER_PROP_ID_CAPABILITY_LIST} from '../../../../../../src/domain/entities/definitions/container/container-property-ids.js';

const fileId = 11;
const subgraphId = 22;
const sourceId = 0xe0000001;
const destinationId = 0xe0000002;
const capabilityProperty = 71;
const domainProperty = 72;
const stackProperty = 73;

function setProperty(container: Container, id: number, ...bytes: number[]) {
  container.properties.set(
    id,
    new ContainerPropertyValue(id, Uint8Array.of(...bytes)),
  );
}

function setup() {
  const source = new Container(1, sourceId, fileId);
  setProperty(source, capabilityProperty, 1, 0, 0, 0, 2, 0, 0, 0);
  setProperty(source, domainProperty, 3, 0, 0, 0);
  setProperty(source, stackProperty, 0, 16, 0, 0);
  const destination = new Container(2, destinationId, fileId);
  setProperty(destination, capabilityProperty, 1, 0, 0, 0, 2, 0, 0, 0);
  setProperty(destination, domainProperty, 3, 0, 0, 0);
  setProperty(destination, stackProperty, 0, 32, 0, 0);
  const findSubgraphs = jest.fn(async () => ({
    entityType: 'Subgraph',
    items: [
      {
        systemId: subgraphId,
        name: 'Test Subgraph',
        naturalId: 0xb0000001,
      },
    ],
    failed: [],
  }));
  const findContainerByNaturalId = jest.fn(
    async (id: number): Promise<Container | null> =>
      id === sourceId ? source : null,
  );
  const createContainer = jest.fn(async (_container: Container) => {});
  const getPropertyDefinitionByPropertyId = jest.fn(
    async (_fileId: number, propertyId: number) => ({
      systemId:
        propertyId === CONTAINER_PROP_ID_CAPABILITY_LIST
          ? capabilityProperty
          : domainProperty,
    }),
  );
  const findModulesBySubgraphIds = jest.fn(async () => [
    {systemId: 3, containerSystemId: source.systemId},
    {systemId: 4, containerSystemId: source.systemId},
    {systemId: 5, containerSystemId: 99},
  ]);
  const changeContainer = jest.fn(
    async (_moduleId: number, _containerId: number) => {},
  );
  const startTransaction = jest.fn(async () => {});
  const commit = jest.fn(async () => {});
  const rollback = jest.fn(async () => {});
  const uow = {
    getWriteContext: () => ({
      session: {fileSystemId: fileId},
      groupId: 'command-group',
    }),
    getSubgraphRepository: () => ({findSubgraphs}),
    getContainerRepository: () => ({
      findContainerByNaturalId,
      createContainer,
      getPropertyDefinitionByPropertyId,
    }),
    getModuleRepository: () => ({findModulesBySubgraphIds, changeContainer}),
    startTransaction,
    commit,
    rollback,
    isInTransaction: () => true,
  } as unknown as UnitOfWork;
  const registry = new NaturalIdRegistry({load: async () => []});
  const idGeneration = {getNextId: async () => 50} as IdGenerationPort;
  const handler = new UpdateSubgraphContainerIdHandler(
    uow,
    idGeneration,
    registry,
  );
  const run = (newId = destinationId) =>
    handler.handle(
      new UpdateSubgraphContainerIdCommand(subgraphId, sourceId, newId),
    );
  const reuseDestination = () =>
    findContainerByNaturalId.mockImplementation(async id =>
      id === sourceId ? source : destination,
    );
  return {
    source,
    destination,
    registry,
    run,
    reuseDestination,
    findSubgraphs,
    findContainerByNaturalId,
    findModulesBySubgraphIds,
    createContainer,
    changeContainer,
    startTransaction,
    commit,
    rollback,
  };
}

describe('UpdateSubgraphContainerIdHandler', () => {
  it('copies all properties and moves only the selected source modules', async () => {
    const test = setup();
    await test.run();
    expect(test.findModulesBySubgraphIds).toHaveBeenCalledWith(
      [subgraphId],
      fileId,
    );
    const [[copy]] = test.createContainer.mock.calls;
    expect(copy.naturalId).toBe(destinationId);
    expect(copy.systemId).toBe(50);
    expect(copy.properties).toEqual(test.source.properties);
    expect(test.changeContainer.mock.calls).toEqual([
      [3, 50],
      [4, 50],
    ]);
    expect(test.commit).toHaveBeenCalledTimes(1);
    expect(
      test.registry.register(fileId, {
        type: NaturalIdType.CONTAINER,
        naturalId: destinationId,
      }),
    ).toBe(false);
  });

  it('merges into a compatible destination without overwriting its stack size', async () => {
    const test = setup();
    test.reuseDestination();
    await test.run();
    expect(test.createContainer).not.toHaveBeenCalled();
    expect(test.changeContainer.mock.calls).toEqual([
      [3, 2],
      [4, 2],
    ]);
    expect(
      test.destination.properties.get(stackProperty)?.getPayloadCopy(),
    ).toEqual(Uint8Array.of(0, 32, 0, 0));
  });

  it.each([
    [capabilityProperty, 'capability list'],
    [domainProperty, 'processing domain'],
  ] as const)(
    'rejects a mismatch in property %i before staging writes',
    async (propertyId, reason) => {
      const test = setup();
      test.reuseDestination();
      setProperty(test.destination, propertyId, 9, 0, 0, 0);
      await expect(test.run()).rejects.toMatchObject({
        errorCode: 'DOMAIN_RULE_VIOLATION',
        message: expect.stringContaining(reason),
      });
      expect(test.changeContainer).not.toHaveBeenCalled();
      expect(test.rollback).toHaveBeenCalledTimes(1);
    },
  );

  it('skips an absent capability and treats an absent domain as zero', async () => {
    const test = setup();
    test.reuseDestination();
    test.destination.properties.delete(capabilityProperty);
    test.destination.properties.delete(domainProperty);
    setProperty(test.source, domainProperty, 0, 0, 0, 0);
    await expect(test.run()).resolves.toBeUndefined();
    expect(test.changeContainer).toHaveBeenCalledTimes(2);
  });

  it('returns on equal IDs only after validating the source assignment', async () => {
    const test = setup();
    await expect(test.run(sourceId)).resolves.toBeUndefined();
    expect(test.createContainer).not.toHaveBeenCalled();
    expect(test.changeContainer).not.toHaveBeenCalled();
    expect(test.commit).toHaveBeenCalledTimes(1);
  });

  it('rejects an out-of-range new ID before starting a transaction', async () => {
    const newOutOfRange = setup();
    await expect(newOutOfRange.run(1)).rejects.toThrow(
      'New container ID must be between',
    );
    expect(newOutOfRange.startTransaction).not.toHaveBeenCalled();
  });

  it('rejects a missing subgraph', async () => {
    const missingSubgraph = setup();
    missingSubgraph.findSubgraphs.mockResolvedValueOnce({
      entityType: 'Subgraph',
      items: [],
      failed: [],
    });
    await expect(missingSubgraph.run()).rejects.toThrow('Could not load');
  });

  it('uses EntityNamer when the old container is missing', async () => {
    const test = setup();
    test.findContainerByNaturalId.mockResolvedValueOnce(null);
    await expect(test.run()).rejects.toThrow(
      "Container 0xE0000001 is not assigned to any module in Subgraph 'Test Subgraph' (0xB0000001).",
    );
  });

  it('rejects a competing claim without releasing it', async () => {
    const test = setup();
    test.registry.register(fileId, {
      type: NaturalIdType.CONTAINER,
      naturalId: destinationId,
    });
    await expect(test.run()).rejects.toMatchObject({errorCode: 'CONFLICT'});
    expect(test.findContainerByNaturalId).toHaveBeenCalledTimes(2);
    expect(
      test.registry.register(fileId, {
        type: NaturalIdType.CONTAINER,
        naturalId: destinationId,
      }),
    ).toBe(false);
  });

  it('rolls back a partial move and frees the claimed ID for retry', async () => {
    const test = setup();
    test.changeContainer
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('reassignment failed'));
    await expect(test.run()).rejects.toThrow('reassignment failed');
    expect(test.rollback).toHaveBeenCalledTimes(1);
    expect(test.commit).not.toHaveBeenCalled();
    await expect(test.run()).resolves.toBeUndefined();
  });
});

/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */
import {
  describe,
  it,
  expect,
  beforeAll,
  afterAll,
  beforeEach,
} from '@jest/globals';
import type {DataSource, EntityManager} from 'typeorm';
import {
  ControlPort,
  INSERT_FAILURE_PART,
  INSERT_FAILURE_REASON,
  Subsystem,
  type IdGenerationPort,
} from '@arc/core';
import {
  setupIntegrationTest,
  teardownIntegrationTest,
  setupEachTest,
  getTestDataSource,
} from '../helpers/test-database-setup.js';
import {SubsystemInserter} from '../../../src/persistence-typeorm-sqllite/repositories/bulk-import/subsystem/subsystem.inserter.js';

const FILE_ID = 100;
const KEY_SYSTEM_ID = 700;

async function createFkDependencies(manager: EntityManager): Promise<void> {
  await manager.insert('Project', {
    systemId: 1,
    name: 'P',
    description: '',
    type: 'Offline',
    version: 1,
  });
  await manager.insert('ArcDbFile', {
    systemId: FILE_ID,
    projectSystemId: 1,
    fileName: 'test.awsp',
    description: '',
    metadata: '{}',
    isTarget: 0,
    lastReservedId: 0,
    version: 1,
  });
  await manager.insert('KeyDefinition', {
    systemId: KEY_SYSTEM_ID,
    fileSystemId: FILE_ID,
    naturalId: 0xab000000,
    name: 'GraphKey',
    version: 1,
  });
}

function buildSubsystem(
  systemId: number,
  name: string,
  subsystemId: number,
  filteredKeySystemIds: number[] = [],
  parentSystemId: number | null = null,
): Subsystem {
  return new Subsystem({
    systemId,
    fileSystemId: FILE_ID,
    parentSystemId,
    name,
    naturalId: subsystemId,
    filteredKeySystemIds,
    dataPorts: [],
    controlPorts: [],
  });
}

describe('SubsystemInserter', () => {
  let dataSource: DataSource;
  let manager: EntityManager;
  let idGeneration: IdGenerationPort;

  beforeAll(setupIntegrationTest);
  afterAll(teardownIntegrationTest);
  beforeEach(async () => {
    await setupEachTest();
    dataSource = getTestDataSource();
    manager = dataSource.manager;
    await createFkDependencies(manager);
    let nextGeneratedId = 8000;
    idGeneration = {
      getNextId: async fileSystemId => {
        expect(fileSystemId).toBe(FILE_ID);
        return ++nextGeneratedId;
      },
      reserveBlock: async () => nextGeneratedId,
      persistLastUsedId: async () => undefined,
    };
  });

  it('reports the refused subsystem row first when a control port was refused too', async () => {
    const port = (naturalId: number): ControlPort =>
      new ControlPort({
        systemId: 2101,
        naturalId,
        isStatic: false,
        nodeSystemId: 210,
        intentSystemIds: [],
      });
    // The second port reuses the first one's systemId, so the DB refuses
    // it; the subsystem has no name, so the DB refuses the subsystem row.
    const s = new Subsystem({
      systemId: 210,
      fileSystemId: FILE_ID,
      parentSystemId: null,
      name: null as unknown as string,
      naturalId: 0xf0100010,
      filteredKeySystemIds: [],
      dataPorts: [],
      controlPorts: [port(1), port(2)],
    });
    const inserter = new SubsystemInserter(manager, idGeneration);

    const result = await inserter.insert([s]);

    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('expected failure');
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0].parentSaved).toBe(false);
    expect(result.errors[0].failures).toHaveLength(2);
    expect(result.errors[0].failures[0]).toMatchObject({
      reason: INSERT_FAILURE_REASON.INVALID_VALUE,
    });
    expect(result.errors[0].failures[0].part).toBeUndefined();
    expect(result.errors[0].failures[1]).toMatchObject({
      part: INSERT_FAILURE_PART.CONTROL_PORT,
      reason: INSERT_FAILURE_REASON.DUPLICATE,
    });
  });

  it('should insert a subsystem with real name and subsystemId', async () => {
    const s = buildSubsystem(200, 'StreamRx_ULL', 0xf0100001);
    const inserter = new SubsystemInserter(manager, idGeneration);
    const result = await inserter.insert([s]);
    expect(result.ok).toBe(true);
    const rows = await dataSource.query(
      `SELECT name, subsystem_id FROM subsystems WHERE system_id = ?`,
      [200],
    );
    expect(rows[0].name).toBe('StreamRx_ULL');
    expect(rows[0].subsystem_id).toBe(0xf0100001);
  });

  it('should insert filteredKeys join rows', async () => {
    const s = buildSubsystem(201, 'S', 0xf0100002, [KEY_SYSTEM_ID]);
    const inserter = new SubsystemInserter(manager, idGeneration);
    await inserter.insert([s]);
    const rows = await dataSource.query(
      `SELECT * FROM subsystem_filtered_keys_key_definition WHERE subsystems_system_id = ?`,
      [201],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].system_id).toBe(8001);
    expect(rows[0].key_definition_system_id).toBe(KEY_SYSTEM_ID);
  });

  it('ignores duplicate filtered-key links', async () => {
    const subsystem = buildSubsystem(204, 'S', 0xf0100005, [
      KEY_SYSTEM_ID,
      KEY_SYSTEM_ID,
    ]);
    const inserter = new SubsystemInserter(manager, idGeneration);

    const result = await inserter.insert([subsystem]);

    expect(result.ok).toBe(true);
    expect(
      await dataSource.query(
        `SELECT * FROM subsystem_filtered_keys_key_definition WHERE subsystems_system_id = ?`,
        [204],
      ),
    ).toHaveLength(1);
  });

  it('should insert child subsystem with parentId set', async () => {
    const parent = buildSubsystem(202, 'Parent', 0xf0100003);
    const child = buildSubsystem(203, 'Child', 0xf0100004, [], 202);
    const inserter = new SubsystemInserter(manager, idGeneration);
    await inserter.insert([parent, child]);
    const rows = await dataSource.query(
      `SELECT parent_id FROM nodes WHERE system_id = ?`,
      [203],
    );
    expect(rows[0].parent_id).toBe(202);
  });

  it('should insert a subsystem with empty name and zero subsystemId', async () => {
    const s = buildSubsystem(210, '', 0);
    const inserter = new SubsystemInserter(manager, idGeneration);
    await inserter.insert([s]);
    const rows = await dataSource.query(
      `SELECT name, subsystem_id FROM subsystems WHERE system_id = ?`,
      [210],
    );
    expect(rows[0].name).toBe('');
    expect(rows[0].subsystem_id).toBe(0);
  });
});

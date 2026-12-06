/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {DataSource} from 'typeorm';
import {
  CHANGE_OPERATION,
  CHANGE_STATUS,
  ENTITY_TYPE,
  FAILED_ENTITY_REASON,
  SOURCE,
} from '@arc/core';
import {
  setupIntegrationTest,
  teardownIntegrationTest,
  setupEachTest,
  getTestDataSource,
  getTestRepository,
} from '../../helpers/test-database-setup.js';
import {DbNodeQueryService} from '../../../../src/persistence-typeorm-sqllite/queries/node/db-node-query-service.js';
import {EditActionsQueryService} from '../../../../src/persistence-typeorm-sqllite/queries/edit-session/edit-actions-query-service.js';
import {ENTITY_NAMES} from '../../../../src/persistence-typeorm-sqllite/entity-schema/entity-table-names.js';
import type {EntityName} from '../../../../src/persistence-typeorm-sqllite/entity-schema/entity-table-names.js';
import {EditActionSchema} from '../../../../src/persistence-typeorm-sqllite/entity-schema/edit-session/edit-action.schema.js';
import {ProjectSchema} from '../../../../src/persistence-typeorm-sqllite/entity-schema/project-data/project.schema.js';
import {ArcDbFileSchema} from '../../../../src/persistence-typeorm-sqllite/entity-schema/project-data/arc-db-file.schema.js';
import {
  ProjectSessionSchema,
  SESSION_MODE,
  SESSION_STATUS,
} from '../../../../src/persistence-typeorm-sqllite/entity-schema/edit-session/project-session.schema.js';
import {
  describe,
  it,
  expect,
  beforeAll,
  afterAll,
  beforeEach,
} from '@jest/globals';

const FILE_ID = 100;
const MODULE_ID = 50;
const DEF_ID = 200;
const CONTAINER_ID = 300;
const SUBGRAPH_ID = 400;
const SUBSYSTEM_ID = 800;
const SUBSYSTEM_NATURAL_ID = 0xf0100001;

async function seedProjectAndFile(): Promise<void> {
  await getTestRepository(ProjectSchema).save({
    systemId: 1,
    name: 'P',
    description: '',
    type: 'Offline',
  });
  await getTestRepository(ArcDbFileSchema).save({
    systemId: FILE_ID,
    projectSystemId: 1,
    fileName: 'f.acdb',
    description: '',
    metadata: '{}',
    isTarget: true,
    lastReservedId: 0,
  });
}

async function seedSession(): Promise<number> {
  const row = await getTestRepository(ProjectSessionSchema).save({
    fileSystemId: FILE_ID,
    userId: 'u',
    clientId: 'c',
    sessionMode: SESSION_MODE.Designer,
    status: SESSION_STATUS.Active,
    endedAt: null,
  });
  return row.sessionId;
}

async function seedModule(ds: DataSource): Promise<void> {
  await ds.query(
    `INSERT OR IGNORE INTO processor_definitions (system_id, processor_definition_id, name, file_system_id) VALUES (1, 1, 'proc', ${FILE_ID})`,
  );
  await ds.query(
    `INSERT INTO subgraphs (system_id, name, subgraph_id, is_imported, file_system_id) VALUES (?, 'sg', 1, 0, ?)`,
    [SUBGRAPH_ID, FILE_ID],
  );
  await ds.query(
    `INSERT INTO containers (system_id, container_id, file_system_id) VALUES (?, 1, ?)`,
    [CONTAINER_ID, FILE_ID],
  );
  await ds.query(
    `INSERT INTO spf_module_definitions (system_id, module_definition_id, name, stack_size, file_system_id, is_loaded_at_bootup, processor_system_id) VALUES (?, 1, 'def', 0, ?, 0, 1)`,
    [DEF_ID, FILE_ID],
  );
  await ds.query(
    `INSERT INTO nodes (system_id, type, parent_id, file_system_id) VALUES (?, 'module', NULL, ?)`,
    [MODULE_ID, FILE_ID],
  );
  await ds.query(
    `INSERT INTO spf_modules (system_id, instance_id, alias, definition_system_id, container_system_id, subgraph_system_id, file_system_id) VALUES (?, 1, 'base-alias', ?, ?, ?, ?)`,
    [MODULE_ID, DEF_ID, CONTAINER_ID, SUBGRAPH_ID, FILE_ID],
  );
}

async function seedSubsystem(ds: DataSource): Promise<void> {
  await ds.query(
    `INSERT INTO nodes (system_id, type, parent_id, file_system_id) VALUES (?, 'subsystem', NULL, ?)`,
    [SUBSYSTEM_ID, FILE_ID],
  );
  await ds.query(
    `INSERT INTO subsystems (system_id, subsystem_id, name) VALUES (?, ?, 'boundary')`,
    [SUBSYSTEM_ID, SUBSYSTEM_NATURAL_ID],
  );
}

/** Stages a DELETE of `targetSystemId` in `targetTable` in the session. */
async function insertDeleteAction(
  sessionId: number,
  targetTable: EntityName,
  targetSystemId: number,
): Promise<void> {
  await getTestRepository(EditActionSchema).insert({
    sessionId,
    aggregateId: targetSystemId,
    targetSystemId,
    targetTable,
    operation: CHANGE_OPERATION.Delete,
    fieldPath: null,
    newValue: {},
    source: SOURCE.Manual,
    changeStatus: CHANGE_STATUS.Unstaged,
    linkedEntityGroupId: null,
  });
}

describe('DbNodeQueryService identity reads (integration)', () => {
  let ds: DataSource;
  let service: DbNodeQueryService;

  beforeAll(async () => {
    await setupIntegrationTest();
  });
  afterAll(async () => {
    await teardownIntegrationTest();
  });
  beforeEach(async () => {
    await setupEachTest();
    ds = getTestDataSource();
    await seedProjectAndFile();
    service = new DbNodeQueryService(
      ds,
      new EditActionsQueryService(ds.manager),
    );
  });

  describe('findSpfModuleIdentities', () => {
    it('reads the alias, definition name and natural ID without a session', async () => {
      await seedModule(ds);

      const batch = await service.findSpfModuleIdentities(FILE_ID, [MODULE_ID]);

      expect(batch).toEqual({
        entityType: ENTITY_TYPE.SpfModule,
        items: [
          {
            entityType: ENTITY_TYPE.SpfModule,
            systemId: MODULE_ID,
            identity: {
              alias: 'base-alias',
              definitionName: 'def',
              naturalId: 1,
            },
          },
        ],
        failed: [],
      });
    });

    it('names a module deleted in the active session from committed data', async () => {
      await seedModule(ds);
      const sessionId = await seedSession();
      await insertDeleteAction(sessionId, ENTITY_NAMES.SpfModule, MODULE_ID);

      const batch = await service.findSpfModuleIdentities(FILE_ID, [MODULE_ID]);

      expect(batch.items).toEqual([
        {
          entityType: ENTITY_TYPE.SpfModule,
          systemId: MODULE_ID,
          identity: {alias: 'base-alias', definitionName: 'def', naturalId: 1},
        },
      ]);
      expect(batch.failed).toEqual([]);
    });

    it('reports an ID that is not a module of the file as not found', async () => {
      await seedModule(ds);

      const batch = await service.findSpfModuleIdentities(FILE_ID, [
        MODULE_ID,
        SUBGRAPH_ID,
      ]);
      const otherFile = await service.findSpfModuleIdentities(FILE_ID + 1, [
        MODULE_ID,
      ]);

      expect(batch.items.map(item => item.systemId)).toEqual([MODULE_ID]);
      expect(batch.failed).toEqual([
        {systemId: SUBGRAPH_ID, reason: FAILED_ENTITY_REASON.NotFound},
      ]);
      expect(otherFile.items).toEqual([]);
      expect(otherFile.failed).toEqual([
        {systemId: MODULE_ID, reason: FAILED_ENTITY_REASON.NotFound},
      ]);
    });

    it('returns an empty batch for no IDs', async () => {
      expect(await service.findSpfModuleIdentities(FILE_ID, [])).toEqual({
        entityType: ENTITY_TYPE.SpfModule,
        items: [],
        failed: [],
      });
    });
  });

  describe('findSubsystemIdentities', () => {
    it('reads the name and natural ID without a session', async () => {
      await seedSubsystem(ds);

      const batch = await service.findSubsystemIdentities(FILE_ID, [
        SUBSYSTEM_ID,
      ]);

      expect(batch).toEqual({
        entityType: ENTITY_TYPE.Subsystem,
        items: [
          {
            entityType: ENTITY_TYPE.Subsystem,
            systemId: SUBSYSTEM_ID,
            identity: {name: 'boundary', naturalId: SUBSYSTEM_NATURAL_ID},
          },
        ],
        failed: [],
      });
    });

    it('names a subsystem deleted in the active session from committed data', async () => {
      await seedSubsystem(ds);
      const sessionId = await seedSession();
      await insertDeleteAction(sessionId, ENTITY_NAMES.Subsystem, SUBSYSTEM_ID);

      const batch = await service.findSubsystemIdentities(FILE_ID, [
        SUBSYSTEM_ID,
      ]);

      expect(batch.items).toEqual([
        {
          entityType: ENTITY_TYPE.Subsystem,
          systemId: SUBSYSTEM_ID,
          identity: {name: 'boundary', naturalId: SUBSYSTEM_NATURAL_ID},
        },
      ]);
      expect(batch.failed).toEqual([]);
    });

    it('reports an ID that is not a subsystem of the file as not found', async () => {
      await seedSubsystem(ds);
      await seedModule(ds);

      const batch = await service.findSubsystemIdentities(FILE_ID, [
        SUBSYSTEM_ID,
        MODULE_ID,
      ]);
      const otherFile = await service.findSubsystemIdentities(FILE_ID + 1, [
        SUBSYSTEM_ID,
      ]);

      expect(batch.items.map(item => item.systemId)).toEqual([SUBSYSTEM_ID]);
      expect(batch.failed).toEqual([
        {systemId: MODULE_ID, reason: FAILED_ENTITY_REASON.NotFound},
      ]);
      expect(otherFile.items).toEqual([]);
      expect(otherFile.failed).toEqual([
        {systemId: SUBSYSTEM_ID, reason: FAILED_ENTITY_REASON.NotFound},
      ]);
    });
  });
});

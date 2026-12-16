/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {DataSource, QueryRunner} from 'typeorm';
import {CHANGE_OPERATION, CHANGE_STATUS, SOURCE} from '@arc/core';
import {
  SESSION_MODE,
  SESSION_STATUS,
} from '../../../src/persistence-typeorm-sqllite/entity-schema/edit-session/project-session.schema.js';
import {
  setupIntegrationTest,
  teardownIntegrationTest,
  setupEachTest,
  getTestDataSource,
  getTestRepository,
} from '../helpers/test-database-setup.js';
import {EditActionsQueryService} from '../../../src/persistence-typeorm-sqllite/queries/edit-session/edit-actions-query-service.js';
import {CkvSupportedParameterFetcher} from '../../../src/persistence-typeorm-sqllite/fetchers/ckv-supported-parameter-fetcher.js';
import {ENTITY_NAMES} from '../../../src/persistence-typeorm-sqllite/entity-schema/entity-table-names.js';
import {ProjectSchema} from '../../../src/persistence-typeorm-sqllite/entity-schema/project-data/project.schema.js';
import {ArcDbFileSchema} from '../../../src/persistence-typeorm-sqllite/entity-schema/project-data/arc-db-file.schema.js';
import {ProjectSessionSchema} from '../../../src/persistence-typeorm-sqllite/entity-schema/edit-session/project-session.schema.js';
import {
  describe,
  it,
  expect,
  beforeAll,
  afterAll,
  beforeEach,
  afterEach,
} from '@jest/globals';

const FILE_ID = 100;
const MODULE_ID = 50;
const MODULE_ID_2 = 51;
const DEF_ID = 200;
const CONTAINER_ID = 300;
const SUBGRAPH_ID = 400;
const PARAM_1 = 20;
const PARAM_2 = 21;

async function seedProjectAndFile(ds: DataSource) {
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

async function seedSession(ds: DataSource): Promise<number> {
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

async function seedModules(ds: DataSource) {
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
  for (const [id, instanceId] of [
    [MODULE_ID, 1],
    [MODULE_ID_2, 2],
  ]) {
    await ds.query(
      `INSERT INTO nodes (system_id, type, parent_id, file_system_id) VALUES (?, 'module', NULL, ?)`,
      [id, FILE_ID],
    );
    await ds.query(
      `INSERT INTO spf_modules (system_id, instance_id, alias, definition_system_id, container_system_id, subgraph_system_id, file_system_id) VALUES (?, ?, 'mod', ?, ?, ?, ?)`,
      [id, instanceId, DEF_ID, CONTAINER_ID, SUBGRAPH_ID, FILE_ID],
    );
  }
  for (const [id, naturalId] of [
    [PARAM_1, 1],
    [PARAM_2, 2],
  ]) {
    await ds.query(
      `INSERT INTO spf_module_parameter_definitions (system_id, param_id, name, max_size, pid_type, is_persistent, elements_structure, is_read_only, spf_module_definition_system_id) VALUES (?, ?, 'p', 64, 'TYPE_A', 1, '[]', 0, ?)`,
      [id, naturalId, DEF_ID],
    );
  }
}

async function seedPolicyRow(
  ds: DataSource,
  systemId: number,
  moduleSystemId: number,
  parameterSystemId: number,
) {
  await ds.query(
    `INSERT INTO ckv_supported_parameter (system_id, spf_module_system_id, parameter_system_id) VALUES (?, ?, ?)`,
    [systemId, moduleSystemId, parameterSystemId],
  );
}

async function seedEditAction(
  ds: DataSource,
  opts: {
    sessionId: number;
    aggregateId: number;
    targetSystemId: number;
    targetTable: string;
    operation: string;
    newValue: string;
    fieldPath?: string | null;
  },
) {
  await ds.query(
    `INSERT INTO edit_actions (session_id, aggregate_id, target_system_id, target_table, operation, field_path, new_value, source, change_status, linked_entity_group_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
    [
      opts.sessionId,
      opts.aggregateId,
      opts.targetSystemId,
      opts.targetTable,
      opts.operation,
      opts.fieldPath ?? null,
      opts.newValue,
      SOURCE.Manual,
      CHANGE_STATUS.Staged,
    ],
  );
}

describe('CkvSupportedParameterFetcher (integration, REQ-POL-DB-03, REQ-POL-GET-05)', () => {
  let ds: DataSource;
  let qr: QueryRunner;
  let fetcher: CkvSupportedParameterFetcher;

  beforeAll(async () => {
    await setupIntegrationTest();
  });
  afterAll(async () => {
    await teardownIntegrationTest();
  });
  beforeEach(async () => {
    await setupEachTest();
    ds = getTestDataSource();
    await seedProjectAndFile(ds);
    await seedModules(ds);
    qr = ds.createQueryRunner();
    await qr.connect();
    fetcher = new CkvSupportedParameterFetcher(
      qr.manager,
      new EditActionsQueryService(qr.manager),
    );
  });
  afterEach(async () => {
    await qr.release();
  });

  const paramIds = (rows: {parameterSystemId: number}[]) =>
    rows.map(r => r.parameterSystemId).sort((a, b) => a - b);

  it('returns base rows when there is no session', async () => {
    await seedPolicyRow(ds, 9001, MODULE_ID, PARAM_1);
    await seedPolicyRow(ds, 9002, MODULE_ID, PARAM_2);
    const rows = await fetcher.fetchForModule(MODULE_ID, null);
    expect(paramIds(rows)).toEqual([PARAM_1, PARAM_2]);
  });

  it('returns [] for a module with no policy', async () => {
    expect(await fetcher.fetchForModule(MODULE_ID, null)).toEqual([]);
  });

  it('adds a row created in the session', async () => {
    await seedPolicyRow(ds, 9001, MODULE_ID, PARAM_1);
    const sessionId = await seedSession(ds);
    await seedEditAction(ds, {
      sessionId,
      aggregateId: MODULE_ID,
      targetSystemId: 9002,
      targetTable: ENTITY_NAMES.CkvSupportedParameter,
      operation: CHANGE_OPERATION.Create,
      newValue: JSON.stringify({
        systemId: 9002,
        fileSystemId: FILE_ID,
        spfModuleSystemId: MODULE_ID,
        parameterSystemId: PARAM_2,
      }),
    });
    const rows = await fetcher.fetchForModule(MODULE_ID, sessionId);
    expect(paramIds(rows)).toEqual([PARAM_1, PARAM_2]);
  });

  it('hides a row deleted in the session', async () => {
    await seedPolicyRow(ds, 9001, MODULE_ID, PARAM_1);
    await seedPolicyRow(ds, 9002, MODULE_ID, PARAM_2);
    const sessionId = await seedSession(ds);
    await seedEditAction(ds, {
      sessionId,
      aggregateId: MODULE_ID,
      targetSystemId: 9001,
      targetTable: ENTITY_NAMES.CkvSupportedParameter,
      operation: CHANGE_OPERATION.Delete,
      newValue: '{}',
    });
    const rows = await fetcher.fetchForModule(MODULE_ID, sessionId);
    expect(paramIds(rows)).toEqual([PARAM_2]);
  });

  it('fetchForModules groups by module and ignores actions of other modules', async () => {
    await seedPolicyRow(ds, 9001, MODULE_ID, PARAM_1);
    await seedPolicyRow(ds, 9002, MODULE_ID_2, PARAM_2);
    const sessionId = await seedSession(ds);
    await seedEditAction(ds, {
      sessionId,
      aggregateId: MODULE_ID_2,
      targetSystemId: 9003,
      targetTable: ENTITY_NAMES.CkvSupportedParameter,
      operation: CHANGE_OPERATION.Create,
      newValue: JSON.stringify({
        systemId: 9003,
        fileSystemId: FILE_ID,
        spfModuleSystemId: MODULE_ID_2,
        parameterSystemId: PARAM_1,
      }),
    });

    const onlyFirst = await fetcher.fetchForModules([MODULE_ID], sessionId);
    expect([...onlyFirst.keys()]).toEqual([MODULE_ID]);
    expect(paramIds(onlyFirst.get(MODULE_ID)!)).toEqual([PARAM_1]);

    const both = await fetcher.fetchForModules(
      [MODULE_ID, MODULE_ID_2, MODULE_ID],
      sessionId,
    );
    expect(paramIds(both.get(MODULE_ID)!)).toEqual([PARAM_1]);
    expect(paramIds(both.get(MODULE_ID_2)!)).toEqual([PARAM_1, PARAM_2]);
  });

  it('fetchForModules returns an empty map for no ids', async () => {
    expect((await fetcher.fetchForModules([], null)).size).toBe(0);
  });
});

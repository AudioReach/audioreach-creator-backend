/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {DataSource, QueryRunner} from 'typeorm';
import {
  asSystemId,
  CHANGE_STATUS,
  KvData,
  ModuleParameterData,
  SOURCE,
} from '@arc/core';
import {
  SESSION_MODE,
  SESSION_STATUS,
} from '../../../../src/persistence-typeorm-sqllite/entity-schema/edit-session/project-session.schema.js';
import {
  setupIntegrationTest,
  teardownIntegrationTest,
  setupEachTest,
  getTestDataSource,
  getTestRepository,
} from '../../helpers/test-database-setup.js';
import {TypeOrmModuleRepository} from '../../../../src/persistence-typeorm-sqllite/repositories/module/module.repository.js';
import {EditActionsQueryService} from '../../../../src/persistence-typeorm-sqllite/queries/edit-session/edit-actions-query-service.js';
import {PendingChangeWriter} from '../../../../src/persistence-typeorm-sqllite/services/pending-change-writer.js';
import {PendingChangeCache} from '../../../../src/persistence-typeorm-sqllite/services/pending-change-cache.js';
import {ENTITY_NAMES} from '../../../../src/persistence-typeorm-sqllite/entity-schema/entity-table-names.js';
import {TkvOverlayFetcher} from '../../../../src/persistence-typeorm-sqllite/fetchers/tkv-overlay-fetcher.js';
import {TkvParameterPayloadFetcher} from '../../../../src/persistence-typeorm-sqllite/fetchers/tkv-parameter-payload-fetcher.js';
import {ProjectSchema} from '../../../../src/persistence-typeorm-sqllite/entity-schema/project-data/project.schema.js';
import {ArcDbFileSchema} from '../../../../src/persistence-typeorm-sqllite/entity-schema/project-data/arc-db-file.schema.js';
import {ProjectSessionSchema} from '../../../../src/persistence-typeorm-sqllite/entity-schema/edit-session/project-session.schema.js';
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
const DEF_ID = 200;
const CONTAINER_ID = 300;
const SUBGRAPH_ID = 400;
const TAG_DEF_ID = 500;
const TAG_MAP_ID = 40;
const TKV_ID = 60;
const PARAM_DEF_ID = 20;
const PAYLOAD_ID = 30;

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

async function seedModule(ds: DataSource) {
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
    `INSERT INTO spf_modules (system_id, instance_id, alias, definition_system_id, container_system_id, subgraph_system_id, file_system_id) VALUES (?, 1, 'mod', ?, ?, ?, ?)`,
    [MODULE_ID, DEF_ID, CONTAINER_ID, SUBGRAPH_ID, FILE_ID],
  );
}

async function seedParamDef(ds: DataSource) {
  await ds.query(
    `INSERT INTO spf_module_parameter_definitions (system_id, param_id, name, max_size, pid_type, is_persistent, elements_structure, is_read_only, spf_module_definition_system_id) VALUES (?, 1, 'test_param', 64, 'TYPE_A', 1, '[]', 0, ?)`,
    [PARAM_DEF_ID, DEF_ID],
  );
}

async function seedTagData(ds: DataSource) {
  await ds.query(
    `INSERT INTO tag_definitions (system_id, tag_id, name, is_voice, file_system_id) VALUES (?, 1, 'ch', 0, ?)`,
    [TAG_DEF_ID, FILE_ID],
  );
  await ds.query(
    `INSERT INTO module_tag_id_map (system_id, spf_module_system_id, tag_definition_system_id) VALUES (?, ?, ?)`,
    [TAG_MAP_ID, MODULE_ID, TAG_DEF_ID],
  );
  await ds.query(
    `INSERT INTO tkv (system_id, module_tag_id_map_system_id) VALUES (?, ?)`,
    [TKV_ID, TAG_MAP_ID],
  );
}

async function seedPayload(ds: DataSource) {
  await ds.query(
    `INSERT INTO tkv_parameter_payload (system_id, parameter_system_id, tkv_system_id, payload) VALUES (?, ?, ?, ?)`,
    [PAYLOAD_ID, PARAM_DEF_ID, TKV_ID, Buffer.alloc(0)],
  );
}

function makeRepo(
  qr: QueryRunner,
  sessionId: number,
  generatedIdStart = PAYLOAD_ID - 1,
): TypeOrmModuleRepository {
  const writer = new PendingChangeWriter(
    new EditActionsQueryService(qr.manager),
    new PendingChangeCache(),
  );
  const uow = {
    getWriteContext: () => ({
      session: {sessionId, fileSystemId: FILE_ID},
      groupId: 'grp-1',
    }),
    startTransaction: async () => {},
    commit: async () => {},
    rollback: async () => {},
    isInTransaction: () => false,
    getModuleRepository: () => {
      throw new Error('not needed');
    },
    getModuleDefinitionRepository: () => {
      throw new Error('not needed');
    },
  };
  let nextGeneratedId = generatedIdStart;
  const idGeneration = {getNextId: async () => ++nextGeneratedId};
  return new TypeOrmModuleRepository(
    writer,
    qr.manager,
    uow as never,
    idGeneration as never,
  );
}

describe('TypeOrmModuleRepository — TKV cal data methods', () => {
  let ds: DataSource;
  let qr: QueryRunner;
  let sessionId: number;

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
    await seedModule(ds);
    await seedParamDef(ds);
    await seedTagData(ds);
    sessionId = await seedSession(ds);
    qr = ds.createQueryRunner();
    await qr.connect();
  });
  afterEach(async () => {
    await qr.release();
  });

  describe('tagExists', () => {
    it('returns true when the tag map row is in DB', async () => {
      const repo = makeRepo(qr, sessionId);
      expect(await repo.tagExists(MODULE_ID, TAG_MAP_ID)).toBe(true);
    });

    it('returns false when spfModuleSystemId does not match', async () => {
      const repo = makeRepo(qr, sessionId);
      expect(await repo.tagExists(9999, TAG_DEF_ID)).toBe(false);
    });

    it('returns false when tagSystemId does not exist', async () => {
      const repo = makeRepo(qr, sessionId);
      expect(await repo.tagExists(MODULE_ID, 9999)).toBe(false);
    });
  });

  describe('tkvExists', () => {
    it('returns true when the TKV row is in DB', async () => {
      const repo = makeRepo(qr, sessionId);
      expect(await repo.tkvExists(TKV_ID)).toBe(true);
    });

    it('returns false when tkvSystemId does not exist', async () => {
      const repo = makeRepo(qr, sessionId);
      expect(await repo.tkvExists(9999)).toBe(false);
    });

    it('returns staged TKV key values under the owning tag', async () => {
      const repo = makeRepo(qr, sessionId, 1000);
      await repo.createTkv(
        new KvData({
          systemId: 61,
          valueDefinitionSystemIds: [701, 702],
          uiPersistence: null,
        }),
        TAG_MAP_ID,
        MODULE_ID,
      );

      const tkvs = await repo.getAllTkvsForTag(TAG_MAP_ID, MODULE_ID);

      expect(tkvs).toContainEqual({
        systemId: 61,
        moduleTagIdMapSystemId: TAG_MAP_ID,
        valueDefinitionSystemIds: [701, 702],
      });

      const actions = (await ds.query(
        `SELECT target_system_id, target_table, new_value
         FROM edit_actions WHERE session_id = ? ORDER BY change_id`,
        [sessionId],
      )) as Array<{
        target_system_id: number;
        target_table: string;
        new_value: string;
      }>;
      expect(actions.map(action => action.target_table)).toEqual([
        ENTITY_NAMES.Tkv,
        ENTITY_NAMES.TkvValues,
        ENTITY_NAMES.TkvValues,
      ]);
      expect(actions.slice(1).map(action => action.target_system_id)).toEqual([
        1001, 1002,
      ]);
      expect(JSON.parse(actions[0].new_value)).not.toHaveProperty(
        'valueDefinitionSystemIds',
      );
    });

    it('stages payload deletes under the tag aggregate before deleting a TKV', async () => {
      await seedPayload(ds);
      const repo = makeRepo(qr, sessionId);

      await repo.deleteTkv(TKV_ID, TAG_MAP_ID);

      const rows = (await ds.query(
        `SELECT target_table, aggregate_id FROM edit_actions WHERE session_id = ? ORDER BY change_id`,
        [sessionId],
      )) as Array<{target_table: string; aggregate_id: number}>;
      expect(rows).toEqual([
        {
          target_table: ENTITY_NAMES.TkvParameterPayload,
          aggregate_id: TAG_MAP_ID,
        },
        {target_table: ENTITY_NAMES.Tkv, aggregate_id: TAG_MAP_ID},
      ]);
    });
  });

  describe('getTkvPayloadEntries', () => {
    it('returns all payload rows for the TKV', async () => {
      await seedPayload(ds);
      const repo = makeRepo(qr, sessionId);
      const rows = await repo.getTkvPayloadEntries(TAG_MAP_ID, TKV_ID);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toBe(PARAM_DEF_ID);
    });

    it('returns empty array when no payload rows exist', async () => {
      const repo = makeRepo(qr, sessionId);
      const rows = await repo.getTkvPayloadEntries(TAG_MAP_ID, TKV_ID);
      expect(rows).toHaveLength(0);
    });

    it('removes a payload added and removed in the same session', async () => {
      const repo = makeRepo(qr, sessionId);
      await repo.addParameterToTkv(
        TKV_ID,
        TAG_MAP_ID,
        PARAM_DEF_ID,
        new Uint8Array([1]),
      );
      expect(await repo.getTkvPayloadEntries(TAG_MAP_ID, TKV_ID)).toHaveLength(
        1,
      );

      await repo.deleteParameterFromTkv(PARAM_DEF_ID, TKV_ID, TAG_MAP_ID);

      expect(await repo.getTkvPayloadEntries(TAG_MAP_ID, TKV_ID)).toEqual([]);
    });
  });

  describe('setTkvData', () => {
    it('writes edit_actions with aggregateId=moduleTagIdMapSystemId and correct base64 payload', async () => {
      await seedPayload(ds);
      await ds.query(
        'INSERT INTO tkv (system_id, module_tag_id_map_system_id) VALUES (?, ?)',
        [TKV_ID + 1, TAG_MAP_ID],
      );
      await ds.query(
        'INSERT INTO tkv_parameter_payload (system_id, parameter_system_id, tkv_system_id, payload) VALUES (?, ?, ?, ?)',
        [PAYLOAD_ID + 1, PARAM_DEF_ID, TKV_ID + 1, Buffer.alloc(0)],
      );
      const repo = makeRepo(qr, sessionId);
      const payload = new Uint8Array([0xde, 0xad, 0xbe, 0xef]);
      await repo.setTkvData(TAG_MAP_ID, TKV_ID, [
        new ModuleParameterData(asSystemId(PARAM_DEF_ID), payload),
      ]);
      const rows: Array<{
        target_table: string;
        aggregate_id: number;
        target_system_id: number;
        new_value: string;
        change_status: string;
      }> = await ds.query(
        `SELECT target_table, aggregate_id, target_system_id, new_value, change_status FROM edit_actions WHERE session_id = ?`,
        [sessionId],
      );
      expect(rows).toHaveLength(1);
      const row = rows[0];
      expect(row.target_table).toBe(ENTITY_NAMES.TkvParameterPayload);
      expect(row.aggregate_id).toBe(TAG_MAP_ID);
      expect(row.target_system_id).toBe(PAYLOAD_ID);
      expect(row.change_status).toBe(CHANGE_STATUS.Staged);
      const delta = JSON.parse(row.new_value) as {payload: {__blob: string}};
      expect(Buffer.from(delta.payload.__blob, 'base64')).toEqual(
        Buffer.from(payload),
      );
    });

    it('resolves a session-created payload by definition ID for updates', async () => {
      const repo = makeRepo(qr, sessionId);
      await repo.addParameterToTkv(
        TKV_ID,
        TAG_MAP_ID,
        PARAM_DEF_ID,
        new Uint8Array([1]),
      );
      await repo.setTkvData(TAG_MAP_ID, TKV_ID, [
        new ModuleParameterData(asSystemId(PARAM_DEF_ID), new Uint8Array([2])),
      ]);
      expect(await repo.getTkvPayloadEntries(TAG_MAP_ID, TKV_ID)).toEqual([
        PARAM_DEF_ID,
      ]);
      const editSvc = new EditActionsQueryService(qr.manager);
      const fetcher = new TkvOverlayFetcher(
        qr.manager,
        editSvc,
        new TkvParameterPayloadFetcher(qr.manager, editSvc),
      );
      const rows = await fetcher.fetchPayloads(TKV_ID, sessionId);
      expect(rows).toHaveLength(1);
      expect(rows[0].systemId).toBe(PAYLOAD_ID);
      expect(Array.from(rows[0].payload ?? [])).toEqual([2]);
    });

    it('writes uiPersistence edit_action on Tkv row when provided', async () => {
      const repo = makeRepo(qr, sessionId);
      await repo.setTkvData(TAG_MAP_ID, TKV_ID, [], 'hello ui');
      const rows: Array<{
        target_table: string;
        aggregate_id: number;
        target_system_id: number;
        new_value: string;
      }> = await ds.query(
        `SELECT target_table, aggregate_id, target_system_id, new_value FROM edit_actions WHERE session_id = ?`,
        [sessionId],
      );
      expect(rows).toHaveLength(1);
      const row = rows[0];
      expect(row.target_table).toBe(ENTITY_NAMES.Tkv);
      expect(row.aggregate_id).toBe(TAG_MAP_ID);
      expect(row.target_system_id).toBe(TKV_ID);
      const delta = JSON.parse(row.new_value) as {uiPersistence: string};
      expect(delta.uiPersistence).toBe('hello ui');
    });

    it('does not write uiPersistence edit_action when uiPersistence is absent', async () => {
      const repo = makeRepo(qr, sessionId);
      await repo.setTkvData(TAG_MAP_ID, TKV_ID, []);
      const rows: Array<unknown> = await ds.query(
        `SELECT * FROM edit_actions WHERE session_id = ?`,
        [sessionId],
      );
      expect(rows).toHaveLength(0);
    });

    it('writes only uiPersistence edit_action when payload batch is empty', async () => {
      const repo = makeRepo(qr, sessionId);
      await repo.setTkvData(TAG_MAP_ID, TKV_ID, [], 'persist');
      const rows: Array<unknown> = await ds.query(
        `SELECT * FROM edit_actions WHERE session_id = ?`,
        [sessionId],
      );
      expect(rows).toHaveLength(1);
    });
  });
});

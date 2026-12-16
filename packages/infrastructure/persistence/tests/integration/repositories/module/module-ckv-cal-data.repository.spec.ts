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
import {CkvOverlayFetcher} from '../../../../src/persistence-typeorm-sqllite/fetchers/ckv-overlay-fetcher.js';
import {CkvParameterPayloadFetcher} from '../../../../src/persistence-typeorm-sqllite/fetchers/ckv-parameter-payload-fetcher.js';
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
const CKV_ID = 10;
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

async function seedCkv(ds: DataSource) {
  await ds.query(
    `INSERT INTO ckv (system_id, spf_module_system_id) VALUES (?, ?)`,
    [CKV_ID, MODULE_ID],
  );
}

async function seedPayload(ds: DataSource) {
  await ds.query(
    `INSERT INTO ckv_parameter_payload (system_id, parameter_system_id, ckv_system_id, payload) VALUES (?, ?, ?, ?)`,
    [PAYLOAD_ID, PARAM_DEF_ID, CKV_ID, Buffer.alloc(0)],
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

describe('TypeOrmModuleRepository — CKV cal data', () => {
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
    await seedCkv(ds);
    sessionId = await seedSession(ds);
    qr = ds.createQueryRunner();
    await qr.connect();
  });
  afterEach(async () => {
    await qr.release();
  });

  it('findModuleById returns SpfModuleBase with all four fields', async () => {
    const repo = makeRepo(qr, sessionId);
    const result = await repo.findModuleById(MODULE_ID, FILE_ID);
    expect(result).not.toBeNull();
    expect(result!.systemId).toBe(MODULE_ID);
    expect(result!.definitionSystemId).toBe(DEF_ID);
    expect(result!.subgraphSystemId).toBe(SUBGRAPH_ID);
    expect(result!.containerSystemId).toBe(CONTAINER_ID);
  });

  it('findModuleById returns null when module does not exist', async () => {
    const repo = makeRepo(qr, sessionId);
    const result = await repo.findModuleById(9999, FILE_ID);
    expect(result).toBeNull();
  });

  it('ckvExists returns true when CKV exists', async () => {
    const repo = makeRepo(qr, sessionId);
    const result = await repo.ckvExists(MODULE_ID, CKV_ID);
    expect(result).toBe(true);
  });

  it('ckvExists returns false when CKV does not exist', async () => {
    const repo = makeRepo(qr, sessionId);
    const result = await repo.ckvExists(MODULE_ID, 9999);
    expect(result).toBe(false);
  });

  it('returns staged CKV key values in the session overlay', async () => {
    const repo = makeRepo(qr, sessionId, 1000);
    await repo.createCkv(
      new KvData({
        systemId: 11,
        valueDefinitionSystemIds: [701, 702],
        uiPersistence: null,
      }),
      MODULE_ID,
    );

    const ckvs = await repo.getAllCkvsForModule(MODULE_ID, FILE_ID);

    expect(ckvs).toContainEqual({
      systemId: 11,
      spfModuleSystemId: MODULE_ID,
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
      ENTITY_NAMES.Ckv,
      ENTITY_NAMES.CkvValues,
      ENTITY_NAMES.CkvValues,
    ]);
    expect(actions.slice(1).map(action => action.target_system_id)).toEqual([
      1001, 1002,
    ]);
    expect(JSON.parse(actions[0].new_value)).not.toHaveProperty(
      'valueDefinitionSystemIds',
    );
  });

  it('returns staged key values when fetching one session-created CKV', async () => {
    const repo = makeRepo(qr, sessionId, 1000);
    await repo.createCkv(
      new KvData({
        systemId: 11,
        valueDefinitionSystemIds: [701, 702],
        uiPersistence: null,
      }),
      MODULE_ID,
    );
    const fetcher = new CkvOverlayFetcher(
      qr.manager,
      new EditActionsQueryService(qr.manager),
      undefined as never,
    );

    const ckv = await fetcher.fetchOne(11, MODULE_ID, sessionId);

    expect(ckv?.values).toEqual([
      {systemId: 1001, ckvSystemId: 11, valueDefSystemId: 701},
      {systemId: 1002, ckvSystemId: 11, valueDefSystemId: 702},
    ]);
  });

  it('stages payload deletes before deleting a CKV', async () => {
    await seedPayload(ds);
    const repo = makeRepo(qr, sessionId);

    await repo.deleteCkv(CKV_ID, MODULE_ID);

    const rows = (await ds.query(
      `SELECT target_table FROM edit_actions WHERE session_id = ? ORDER BY change_id`,
      [sessionId],
    )) as Array<{target_table: string}>;
    expect(rows.map(row => row.target_table)).toEqual([
      ENTITY_NAMES.CkvParameterPayload,
      ENTITY_NAMES.Ckv,
    ]);
  });

  it('getCkvPayloadEntries returns definition IDs without payload row IDs', async () => {
    await seedPayload(ds);
    const repo = makeRepo(qr, sessionId);
    const results = await repo.getCkvPayloadEntries(MODULE_ID, CKV_ID);
    expect(results).toHaveLength(1);
    expect(results[0]).toBe(PARAM_DEF_ID);
  });

  it('setCkvData writes edit_actions with aggregateId=spfModuleSystemId and correct base64 payload', async () => {
    await seedPayload(ds);
    await ds.query(
      'INSERT INTO ckv (system_id, spf_module_system_id) VALUES (?, ?)',
      [CKV_ID + 1, MODULE_ID],
    );
    await ds.query(
      'INSERT INTO ckv_parameter_payload (system_id, parameter_system_id, ckv_system_id, payload) VALUES (?, ?, ?, ?)',
      [PAYLOAD_ID + 1, PARAM_DEF_ID, CKV_ID + 1, Buffer.alloc(0)],
    );
    const repo = makeRepo(qr, sessionId);
    const payload = new Uint8Array([0xde, 0xad, 0xbe, 0xef]);
    await repo.setCkvData(MODULE_ID, CKV_ID, [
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
    expect(row.target_table).toBe(ENTITY_NAMES.CkvParameterPayload);
    expect(row.aggregate_id).toBe(MODULE_ID);
    expect(row.target_system_id).toBe(PAYLOAD_ID);
    expect(row.change_status).toBe(CHANGE_STATUS.Staged);
    const delta = JSON.parse(row.new_value) as {payload: {__blob: string}};
    expect(Buffer.from(delta.payload.__blob, 'base64')).toEqual(
      Buffer.from(payload),
    );
  });

  it('resolves a session-created payload by definition ID for updates', async () => {
    const repo = makeRepo(qr, sessionId);
    await repo.addParameterToCkv(
      CKV_ID,
      MODULE_ID,
      PARAM_DEF_ID,
      new Uint8Array([1]),
    );
    const payload = new Uint8Array([2]);
    await repo.setCkvData(MODULE_ID, CKV_ID, [
      new ModuleParameterData(asSystemId(PARAM_DEF_ID), payload),
    ]);
    expect(await repo.getCkvPayloadEntries(MODULE_ID, CKV_ID)).toEqual([
      PARAM_DEF_ID,
    ]);
    const editSvc = new EditActionsQueryService(qr.manager);
    const fetcher = new CkvOverlayFetcher(
      qr.manager,
      editSvc,
      new CkvParameterPayloadFetcher(qr.manager, editSvc),
    );
    const rows = await fetcher.fetchPayloads(CKV_ID, MODULE_ID, sessionId);
    expect(rows).toHaveLength(1);
    expect(rows[0].systemId).toBe(PAYLOAD_ID);
    expect(Array.from(rows[0].payload ?? [])).toEqual([2]);
  });

  it('setCkvData writes uiPersistence edit_action on Ckv row when provided', async () => {
    const repo = makeRepo(qr, sessionId);
    const uiPersistence = new Uint8Array([0x01, 0x02, 0x03]);
    await repo.setCkvData(MODULE_ID, CKV_ID, [], uiPersistence);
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
    expect(row.target_table).toBe(ENTITY_NAMES.Ckv);
    expect(row.aggregate_id).toBe(MODULE_ID);
    expect(row.target_system_id).toBe(CKV_ID);
    const delta = JSON.parse(row.new_value) as {
      uiPersistence: {__blob: string};
    };
    expect(Buffer.from(delta.uiPersistence.__blob, 'base64')).toEqual(
      Buffer.from(uiPersistence),
    );
  });

  it('setCkvData with empty payloadUpdates and uiPersistence only writes one edit_action', async () => {
    const repo = makeRepo(qr, sessionId);
    await repo.setCkvData(MODULE_ID, CKV_ID, [], new Uint8Array([0xff]));
    const rows: Array<unknown> = await ds.query(
      `SELECT * FROM edit_actions WHERE session_id = ?`,
      [sessionId],
    );
    expect(rows).toHaveLength(1);
  });

  describe('CKV policy (REQ-POL-DB-03, REQ-POL-CKV-09)', () => {
    const PARAM_2 = PARAM_DEF_ID + 1;
    const POLICY_ROW_ID = 60;

    async function seedSecondParamDef() {
      await ds.query(
        `INSERT INTO spf_module_parameter_definitions (system_id, param_id, name, max_size, pid_type, is_persistent, elements_structure, is_read_only, spf_module_definition_system_id) VALUES (?, 2, 'param_2', 64, 'TYPE_A', 1, '[]', 0, ?)`,
        [PARAM_2, DEF_ID],
      );
    }

    async function seedPolicyRow(parameterSystemId = PARAM_DEF_ID) {
      await ds.query(
        `INSERT INTO ckv_supported_parameter (system_id, spf_module_system_id, parameter_system_id) VALUES (?, ?, ?)`,
        [POLICY_ROW_ID, MODULE_ID, parameterSystemId],
      );
    }

    async function policyActions() {
      return (await ds.query(
        `SELECT operation, aggregate_id, target_system_id FROM edit_actions WHERE session_id = ? AND target_table = ? ORDER BY change_id`,
        [sessionId, ENTITY_NAMES.CkvSupportedParameter],
      )) as Array<{
        operation: string;
        aggregate_id: number;
        target_system_id: number;
      }>;
    }

    it('getCkvPolicy returns the base policy rows', async () => {
      await seedPolicyRow();
      const repo = makeRepo(qr, sessionId);
      expect(await repo.getCkvPolicy(MODULE_ID)).toEqual([PARAM_DEF_ID]);
    });

    it('addCkvPolicyParams stages CREATEs keyed by module and skips existing params', async () => {
      await seedSecondParamDef();
      await seedPolicyRow();
      const repo = makeRepo(qr, sessionId, 69);

      const added = await repo.addCkvPolicyParams(MODULE_ID, [
        PARAM_DEF_ID,
        PARAM_2,
        PARAM_2,
      ]);

      expect(added).toEqual([PARAM_2]);
      const actions = await policyActions();
      expect(actions).toHaveLength(1);
      expect(actions[0].aggregate_id).toBe(MODULE_ID);
      expect(actions[0].target_system_id).toBe(70);
      expect(actions[0].operation).toBe('CREATE');
      expect((await repo.getCkvPolicy(MODULE_ID)).sort()).toEqual([
        PARAM_DEF_ID,
        PARAM_2,
      ]);
    });

    it('removeCkvPolicyParams stages a DELETE for a base row and skips absent params', async () => {
      await seedPolicyRow();
      const repo = makeRepo(qr, sessionId);

      const removed = await repo.removeCkvPolicyParams(MODULE_ID, [
        PARAM_DEF_ID,
        PARAM_DEF_ID + 99,
      ]);

      expect(removed).toEqual([PARAM_DEF_ID]);
      const actions = await policyActions();
      expect(actions).toHaveLength(1);
      expect(actions[0].target_system_id).toBe(POLICY_ROW_ID);
      expect(actions[0].operation).toBe('DELETE');
      expect(await repo.getCkvPolicy(MODULE_ID)).toEqual([]);
    });

    it('a param added and removed in one session leaves the policy empty', async () => {
      const repo = makeRepo(qr, sessionId, 69);

      await repo.addCkvPolicyParams(MODULE_ID, [PARAM_DEF_ID]);
      const removed = await repo.removeCkvPolicyParams(MODULE_ID, [
        PARAM_DEF_ID,
      ]);

      expect(removed).toEqual([PARAM_DEF_ID]);
      expect(await repo.getCkvPolicy(MODULE_ID)).toEqual([]);
    });

    it('deleteModule stages DELETEs for the policy rows', async () => {
      await seedPolicyRow();
      const repo = makeRepo(qr, sessionId);

      await repo.deleteModule(MODULE_ID, FILE_ID);

      const actions = await policyActions();
      expect(actions.map(a => a.target_system_id)).toEqual([POLICY_ROW_ID]);
      expect(await repo.getCkvPolicy(MODULE_ID)).toEqual([]);
    });
  });
});

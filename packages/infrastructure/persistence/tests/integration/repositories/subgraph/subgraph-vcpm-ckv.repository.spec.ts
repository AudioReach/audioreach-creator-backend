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
  afterEach,
} from '@jest/globals';
import type {DataSource, QueryRunner} from 'typeorm';
import {
  asSystemId,
  CHANGE_OPERATION,
  KvData,
  ModuleParameterData,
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
import {TypeOrmSubgraphRepository} from '../../../../src/persistence-typeorm-sqllite/repositories/subgraph/subgraph.repository.js';
import {EditActionsQueryService} from '../../../../src/persistence-typeorm-sqllite/queries/edit-session/edit-actions-query-service.js';
import {PendingChangeWriter} from '../../../../src/persistence-typeorm-sqllite/services/pending-change-writer.js';
import {PendingChangeCache} from '../../../../src/persistence-typeorm-sqllite/services/pending-change-cache.js';
import {ENTITY_NAMES} from '../../../../src/persistence-typeorm-sqllite/entity-schema/entity-table-names.js';
import {ProjectSchema} from '../../../../src/persistence-typeorm-sqllite/entity-schema/project-data/project.schema.js';
import {ArcDbFileSchema} from '../../../../src/persistence-typeorm-sqllite/entity-schema/project-data/arc-db-file.schema.js';
import {ProjectSessionSchema} from '../../../../src/persistence-typeorm-sqllite/entity-schema/edit-session/project-session.schema.js';
import {EditActionSchema} from '../../../../src/persistence-typeorm-sqllite/entity-schema/edit-session/edit-action.schema.js';

const FILE_ID = 100;
const SUBGRAPH_ID = 200;
const VCPM_DEF_ID = 10;
const VCPM_INSTANCE_ID = 20;
const VALUE_DEF_ID = 40;
const CKV_ID = 50;
const VCPM_PARAM_DEF_ID = 60;
const PAYLOAD_ID = 70;
let nextGeneratedId = 0;

async function seedBase(ds: DataSource): Promise<number> {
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
    lastReservedId: 1000,
  });
  await ds.query(
    `INSERT INTO subgraphs (system_id, name, subgraph_id, is_imported, file_system_id) VALUES (?, 'sg', 1, 0, ?)`,
    [SUBGRAPH_ID, FILE_ID],
  );
  await ds.query(
    `INSERT INTO vcpm_module_definitions (system_id, module_definition_id, name, file_system_id) VALUES (?, 1, 'vcpm', ?)`,
    [VCPM_DEF_ID, FILE_ID],
  );
  await ds.query(
    `INSERT INTO vcpm_instances (system_id, subgraph_system_id, vcpm_definition_id) VALUES (?, ?, ?)`,
    [VCPM_INSTANCE_ID, SUBGRAPH_ID, VCPM_DEF_ID],
  );
  await seedParameterDefinition(ds);
  await ds.query(
    `INSERT INTO arc_keys (system_id, file_system_id, key_id, name) VALUES (?, ?, 1, 'key')`,
    [30, FILE_ID],
  );
  await ds.query(
    `INSERT INTO arc_values (system_id, value_id, name, keys_system_id) VALUES (?, 1, 'val', ?)`,
    [VALUE_DEF_ID, 30],
  );
  const session = await getTestRepository(ProjectSessionSchema).save({
    fileSystemId: FILE_ID,
    userId: 'u',
    clientId: 'c',
    sessionMode: SESSION_MODE.Designer,
    status: SESSION_STATUS.Active,
    endedAt: null,
  });
  return session.sessionId;
}

async function seedParameterDefinition(ds: DataSource): Promise<void> {
  await ds.query(
    `INSERT OR IGNORE INTO vcpm_module_parameter_definitions (system_id, param_id, name, max_size, pid_type, is_persistent, elements_structure, is_read_only, vcpm_module_definition_system_id) VALUES (?, 1, 'parameter', 64, 'TYPE_A', 1, ?, 0, ?)`,
    [
      VCPM_PARAM_DEF_ID,
      JSON.stringify([
        {elementType: 'ConfigElement', dataType: 'UInt8', defaultValue: '3'},
      ]),
      VCPM_DEF_ID,
    ],
  );
}

async function seedCkv(ds: DataSource): Promise<void> {
  await seedCkvParent(ds, CKV_ID);
  await ds.query(
    `INSERT INTO vcpm_ckv_values (vcpm_ckv_system_id, value_def_system_id) VALUES (?, ?)`,
    [CKV_ID, VALUE_DEF_ID],
  );
}

async function seedCkvParent(
  ds: DataSource,
  ckvSystemId: number,
): Promise<void> {
  await ds.query(
    `INSERT INTO vcpm_ckv (system_id, vcpm_instance_system_id) VALUES (?, ?)`,
    [ckvSystemId, VCPM_INSTANCE_ID],
  );
}

async function seedPayload(ds: DataSource): Promise<void> {
  await ds.query(
    `INSERT INTO vcpm_parameter_payload (system_id, vcpm_parameter_system_id, vcpm_ckv_system_id, payload) VALUES (?, ?, ?, ?)`,
    [PAYLOAD_ID, VCPM_PARAM_DEF_ID, CKV_ID, Buffer.alloc(1)],
  );
}

function makeRepo(
  qr: QueryRunner,
  sessionId: number,
): TypeOrmSubgraphRepository {
  const editActionsSvc = new EditActionsQueryService(qr.manager);
  const writer = new PendingChangeWriter(
    editActionsSvc,
    new PendingChangeCache(),
  );
  const uow = {
    getWriteContext: () => ({
      session: {sessionId, fileSystemId: FILE_ID},
      groupId: 'grp-test',
    }),
  };
  const idGeneration = {
    getNextId: async () => {
      nextGeneratedId += 1;
      return nextGeneratedId;
    },
  };
  return new TypeOrmSubgraphRepository(
    writer,
    qr.manager,
    uow as never,
    idGeneration as never,
  );
}

function makeCkvData(
  systemId: number,
  valueDefinitionSystemIds: readonly number[],
  parameterPayloads: readonly ModuleParameterData[] = [],
): KvData {
  const ckv = new KvData({
    systemId,
    valueDefinitionSystemIds,
    uiPersistence: null,
  });
  for (const parameterData of parameterPayloads) {
    ckv.addParameterPayload(parameterData);
  }
  return ckv;
}

describe('TypeOrmSubgraphRepository VCPM CKV methods', () => {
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
    sessionId = await seedBase(ds);
    nextGeneratedId = 1000;
    qr = ds.createQueryRunner();
    await qr.connect();
  });

  afterEach(async () => {
    if (qr) await qr.release();
  });

  it('returns the VCPM instance and committed CKV summaries without payload mappings', async () => {
    await seedCkv(ds);
    await seedPayload(ds);
    const repo = makeRepo(qr, sessionId);
    await expect(
      repo.findVcpmInstance(FILE_ID, SUBGRAPH_ID),
    ).resolves.toMatchObject({
      systemId: VCPM_INSTANCE_ID,
      subgraphSystemId: SUBGRAPH_ID,
      vcpmModuleDefinitionSystemId: VCPM_DEF_ID,
    });
    await expect(repo.getAllVcpmCkvs(FILE_ID, SUBGRAPH_ID)).resolves.toEqual([
      {
        systemId: CKV_ID,
        vcpmInstanceSystemId: VCPM_INSTANCE_ID,
        valueDefinitionSystemIds: [VALUE_DEF_ID],
      },
    ]);
    await expect(
      repo.getVcpmPayloadEntries(FILE_ID, SUBGRAPH_ID, CKV_ID),
    ).resolves.toEqual([VCPM_PARAM_DEF_ID]);
  });

  it('returns no instance or CKV for an unrelated subgraph', async () => {
    const repo = makeRepo(qr, sessionId);
    await expect(repo.findVcpmInstance(FILE_ID, 9999)).resolves.toBeNull();
    await expect(repo.getAllVcpmCkvs(FILE_ID, 9999)).resolves.toEqual([]);
    await expect(
      repo.getVcpmPayloadEntries(FILE_ID, 9999, CKV_ID),
    ).resolves.toEqual([]);
  });

  it('includes staged CKV values without inserting physical child rows', async () => {
    const repo = makeRepo(qr, sessionId);
    const ckvId = 502;
    await repo.createVcpmCkv(
      makeCkvData(ckvId, [VALUE_DEF_ID]),
      VCPM_INSTANCE_ID,
      SUBGRAPH_ID,
    );
    await expect(repo.getAllVcpmCkvs(FILE_ID, SUBGRAPH_ID)).resolves.toEqual([
      {
        systemId: ckvId,
        vcpmInstanceSystemId: VCPM_INSTANCE_ID,
        valueDefinitionSystemIds: [VALUE_DEF_ID],
      },
    ]);
    await expect(
      ds.query(`SELECT * FROM vcpm_ckv_values WHERE vcpm_ckv_system_id = ?`, [
        ckvId,
      ]),
    ).resolves.toHaveLength(0);
  });

  it('excludes a staged-deleted CKV from effective summaries', async () => {
    await seedCkv(ds);
    const repo = makeRepo(qr, sessionId);
    await repo.deleteVcpmCkv(CKV_ID, VCPM_INSTANCE_ID, SUBGRAPH_ID);
    await expect(repo.getAllVcpmCkvs(FILE_ID, SUBGRAPH_ID)).resolves.toEqual(
      [],
    );
  });

  it('creates staged CKV value and default payload actions', async () => {
    const repo = makeRepo(qr, sessionId);
    const ckvId = 500;
    await repo.createVcpmCkv(
      makeCkvData(
        ckvId,
        [VALUE_DEF_ID],
        [
          new ModuleParameterData(
            asSystemId(VCPM_PARAM_DEF_ID),
            new Uint8Array([3]),
          ),
        ],
      ),
      VCPM_INSTANCE_ID,
      SUBGRAPH_ID,
    );
    const values = await ds.query(
      `SELECT * FROM vcpm_ckv_values WHERE vcpm_ckv_system_id = ?`,
      [ckvId],
    );
    expect(values).toHaveLength(0);
    const ckvAction = await ds.query(
      `SELECT new_value FROM edit_actions WHERE session_id = ? AND target_table = ? AND target_system_id = ?`,
      [sessionId, ENTITY_NAMES.VcpmCkv, ckvId],
    );
    expect(JSON.parse(ckvAction[0].new_value)).toMatchObject({
      vcpmInstanceSystemId: VCPM_INSTANCE_ID,
    });
    const valueActions = await ds.query(
      `SELECT new_value FROM edit_actions WHERE session_id = ? AND target_table = ?`,
      [sessionId, ENTITY_NAMES.VcpmCkvValues],
    );
    expect(valueActions).toHaveLength(1);
    expect(JSON.parse(valueActions[0].new_value)).toMatchObject({
      vcpmCkvSystemId: ckvId,
      valueDefSystemId: VALUE_DEF_ID,
    });
    const actions = await ds.query(
      `SELECT * FROM edit_actions WHERE session_id = ? AND target_table = ?`,
      [sessionId, ENTITY_NAMES.VcpmParameterPayload],
    );
    expect(actions).toHaveLength(1);
  });

  it('returns committed payload rows', async () => {
    await seedCkv(ds);
    await seedPayload(ds);
    const repo = makeRepo(qr, sessionId);
    await expect(
      repo.getVcpmPayloadEntries(FILE_ID, SUBGRAPH_ID, CKV_ID),
    ).resolves.toEqual([VCPM_PARAM_DEF_ID]);
  });

  it('includes staged payload creates and excludes staged deletes', async () => {
    const repo = makeRepo(qr, sessionId);
    const ckvId = 600;
    await repo.createVcpmCkv(
      makeCkvData(
        ckvId,
        [VALUE_DEF_ID],
        [
          new ModuleParameterData(
            asSystemId(VCPM_PARAM_DEF_ID),
            new Uint8Array(0),
          ),
        ],
      ),
      VCPM_INSTANCE_ID,
      SUBGRAPH_ID,
    );
    await expect(
      repo.getVcpmPayloadEntries(FILE_ID, SUBGRAPH_ID, ckvId),
    ).resolves.toEqual([VCPM_PARAM_DEF_ID]);

    await seedCkv(ds);
    await seedPayload(ds);
    await repo.deleteVcpmCkv(CKV_ID, VCPM_INSTANCE_ID, SUBGRAPH_ID);
    await expect(
      repo.getVcpmPayloadEntries(FILE_ID, SUBGRAPH_ID, CKV_ID),
    ).resolves.toEqual([]);
  });

  it('resolves parameter definitions to payload rows and supersedes prior deltas', async () => {
    await seedCkv(ds);
    await seedPayload(ds);
    const repo = makeRepo(qr, sessionId);
    await repo.setVcpmCalData(CKV_ID, VCPM_INSTANCE_ID, SUBGRAPH_ID, [
      new ModuleParameterData(
        asSystemId(VCPM_PARAM_DEF_ID),
        new Uint8Array([1]),
      ),
    ]);
    await repo.setVcpmCalData(CKV_ID, VCPM_INSTANCE_ID, SUBGRAPH_ID, [
      new ModuleParameterData(
        asSystemId(VCPM_PARAM_DEF_ID),
        new Uint8Array([2]),
      ),
    ]);
    const rows = await ds.query(
      `SELECT * FROM edit_actions WHERE session_id = ? AND target_system_id = ?`,
      [sessionId, PAYLOAD_ID],
    );
    expect(rows).toHaveLength(1);
  });

  it('keeps an existing payload visible after an overlay update', async () => {
    await seedCkv(ds);
    await seedPayload(ds);
    const repo = makeRepo(qr, sessionId);
    await repo.setVcpmCalData(CKV_ID, VCPM_INSTANCE_ID, SUBGRAPH_ID, [
      new ModuleParameterData(
        asSystemId(VCPM_PARAM_DEF_ID),
        new Uint8Array([3, 4]),
      ),
    ]);
    await expect(
      repo.getVcpmPayloadEntries(FILE_ID, SUBGRAPH_ID, CKV_ID),
    ).resolves.toEqual([VCPM_PARAM_DEF_ID]);
  });

  it('stages deletes for payloads and the CKV row', async () => {
    await seedCkv(ds);
    await seedPayload(ds);
    const repo = makeRepo(qr, sessionId);
    await repo.deleteVcpmCkv(CKV_ID, VCPM_INSTANCE_ID, SUBGRAPH_ID);
    const rows = await ds.query(
      `SELECT target_table, operation FROM edit_actions WHERE session_id = ?`,
      [sessionId],
    );
    expect(rows).toEqual(
      expect.arrayContaining([
        {
          target_table: ENTITY_NAMES.VcpmParameterPayload,
          operation: CHANGE_OPERATION.Delete,
        },
        {
          target_table: ENTITY_NAMES.VcpmCkv,
          operation: CHANGE_OPERATION.Delete,
        },
      ]),
    );
  });
});

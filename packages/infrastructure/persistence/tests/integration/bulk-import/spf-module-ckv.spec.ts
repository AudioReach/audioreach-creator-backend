/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {DataSource, EntityManager} from 'typeorm';
import type {IdGenerationPort} from '@arc/core';
import {
  SpfModule,
  KvData,
  ControlPort,
  ModuleParameterData,
  TagData,
  asSystemId,
} from '@arc/core';
import {
  setupIntegrationTest,
  teardownIntegrationTest,
  setupEachTest,
  getTestDataSource,
} from '../helpers/test-database-setup.js';
import {SpfModuleInserter} from '../../../src/persistence-typeorm-sqllite/repositories/bulk-import/spf-module/spf-module.inserter.js';

// ─── Constants ────────────────────────────────────────────────────────────────

const FILE_ID = 100;
const SUBGRAPH_ID = 10;
const CONTAINER_ID = 20;
const DEFINITION_ID = 30;
const PROCESSOR_DEF_ID = 5;
const KEY_DEF_ID = 40;
const TAG_DEF_ID = 50;
const VALUE_DEF_ID_1 = 201;
const VALUE_DEF_ID_2 = 202;
const VALUE_DEF_ID_3 = 203;

// ─── Helpers ──────────────────────────────────────────────────────────────────

async function createFkDependencies(manager: EntityManager): Promise<void> {
  await manager.insert('Project', {
    systemId: 1,
    name: 'Test Project',
    description: 'Test',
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

  await manager.insert('Subgraph', {
    systemId: SUBGRAPH_ID,
    fileSystemId: FILE_ID,
    name: 'TestSubgraph',
    naturalId: 1,
    isImported: 0,
    version: 1,
  });

  await manager.insert('Container', {
    systemId: CONTAINER_ID,
    fileSystemId: FILE_ID,
    type: 'APM',
    naturalId: 1,
    version: 1,
  });

  await manager.insert('ProcessorDefinition', {
    systemId: PROCESSOR_DEF_ID,
    fileSystemId: FILE_ID,
    naturalId: 1,
    name: 'TestProcessor',
    version: 1,
  });

  await manager.insert('SpfModuleDefinition', {
    systemId: DEFINITION_ID,
    fileSystemId: FILE_ID,
    naturalId: 1,
    name: 'TestModuleDefinition',
    processorSystemId: PROCESSOR_DEF_ID,
    version: 1,
  });

  await manager.insert('KeyDefinition', {
    systemId: KEY_DEF_ID,
    fileSystemId: FILE_ID,
    naturalId: 1,
    name: 'TestKey',
    version: 1,
  });

  await manager.insert('TagDefinition', {
    systemId: TAG_DEF_ID,
    fileSystemId: FILE_ID,
    naturalId: 1,
    name: 'Test Tag',
    isVoice: 0,
    version: 1,
  });

  for (const [systemId, valueId, valueName] of [
    [VALUE_DEF_ID_1, 1, 'v1'],
    [VALUE_DEF_ID_2, 2, 'v2'],
    [VALUE_DEF_ID_3, 3, 'v3'],
  ] as const) {
    await manager.insert('ValueDefinition', {
      systemId,
      keySystemId: KEY_DEF_ID,
      naturalId: valueId,
      name: valueName,
      version: 1,
    });
  }
}

function buildModule(
  moduleSystemId: number,
  ckvs: {id: number; values: number[]}[],
  options: {parentSystemId?: number; controlPorts?: ControlPort[]} = {},
): SpfModule {
  const module = new SpfModule({
    systemId: moduleSystemId,
    naturalId: moduleSystemId * 10,
    definitionSystemId: DEFINITION_ID,
    containerSystemId: CONTAINER_ID,
    subgraphSystemId: SUBGRAPH_ID,
    fileSystemId: FILE_ID,
    parentSystemId: options.parentSystemId,
    dataPorts: [],
    controlPorts: options.controlPorts ?? [],
  });

  for (const {id, values} of ckvs) {
    module.addModuleCkv(
      new KvData({
        systemId: id,
        valueDefinitionSystemIds: values,
        uiPersistence: null,
      }),
    );
  }
  return module;
}

function makeIdGenerator(): IdGenerationPort {
  let counter = 9000;
  return {
    getNextId: async () => ++counter,
    reserveBlock: async () => counter,
    persistLastUsedId: async () => undefined,
  };
}

async function createParameterDefinitions(
  manager: EntityManager,
  systemIds: readonly number[],
): Promise<void> {
  for (let start = 0; start < systemIds.length; start += 50) {
    await manager.insert(
      'SpfModuleParameterDefinition',
      systemIds.slice(start, start + 50).map((systemId, offset) => ({
        systemId,
        naturalId: start + offset + 1,
        name: `parameter-${systemId}`,
        description: null,
        maxSize: 1,
        pidType: 'uint32',
        isPersistent: false,
        elementsStructure: null,
        isReadOnly: false,
        toolPolicies: null,
        copySrcParamNaturalId: null,
        spfModuleDefinitionSystemId: DEFINITION_ID,
        version: 1,
      })),
    );
  }
}

// ─── Tests ────────────────────────────────────────────────────────────────────

describe('SpfModuleInserter — CKV insertion', () => {
  let dataSource: DataSource;
  let manager: EntityManager;
  let inserter: SpfModuleInserter;

  beforeAll(async () => {
    await setupIntegrationTest();
    dataSource = getTestDataSource();
  });

  afterAll(async () => {
    await teardownIntegrationTest();
  });

  beforeEach(async () => {
    await setupEachTest();
    manager = dataSource.manager;
    await createFkDependencies(manager);
    inserter = new SpfModuleInserter(manager, makeIdGenerator());
  });

  it('inserts ckv and ckv_values rows for a single CKV', async () => {
    const module = buildModule(1000, [
      {id: 200, values: [VALUE_DEF_ID_1, VALUE_DEF_ID_2, VALUE_DEF_ID_3]},
    ]);

    const result = await inserter.insert([module]);

    if (!result.ok) {
      throw new Error(
        `Expected ok=true but got errors:\n${result.errors.map(e => `${e.message}\n${e.details}`).join('\n---\n')}`,
      );
    }

    const ckvRows = await dataSource.query(
      `SELECT * FROM ckv WHERE spf_module_system_id = 1000`,
    );
    expect(ckvRows).toHaveLength(1);
    expect(ckvRows[0].system_id).toBe(200);

    const valueRows = await dataSource.query(
      `SELECT * FROM ckv_values WHERE ckv_system_id = 200 ORDER BY value_def_system_id`,
    );
    expect(valueRows).toHaveLength(3);
    expect(
      valueRows.every((row: {system_id: number}) => row.system_id > 9000),
    ).toBe(true);
    expect(
      new Set(valueRows.map((row: {system_id: number}) => row.system_id)).size,
    ).toBe(3);
    expect(
      valueRows.map(
        (r: {value_def_system_id: number}) => r.value_def_system_id,
      ),
    ).toEqual([VALUE_DEF_ID_1, VALUE_DEF_ID_2, VALUE_DEF_ID_3]);
  });

  it('persists module parent and control-port natural IDs', async () => {
    const module = buildModule(1004, [], {
      parentSystemId: 777,
      controlPorts: [
        new ControlPort({
          systemId: 1001,
          naturalId: 9,
          isStatic: false,
          nodeSystemId: 1004,
          intentSystemIds: [],
        }),
      ],
    });

    const result = await inserter.insert([module]);
    const rows = await dataSource.query(
      `SELECT n.parent_id, cp.port_id
       FROM nodes n
       INNER JOIN control_ports cp ON cp.node_system_id = n.system_id
       WHERE n.system_id = ?`,
      [1004],
    );

    expect(result.ok).toBe(true);
    expect(rows).toEqual([{parent_id: 777, port_id: 9}]);
  });

  it('inserts separate ckv_values rows for two CKVs with different value sets', async () => {
    const module = buildModule(1001, [
      {id: 210, values: [VALUE_DEF_ID_1, VALUE_DEF_ID_2, VALUE_DEF_ID_3]},
      {id: 211, values: [VALUE_DEF_ID_1, VALUE_DEF_ID_2]},
    ]);

    const result = await inserter.insert([module]);

    if (!result.ok) {
      throw new Error(
        `Expected ok=true but got errors:\n${result.errors.map(e => `${e.message}\n${e.details}`).join('\n---\n')}`,
      );
    }

    const ckvRows = await dataSource.query(
      `SELECT * FROM ckv WHERE spf_module_system_id = 1001 ORDER BY system_id`,
    );
    expect(ckvRows).toHaveLength(2);

    const valuesForCkv210 = await dataSource.query(
      `SELECT * FROM ckv_values WHERE ckv_system_id = 210`,
    );
    expect(valuesForCkv210).toHaveLength(3);

    const valuesForCkv211 = await dataSource.query(
      `SELECT * FROM ckv_values WHERE ckv_system_id = 211`,
    );
    expect(valuesForCkv211).toHaveLength(2);
  });

  it('inserts more than 1,000 ckv_values rows in metadata-sized batches', async () => {
    const valueDefSystemIds = Array.from(
      {length: 1001},
      (_, index) => 20_000 + index,
    );

    for (let index = 0; index < valueDefSystemIds.length; index += 500) {
      await manager.insert(
        'ValueDefinition',
        valueDefSystemIds.slice(index, index + 500).map((systemId, offset) => ({
          systemId,
          keySystemId: KEY_DEF_ID,
          naturalId: 10_000 + index + offset,
          name: `large-value-${index + offset}`,
          version: 1,
        })),
      );
    }

    const result = await inserter.insert([
      buildModule(1005, [{id: 240, values: valueDefSystemIds}]),
    ]);

    expect(result.ok).toBe(true);
    expect(
      await dataSource.query(
        `SELECT system_id FROM ckv_values WHERE ckv_system_id = 240`,
      ),
    ).toHaveLength(valueDefSystemIds.length);
  });

  it('rolls back ckv row and reports failure when a value FK does not exist', async () => {
    const NON_EXISTENT_VALUE_ID = 9999;
    const module = buildModule(1002, [
      {id: 220, values: [VALUE_DEF_ID_1, NON_EXISTENT_VALUE_ID]},
    ]);

    const result = await inserter.insert([module]);

    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('expected failure');
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0].message).toContain('systemId=1002');
    expect(result.errors[0].details).toContain('CKV');

    // ckv row must be deleted on rollback
    const ckvRows = await dataSource.query(
      `SELECT * FROM ckv WHERE system_id = 220`,
    );
    expect(ckvRows).toHaveLength(0);

    // no partial values left
    const valueRows = await dataSource.query(
      `SELECT * FROM ckv_values WHERE ckv_system_id = 220`,
    );
    expect(valueRows).toHaveLength(0);
  });

  it('removes a CKV when a later ckv_values batch fails', async () => {
    const validValueDefIds = Array.from(
      {length: 333},
      (_, index) => 40_000 + index,
    );
    const NON_EXISTENT_VALUE_ID = 99_999;

    for (let start = 0; start < validValueDefIds.length; start += 100) {
      await manager.insert(
        'ValueDefinition',
        validValueDefIds.slice(start, start + 100).map((systemId, offset) => ({
          systemId,
          keySystemId: KEY_DEF_ID,
          naturalId: 30_000 + start + offset,
          name: `later-failure-value-${start + offset}`,
          version: 1,
        })),
      );
    }

    const result = await inserter.insert([
      buildModule(1006, [
        {id: 250, values: [...validValueDefIds, NON_EXISTENT_VALUE_ID]},
      ]),
    ]);

    expect(result.ok).toBe(false);
    expect(
      await dataSource.query(`SELECT * FROM ckv WHERE system_id = 250`),
    ).toHaveLength(0);
    expect(
      await dataSource.query(
        `SELECT * FROM ckv_values WHERE ckv_system_id = 250`,
      ),
    ).toHaveLength(0);
  });

  it('removes a CKV when a later parameter payload batch fails', async () => {
    const validParameterIds = Array.from(
      {length: 199},
      (_, index) => 50_000 + index,
    );
    const NON_EXISTENT_PARAMETER_ID = 99_998;
    await createParameterDefinitions(manager, validParameterIds);

    const module = buildModule(1007, [{id: 260, values: [VALUE_DEF_ID_1]}]);
    const ckv = module.ckvs[0]!;
    for (const parameterId of validParameterIds) {
      ckv.addParameterPayload(
        new ModuleParameterData(asSystemId(parameterId), new Uint8Array([1])),
      );
    }
    ckv.addParameterPayload(
      new ModuleParameterData(
        asSystemId(NON_EXISTENT_PARAMETER_ID),
        new Uint8Array([2]),
      ),
    );

    const result = await inserter.insert([module]);

    expect(result.ok).toBe(false);
    expect(
      await dataSource.query(`SELECT * FROM ckv WHERE system_id = 260`),
    ).toHaveLength(0);
    expect(
      await dataSource.query(
        `SELECT * FROM ckv_values WHERE ckv_system_id = 260`,
      ),
    ).toHaveLength(0);
    expect(
      await dataSource.query(
        `SELECT * FROM ckv_parameter_payload WHERE ckv_system_id = 260`,
      ),
    ).toHaveLength(0);
  });

  it('isolates failure - good CKV survives a mixed batch with a bad value FK', async () => {
    const NON_EXISTENT_VALUE_ID = 9999;
    const validValueDefIds = Array.from(
      {length: 332},
      (_, index) => 30_000 + index,
    );

    for (let index = 0; index < validValueDefIds.length; index += 500) {
      await manager.insert(
        'ValueDefinition',
        validValueDefIds.slice(index, index + 500).map((systemId, offset) => ({
          systemId,
          keySystemId: KEY_DEF_ID,
          naturalId: 20_000 + index + offset,
          name: `fallback-value-${index + offset}`,
          version: 1,
        })),
      );
    }

    const module = buildModule(1003, [
      {id: 230, values: [VALUE_DEF_ID_1]}, // valid
      {id: 231, values: [NON_EXISTENT_VALUE_ID]}, // bad FK
    ]);

    const result = await inserter.insert([module]);

    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('expected failure');
    expect(result.errors).toHaveLength(1);

    // CKV 230 (valid) must exist with its value
    const validCkvRows = await dataSource.query(
      `SELECT * FROM ckv WHERE system_id = 230`,
    );
    expect(validCkvRows).toHaveLength(1);

    const validValueRows = await dataSource.query(
      `SELECT * FROM ckv_values WHERE ckv_system_id = 230`,
    );
    expect(validValueRows).toHaveLength(1);

    // CKV 231 (bad) must be rolled back
    const badCkvRows = await dataSource.query(
      `SELECT * FROM ckv WHERE system_id = 231`,
    );
    expect(badCkvRows).toHaveLength(0);

    const badValueRows = await dataSource.query(
      `SELECT * FROM ckv_values WHERE ckv_system_id = 231`,
    );
    expect(badValueRows).toHaveLength(0);
  });

  it('inserts more than 1000 CKV value links without exceeding SQLite expression depth', async () => {
    const modules = Array.from({length: 1001}, (_, index) =>
      buildModule(10_000 + index, [
        {
          id: 30_000 + index,
          values: [VALUE_DEF_ID_1],
        },
      ]),
    );

    const result = await inserter.insert(modules);

    expect(result.ok).toBe(true);
    const valueRows = await dataSource.query(
      `SELECT * FROM ckv_values WHERE ckv_system_id >= 30000`,
    );
    expect(valueRows).toHaveLength(1001);
  });

  it('inserts more than 1000 TKV value links without exceeding SQLite expression depth', async () => {
    const modules = Array.from({length: 1001}, (_, index) => {
      const module = buildModule(10_000 + index, []);
      const tagData = new TagData({
        systemId: 20_000 + index,
        tagDefinitionSystemId: TAG_DEF_ID,
      });
      tagData.addTkv(
        new KvData({
          systemId: 30_000 + index,
          valueDefinitionSystemIds: [VALUE_DEF_ID_1],
          uiPersistence: null,
        }),
      );
      module.addTagData(tagData);
      return module;
    });

    const result = await inserter.insert(modules);

    expect(result.ok).toBe(true);
    const valueRows = await dataSource.query(
      `SELECT * FROM tkv_values WHERE tkv_system_id >= 30000`,
    );
    expect(valueRows).toHaveLength(1001);
  });
});

describe('SpfModuleInserter — CKV policy insertion (REQ-POL-UP-04)', () => {
  let dataSource: DataSource;
  let manager: EntityManager;
  let inserter: SpfModuleInserter;

  beforeAll(async () => {
    await setupIntegrationTest();
    dataSource = getTestDataSource();
  });

  afterAll(async () => {
    await teardownIntegrationTest();
  });

  beforeEach(async () => {
    await setupEachTest();
    manager = dataSource.manager;
    await createFkDependencies(manager);
    inserter = new SpfModuleInserter(manager, makeIdGenerator());
  });

  async function policyRows(
    moduleSystemId: number,
  ): Promise<{system_id: number; parameter_system_id: number}[]> {
    return dataSource.query(
      `SELECT system_id, parameter_system_id FROM ckv_supported_parameter
       WHERE spf_module_system_id = ? ORDER BY parameter_system_id`,
      [moduleSystemId],
    );
  }

  it('inserts one ckv_supported_parameter row per policy parameter', async () => {
    await createParameterDefinitions(manager, [60_001, 60_002]);
    const module = buildModule(1100, [{id: 300, values: [VALUE_DEF_ID_1]}]);
    module.setCkvSupportedParameters([60_002, 60_001]);

    const result = await inserter.insert([module]);

    expect(result.ok).toBe(true);
    const rows = await policyRows(1100);
    expect(rows.map(r => r.parameter_system_id)).toEqual([60_001, 60_002]);
    expect(rows.every(r => r.system_id > 9000)).toBe(true);
  });

  it('inserts no rows for a module with an empty policy (REQ-POL-UP-03)', async () => {
    const module = buildModule(1101, []);

    const result = await inserter.insert([module]);

    expect(result.ok).toBe(true);
    expect(await policyRows(1101)).toHaveLength(0);
  });

  it('skips policy rows of a module whose spf_modules row failed', async () => {
    await createParameterDefinitions(manager, [60_011]);
    const good = buildModule(1102, []);
    good.setCkvSupportedParameters([60_011]);
    // A definition FK that does not exist makes the spf_modules row fail.
    const bad = new SpfModule({
      systemId: 1103,
      naturalId: 11030,
      definitionSystemId: 99_999,
      containerSystemId: CONTAINER_ID,
      subgraphSystemId: SUBGRAPH_ID,
      fileSystemId: FILE_ID,
      dataPorts: [],
      controlPorts: [],
    });
    bad.setCkvSupportedParameters([60_011]);

    const result = await inserter.insert([good, bad]);

    expect(result.ok).toBe(false);
    expect(await policyRows(1102)).toHaveLength(1);
    expect(await policyRows(1103)).toHaveLength(0);
  });

  it('reports a failed policy row and keeps the module and its other rows', async () => {
    await createParameterDefinitions(manager, [60_021]);
    const NON_EXISTENT_PARAMETER_ID = 99_997;
    const module = buildModule(1104, [{id: 310, values: [VALUE_DEF_ID_1]}]);
    module.setCkvSupportedParameters([60_021, NON_EXISTENT_PARAMETER_ID]);

    const result = await inserter.insert([module]);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.map(e => e.details).join('\n')).toContain(
        'CKV Supported Parameter',
      );
    }
    expect((await policyRows(1104)).map(r => r.parameter_system_id)).toEqual([
      60_021,
    ]);
    expect(
      await dataSource.query(`SELECT * FROM ckv WHERE system_id = 310`),
    ).toHaveLength(1);
  });
});

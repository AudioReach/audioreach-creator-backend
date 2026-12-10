/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {DataSource} from 'typeorm';
import {TypeOrmBulkReadQueryService} from '../../../src/persistence-typeorm-sqllite/queries/bulk-read/typeorm-bulk-read-query-service.js';
import {ENTITY_NAMES} from '../../../src/persistence-typeorm-sqllite/entity-schema/entity-table-names.js';
import {
  setupIntegrationTest,
  teardownIntegrationTest,
  setupEachTest,
  getTestDataSource,
} from '../helpers/test-database-setup.js';

/**
 * readTagData relies on the TKV values query to put each TKV's values in the
 * tag's definition key order (tag key link system id order), not insertion or
 * key id order.
 */
describe('TypeOrmBulkReadQueryService - readTagData key order', () => {
  let dataSource: DataSource;
  let service: TypeOrmBulkReadQueryService;
  let fileSystemId: number;

  const TAG_DEF = 500;
  const KEY_10 = 10;
  const KEY_20 = 20;
  const KEY_30 = 30;
  const VAL_10 = 11;
  const VAL_20 = 21;
  const VAL_30 = 31;
  const MAP_ID = 700;
  const TKV_ID = 800;

  const insert = (entity: string, rows: object[]) =>
    dataSource.getRepository(entity).insert(rows);

  beforeAll(async () => {
    await setupIntegrationTest();
    dataSource = getTestDataSource();
    service = new TypeOrmBulkReadQueryService(dataSource);
  });

  afterAll(async () => {
    await teardownIntegrationTest();
  });

  beforeEach(async () => {
    await setupEachTest();

    const project = await dataSource.getRepository(ENTITY_NAMES.Project).save({
      name: 'Test Project',
      description: 'readTagData key order',
      type: 'Offline',
    });
    const file = await dataSource.getRepository(ENTITY_NAMES.ArcDbFile).save({
      projectSystemId: project.systemId,
      fileName: JSON.stringify({acdb: 'test.acdb', awsp: 'test.awsp'}),
      description: 'readTagData key order',
      metadata: '{}',
      isTarget: false,
      lastReservedId: 0,
      openStatus: 'READY',
      headerVersion: 1,
      acdbVersionMajor: 1,
      acdbVersionMinor: 0,
      acdbVersionRevision: 0,
      acdbVersionCplInfo: 0,
      codecInfos: JSON.stringify([]),
      modifiedDate: Date.now(),
      oemInfo: 'Test OEM',
    });
    fileSystemId = file.systemId;

    // The module's container and definition are not read by readTagData.
    await dataSource.query('PRAGMA foreign_keys = OFF');

    await insert(ENTITY_NAMES.KeyDefinition, [
      {systemId: KEY_10, fileSystemId, naturalId: 0x10, name: 'Key10'},
      {systemId: KEY_20, fileSystemId, naturalId: 0x20, name: 'Key20'},
      {systemId: KEY_30, fileSystemId, naturalId: 0x30, name: 'Key30'},
    ]);
    await insert(ENTITY_NAMES.ValueDefinition, [
      {systemId: VAL_10, keySystemId: KEY_10, naturalId: 0xa0, name: 'Val10'},
      {systemId: VAL_20, keySystemId: KEY_20, naturalId: 0xb0, name: 'Val20'},
      {systemId: VAL_30, keySystemId: KEY_30, naturalId: 0xc0, name: 'Val30'},
    ]);
    await insert(ENTITY_NAMES.TagDefinition, [
      {
        systemId: TAG_DEF,
        fileSystemId,
        naturalId: 0x1000,
        name: 'Tag',
        isVoice: false,
      },
    ]);
    // Definition order is key 0x20 then key 0x10 (non-ascending).
    await insert(ENTITY_NAMES.TagKeyDefLink, [
      {
        systemId: 600,
        tagDefinitionSystemId: TAG_DEF,
        keyReferenceSystemId: KEY_20,
      },
      {
        systemId: 601,
        tagDefinitionSystemId: TAG_DEF,
        keyReferenceSystemId: KEY_10,
      },
    ]);
    await insert(ENTITY_NAMES.Subgraph, [
      {
        systemId: 400,
        fileSystemId,
        naturalId: 0x5000,
        name: 'Subgraph',
        isImported: false,
      },
    ]);
    await insert(ENTITY_NAMES.SpfModule, [
      {
        systemId: 450,
        fileSystemId,
        naturalId: 0x7000,
        subgraphSystemId: 400,
        containerSystemId: 9999,
        definitionSystemId: 9998,
      },
    ]);
    await insert(ENTITY_NAMES.ModuleTagIdMap, [
      {
        systemId: MAP_ID,
        spfModuleSystemId: 450,
        tagDefinitionSystemId: TAG_DEF,
      },
    ]);
    await insert(ENTITY_NAMES.Tkv, [
      {systemId: TKV_ID, moduleTagIdMapSystemId: MAP_ID},
    ]);
  });

  afterEach(async () => {
    await dataSource.query('PRAGMA foreign_keys = ON');
  });

  it('returns tagKeyValues in tag key link order, not insertion or key order', async () => {
    // Inserted in key 0x10, 0x20 order: the opposite of the definition order.
    await insert(ENTITY_NAMES.TkvValues, [
      {systemId: 900, tkvSystemId: TKV_ID, valueDefSystemId: VAL_10},
      {systemId: 901, tkvSystemId: TKV_ID, valueDefSystemId: VAL_20},
    ]);

    const result = await service.readTagData(fileSystemId);

    expect(result).toHaveLength(1);
    expect(result[0].numTagKeyValues).toBe(2);
    expect(result[0].tkvs[0].tagKeyValues).toEqual([0xb0, 0xa0]);
  });

  it("throws when a TKV value's key is not one of the tag's keys", async () => {
    await insert(ENTITY_NAMES.TkvValues, [
      {systemId: 900, tkvSystemId: TKV_ID, valueDefSystemId: VAL_20},
      {systemId: 901, tkvSystemId: TKV_ID, valueDefSystemId: VAL_30},
    ]);

    await expect(service.readTagData(fileSystemId)).rejects.toThrow(
      /key 0x30, which is not one of the tag's keys/,
    );
  });
});

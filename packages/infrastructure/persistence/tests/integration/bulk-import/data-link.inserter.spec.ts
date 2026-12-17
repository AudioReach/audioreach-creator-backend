/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {DataSource, EntityManager} from 'typeorm';
import {
  DataLink,
  SubsystemDataLink,
  DATA_LINK_TYPE,
  PORT_IO_TYPE,
  INSERT_FAILURE_PART,
} from '@arc/core';
import {
  setupIntegrationTest,
  teardownIntegrationTest,
  setupEachTest,
  getTestDataSource,
} from '../helpers/test-database-setup.js';
import {DataLinkInserter} from '../../../src/persistence-typeorm-sqllite/repositories/bulk-import/data-link/data-link.inserter.js';

// ─── Constants ────────────────────────────────────────────────────────────────

const FILE_ID = 100;
const SUBGRAPH_ID = 400;
const NODE_A_ID = 200;
const NODE_B_ID = 201;
const SRC_PORT_ID = 300;
const DST_PORT_ID = 301;

// Subsystem node and its boundary ports (used in SLS tests)
const SUBSYSTEM_NODE_ID = 210;
const SLS_OUTPUT_INPUT_PORT_ID = 310;
const SLS_INPUT_OUTPUT_PORT_ID = 311;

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
    naturalId: 1,
    name: 'test-subgraph',
    isImported: 0,
    fileSystemId: FILE_ID,
    version: 1,
  });

  await manager.insert('Node', {
    systemId: NODE_A_ID,
    type: 'module',
    fileSystemId: FILE_ID,
    version: 1,
  });

  await manager.insert('Node', {
    systemId: NODE_B_ID,
    type: 'module',
    fileSystemId: FILE_ID,
    version: 1,
  });

  await manager.insert('DataPort', {
    systemId: SRC_PORT_ID,
    naturalId: 1,
    portIoType: PORT_IO_TYPE.Output,
    isStatic: 1,
    nodeSystemId: NODE_A_ID,
    version: 1,
  });

  await manager.insert('DataPort', {
    systemId: DST_PORT_ID,
    naturalId: 2,
    portIoType: PORT_IO_TYPE.Input,
    isStatic: 1,
    nodeSystemId: NODE_B_ID,
    version: 1,
  });

  await manager.insert('Node', {
    systemId: SUBSYSTEM_NODE_ID,
    type: 'subsystem',
    fileSystemId: FILE_ID,
    version: 1,
  });

  await manager.insert('DataPort', {
    systemId: SLS_OUTPUT_INPUT_PORT_ID,
    naturalId: 1,
    portIoType: PORT_IO_TYPE.OutputInput,
    isStatic: 0,
    nodeSystemId: SUBSYSTEM_NODE_ID,
    version: 1,
  });

  await manager.insert('DataPort', {
    systemId: SLS_INPUT_OUTPUT_PORT_ID,
    naturalId: 2,
    portIoType: PORT_IO_TYPE.InputOutput,
    isStatic: 0,
    nodeSystemId: SUBSYSTEM_NODE_ID,
    version: 1,
  });
}

function buildDataLink(
  systemId: number,
  srcPortSystemId = SRC_PORT_ID,
  dstPortSystemId = DST_PORT_ID,
  subsystemDataLinks?: SubsystemDataLink[],
): DataLink {
  return new DataLink({
    systemId,
    sourceNodeSystemId: NODE_A_ID,
    destinationNodeSystemId: NODE_B_ID,
    sourcePortSystemId: srcPortSystemId,
    destinationPortSystemId: dstPortSystemId,
    linkType: DATA_LINK_TYPE.Normal,
    sourceSubgraphSystemId: SUBGRAPH_ID,
    destSubgraphSystemId: SUBGRAPH_ID,
    fileSystemId: FILE_ID,
    subsystemDataLinks,
  });
}

function buildSls(
  systemId: number,
  srcNodeId: number,
  dstNodeId: number,
  srcPortId: number,
  dstPortId: number,
  dataLinkSystemId: number,
): SubsystemDataLink {
  return new SubsystemDataLink({
    systemId,
    sourceNodeSystemId: srcNodeId,
    destinationNodeSystemId: dstNodeId,
    sourcePortSystemId: srcPortId,
    destinationPortSystemId: dstPortId,
    dataLinkSystemId,
    fileSystemId: FILE_ID,
    linkType: DATA_LINK_TYPE.Normal,
  });
}

// ─── Tests ────────────────────────────────────────────────────────────────────

describe('DataLinkInserter', () => {
  let dataSource: DataSource;
  let manager: EntityManager;
  let inserter: DataLinkInserter;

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
    inserter = new DataLinkInserter(manager);
  });

  it('returns okBulkInsert for empty input', async () => {
    const result = await inserter.insert([]);
    expect(result.ok).toBe(true);
  });

  it('inserts a single data link row', async () => {
    const result = await inserter.insert([buildDataLink(1000)]);

    expect(result.ok).toBe(true);

    const rows = await dataSource.query(
      `SELECT * FROM data_links WHERE system_id = 1000`,
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].source_node_system_id).toBe(NODE_A_ID);
    expect(rows[0].destination_node_system_id).toBe(NODE_B_ID);
    expect(rows[0].source_port_system_id).toBe(SRC_PORT_ID);
    expect(rows[0].destination_port_system_id).toBe(DST_PORT_ID);
    expect(rows[0].file_system_id).toBe(FILE_ID);
    expect(rows[0].link_type).toBe('NORMAL');
  });

  it('inserts multiple data links', async () => {
    await manager.insert('Node', {
      systemId: 202,
      type: 'module',
      fileSystemId: FILE_ID,
      version: 1,
    });
    await manager.insert('Node', {
      systemId: 203,
      type: 'module',
      fileSystemId: FILE_ID,
      version: 1,
    });
    await manager.insert('DataPort', {
      systemId: 302,
      naturalId: 3,
      portIoType: PORT_IO_TYPE.Output,
      isStatic: 1,
      nodeSystemId: 202,
      version: 1,
    });
    await manager.insert('DataPort', {
      systemId: 303,
      naturalId: 4,
      portIoType: PORT_IO_TYPE.Input,
      isStatic: 1,
      nodeSystemId: 203,
      version: 1,
    });

    const link1 = new DataLink({
      systemId: 1001,
      sourceNodeSystemId: NODE_A_ID,
      destinationNodeSystemId: NODE_B_ID,
      sourcePortSystemId: SRC_PORT_ID,
      destinationPortSystemId: DST_PORT_ID,
      linkType: DATA_LINK_TYPE.Normal,
      sourceSubgraphSystemId: SUBGRAPH_ID,
      destSubgraphSystemId: SUBGRAPH_ID,
      fileSystemId: FILE_ID,
    });
    const link2 = new DataLink({
      systemId: 1002,
      sourceNodeSystemId: 202,
      destinationNodeSystemId: 203,
      sourcePortSystemId: 302,
      destinationPortSystemId: 303,
      linkType: DATA_LINK_TYPE.InterUsecase,
      sourceSubgraphSystemId: SUBGRAPH_ID,
      destSubgraphSystemId: SUBGRAPH_ID,
      fileSystemId: FILE_ID,
    });

    const result = await inserter.insert([link1, link2]);

    expect(result.ok).toBe(true);

    const rows = await dataSource.query(
      `SELECT system_id, link_type FROM data_links ORDER BY system_id`,
    );
    expect(rows).toHaveLength(2);
    expect(rows[0].system_id).toBe(1001);
    expect(rows[0].link_type).toBe('NORMAL');
    expect(rows[1].system_id).toBe(1002);
    expect(rows[1].link_type).toBe('INTER_USECASE');
  });

  it('reports failure when source port FK does not exist', async () => {
    const link = buildDataLink(1003, 9999, DST_PORT_ID);

    const result = await inserter.insert([link]);

    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('expected failure');
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0].parentSaved).toBe(false);
    expect(result.errors[0].failures[0].part).toBeUndefined();

    const rows = await dataSource.query(
      `SELECT * FROM data_links WHERE system_id = 1003`,
    );
    expect(rows).toHaveLength(0);
  });

  it('isolates failure — valid link inserted when sibling fails', async () => {
    await manager.insert('Node', {
      systemId: 204,
      type: 'module',
      fileSystemId: FILE_ID,
      version: 1,
    });
    await manager.insert('Node', {
      systemId: 205,
      type: 'module',
      fileSystemId: FILE_ID,
      version: 1,
    });
    await manager.insert('DataPort', {
      systemId: 304,
      naturalId: 5,
      portIoType: PORT_IO_TYPE.Output,
      isStatic: 1,
      nodeSystemId: 204,
      version: 1,
    });
    await manager.insert('DataPort', {
      systemId: 305,
      naturalId: 6,
      portIoType: PORT_IO_TYPE.Input,
      isStatic: 1,
      nodeSystemId: 205,
      version: 1,
    });

    const good = new DataLink({
      systemId: 1004,
      sourceNodeSystemId: 204,
      destinationNodeSystemId: 205,
      sourcePortSystemId: 304,
      destinationPortSystemId: 305,
      linkType: DATA_LINK_TYPE.Normal,
      sourceSubgraphSystemId: SUBGRAPH_ID,
      destSubgraphSystemId: SUBGRAPH_ID,
      fileSystemId: FILE_ID,
    });
    const bad = buildDataLink(1005, 9999, DST_PORT_ID);

    const result = await inserter.insert([good, bad]);

    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('expected failure');
    expect(result.errors).toHaveLength(1);

    const goodRow = await dataSource.query(
      `SELECT * FROM data_links WHERE system_id = 1004`,
    );
    expect(goodRow).toHaveLength(1);

    const badRow = await dataSource.query(
      `SELECT * FROM data_links WHERE system_id = 1005`,
    );
    expect(badRow).toHaveLength(0);
  });

  it('inserts SLS children when parent DataLink succeeds', async () => {
    const link = buildDataLink(1006, SRC_PORT_ID, DST_PORT_ID, [
      buildSls(
        2001,
        NODE_A_ID,
        SUBSYSTEM_NODE_ID,
        SRC_PORT_ID,
        SLS_OUTPUT_INPUT_PORT_ID,
        1006,
      ),
      buildSls(
        2002,
        SUBSYSTEM_NODE_ID,
        NODE_B_ID,
        SLS_INPUT_OUTPUT_PORT_ID,
        DST_PORT_ID,
        1006,
      ),
    ]);

    const result = await inserter.insert([link]);

    expect(result.ok).toBe(true);

    const slsRows = await dataSource.query(
      `SELECT system_id, data_link_system_id FROM subsystem_data_links ORDER BY system_id`,
    );
    expect(slsRows).toHaveLength(2);
    expect(slsRows[0].system_id).toBe(2001);
    expect(slsRows[0].data_link_system_id).toBe(1006);
    expect(slsRows[1].system_id).toBe(2002);
    expect(slsRows[1].data_link_system_id).toBe(1006);
  });

  it('reports the SLS part and keeps the parent DataLink when an SLS row fails', async () => {
    const link = buildDataLink(1008, SRC_PORT_ID, DST_PORT_ID, [
      buildSls(2004, NODE_A_ID, SUBSYSTEM_NODE_ID, SRC_PORT_ID, 9999, 1008),
    ]);

    const result = await inserter.insert([link]);

    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('expected failure');
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toMatchObject({
      systemId: 1008,
      parentSaved: true,
      failures: [{part: INSERT_FAILURE_PART.SUBSYSTEM_DATA_LINK}],
    });

    const linkRows = await dataSource.query(
      `SELECT * FROM data_links WHERE system_id = 1008`,
    );
    expect(linkRows).toHaveLength(1);
  });

  it('skips SLS children when parent DataLink fails', async () => {
    const link = buildDataLink(1007, 9999, DST_PORT_ID, [
      buildSls(
        2003,
        NODE_A_ID,
        SUBSYSTEM_NODE_ID,
        SRC_PORT_ID,
        SLS_OUTPUT_INPUT_PORT_ID,
        1007,
      ),
    ]);

    const result = await inserter.insert([link]);

    expect(result.ok).toBe(false);

    const slsRows = await dataSource.query(
      `SELECT * FROM subsystem_data_links WHERE system_id = 2003`,
    );
    expect(slsRows).toHaveLength(0);
  });
});

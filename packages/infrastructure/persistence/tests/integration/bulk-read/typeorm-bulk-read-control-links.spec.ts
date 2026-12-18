/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {DataSource} from 'typeorm';
import {CONTROL_LINK_TYPE} from '@arc/core';
import {TypeOrmBulkReadQueryService} from '../../../src/persistence-typeorm-sqllite/queries/bulk-read/typeorm-bulk-read-query-service.js';
import {
  setupIntegrationTest,
  teardownIntegrationTest,
  setupEachTest,
  getTestDataSource,
} from '../helpers/test-database-setup.js';

/**
 * Download placement of control links:
 * - same-subgraph links go in that subgraph's block;
 * - cross-subgraph INTER_USECASE links go in both endpoint subgraphs' blocks
 *   (isInterGraph = true, heap and intents preserved), never in SG-pair data;
 * - cross-subgraph NORMAL links go only in SG-pair data.
 */

const FILE_ID = 100;
const SG_A = {systemId: 400, naturalId: 0x1001};
const SG_B = {systemId: 401, naturalId: 0x1002};
const MOD_A = {systemId: 201, instanceId: 0x7001, sg: SG_A};
const MOD_B = {systemId: 202, instanceId: 0x7002, sg: SG_B};
const MOD_A2 = {systemId: 203, instanceId: 0x7003, sg: SG_A};
const CONTAINER_SYSTEM_ID = 500;
const DEFINITION_SYSTEM_ID = 501;
const HEAP_ID = 3;
const SHARED_INTENT = 0x08001234;

let nextPortSystemId = 300;
let nextPortId = 1;
let nextIntentSystemId = 600;

async function seedBase(ds: DataSource): Promise<void> {
  await ds.query(
    `INSERT INTO projects (system_id, name, description, type) VALUES (1, 'P', '', 'Offline')`,
  );
  await ds.query(
    `INSERT INTO files (system_id, project_system_id, file_name, description, metadata, isTarget, last_reserved_id) VALUES (?, 1, 'f.acdb', '', '{}', 0, 0)`,
    [FILE_ID],
  );
  for (const sg of [SG_A, SG_B]) {
    await ds.query(
      `INSERT INTO subgraphs (system_id, name, subgraph_id, is_imported, file_system_id) VALUES (?, ?, ?, 0, ?)`,
      [sg.systemId, `sg${sg.naturalId}`, sg.naturalId, FILE_ID],
    );
  }
  // readSubgraphData also builds module entries, which need a container and
  // a definition. FK checks are off while seeding, so no processor row.
  await ds.query(
    `INSERT INTO containers (system_id, container_id, file_system_id) VALUES (?, ?, ?)`,
    [CONTAINER_SYSTEM_ID, 0x4001, FILE_ID],
  );
  await ds.query(
    `INSERT INTO spf_module_definitions (system_id, module_definition_id, name, file_system_id, processor_system_id) VALUES (?, ?, 'mod', ?, 1)`,
    [DEFINITION_SYSTEM_ID, 0x07001000, FILE_ID],
  );
  for (const mod of [MOD_A, MOD_B, MOD_A2]) {
    await ds.query(
      `INSERT INTO nodes (system_id, type, parent_id, file_system_id) VALUES (?, 'module', NULL, ?)`,
      [mod.systemId, FILE_ID],
    );
    await ds.query(
      `INSERT INTO spf_modules (system_id, instance_id, subgraph_system_id, container_system_id, definition_system_id, file_system_id) VALUES (?, ?, ?, ?, ?, ?)`,
      [
        mod.systemId,
        mod.instanceId,
        mod.sg.systemId,
        CONTAINER_SYSTEM_ID,
        DEFINITION_SYSTEM_ID,
        FILE_ID,
      ],
    );
  }
}

async function seedPort(
  ds: DataSource,
  nodeSystemId: number,
  intentIds: readonly number[],
): Promise<{systemId: number; portId: number}> {
  const systemId = nextPortSystemId++;
  const portId = nextPortId++;
  await ds.query(
    `INSERT INTO control_ports (system_id, port_id, is_static, node_system_id) VALUES (?, ?, 1, ?)`,
    [systemId, portId, nodeSystemId],
  );
  for (const intentId of intentIds) {
    await ds.query(
      `INSERT INTO intents (system_id, intent_id, control_port_system_id) VALUES (?, ?, ?)`,
      [nextIntentSystemId++, intentId, systemId],
    );
  }
  return {systemId, portId};
}

async function seedControlLink(
  ds: DataSource,
  systemId: number,
  linkType: string,
  modA: typeof MOD_A,
  modB: typeof MOD_A,
): Promise<{portAId: number; portBId: number}> {
  // Port A has an extra intent so the intersection is exercised.
  const portA = await seedPort(ds, modA.systemId, [SHARED_INTENT, 0x0800aaaa]);
  const portB = await seedPort(ds, modB.systemId, [SHARED_INTENT]);
  await ds.query(
    `INSERT INTO control_links (system_id, file_system_id, peer_nodeA_system_id, peer_nodeB_system_id, nodeA_port_system_id, nodeB_port_system_id, heap_id, link_type, source_subgraph_system_id, dest_subgraph_system_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      systemId,
      FILE_ID,
      modA.systemId,
      modB.systemId,
      portA.systemId,
      portB.systemId,
      HEAP_ID,
      linkType,
      modA.sg.systemId,
      modB.sg.systemId,
    ],
  );
  return {portAId: portA.portId, portBId: portB.portId};
}

describe('TypeOrmBulkReadQueryService - control link placement (integration)', () => {
  let ds: DataSource;
  let service: TypeOrmBulkReadQueryService;

  beforeAll(async () => {
    await setupIntegrationTest();
  });
  afterAll(async () => {
    await teardownIntegrationTest();
  });
  beforeEach(async () => {
    await setupEachTest();
    nextPortSystemId = 300;
    nextPortId = 1;
    nextIntentSystemId = 600;
    ds = getTestDataSource();
    service = new TypeOrmBulkReadQueryService(ds);
    await ds.query('PRAGMA foreign_keys = OFF');
  });

  async function finishSeeding(): Promise<void> {
    await ds.query('PRAGMA foreign_keys = ON');
  }

  function controlLinksOf(
    subgraphs: Awaited<ReturnType<typeof service.readSubgraphData>>,
    sgNaturalId: number,
  ) {
    return subgraphs.find(s => s.naturalId === sgNaturalId)?.controlLinks;
  }

  it('writes a cross-subgraph INTER_USECASE link under both endpoint subgraphs and not in SG-pair data', async () => {
    await seedBase(ds);
    const {portAId, portBId} = await seedControlLink(
      ds,
      2001,
      CONTROL_LINK_TYPE.InterUsecase,
      MOD_A,
      MOD_B,
    );
    await finishSeeding();

    const subgraphs = await service.readSubgraphData(FILE_ID);
    const expected = {
      peer1InstanceNaturalId: MOD_A.instanceId,
      peer1PortNaturalId: portAId,
      peer2InstanceNaturalId: MOD_B.instanceId,
      peer2PortNaturalId: portBId,
      isInterGraph: true,
      heapId: HEAP_ID,
      intentIds: [SHARED_INTENT],
    };
    expect(controlLinksOf(subgraphs, SG_A.naturalId)).toEqual([expected]);
    expect(controlLinksOf(subgraphs, SG_B.naturalId)).toEqual([expected]);

    const pairs = await service.readSubgraphPairLinks(FILE_ID);
    expect(pairs.flatMap(p => p.controlLinks)).toEqual([]);
  });

  it('writes a cross-subgraph NORMAL link only in SG-pair data', async () => {
    await seedBase(ds);
    const {portAId, portBId} = await seedControlLink(
      ds,
      2002,
      CONTROL_LINK_TYPE.Normal,
      MOD_A,
      MOD_B,
    );
    await finishSeeding();

    const subgraphs = await service.readSubgraphData(FILE_ID);
    expect(controlLinksOf(subgraphs, SG_A.naturalId)).toEqual([]);
    expect(controlLinksOf(subgraphs, SG_B.naturalId)).toEqual([]);

    const pairs = await service.readSubgraphPairLinks(FILE_ID);
    expect(pairs).toEqual([
      {
        srcSubgraphNaturalId: SG_A.naturalId,
        dstSubgraphNaturalId: SG_B.naturalId,
        dataLinks: [],
        controlLinks: [
          {
            peer1InstanceNaturalId: MOD_A.instanceId,
            peer1PortNaturalId: portAId,
            peer2InstanceNaturalId: MOD_B.instanceId,
            peer2PortNaturalId: portBId,
            isInterGraph: false,
            heapId: HEAP_ID,
            intentIds: [SHARED_INTENT],
          },
        ],
      },
    ]);
  });

  it('writes a same-subgraph link once, in its own subgraph block', async () => {
    await seedBase(ds);
    await seedControlLink(ds, 2003, CONTROL_LINK_TYPE.Normal, MOD_A, MOD_A2);
    await finishSeeding();

    const subgraphs = await service.readSubgraphData(FILE_ID);
    expect(controlLinksOf(subgraphs, SG_A.naturalId)).toHaveLength(1);
    expect(controlLinksOf(subgraphs, SG_A.naturalId)![0].isInterGraph).toBe(
      false,
    );
    expect(controlLinksOf(subgraphs, SG_B.naturalId)).toEqual([]);

    const pairs = await service.readSubgraphPairLinks(FILE_ID);
    expect(pairs).toEqual([]);
  });
});

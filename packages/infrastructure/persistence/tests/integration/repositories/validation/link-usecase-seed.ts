/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {DataSource} from 'typeorm';
import {getTestRepository} from '../../helpers/test-database-setup.js';
import {ProjectSchema} from '../../../../src/persistence-typeorm-sqllite/entity-schema/project-data/project.schema.js';
import {ArcDbFileSchema} from '../../../../src/persistence-typeorm-sqllite/entity-schema/project-data/arc-db-file.schema.js';

/**
 * Raw-SQL seeds shared by the find-data-links-by-file,
 * find-control-links-by-file and find-usecases-by-file specs
 * (validation-rules-design §5.10).
 */

/** The file under test. */
export const FILE_ID = 100;
/** A second file, in its own project. Its rows must never come back for FILE_ID. */
export const OTHER_FILE_ID = 101;

/** Creates FILE_ID in project 1 and OTHER_FILE_ID in project 2. */
export async function seedFiles(): Promise<void> {
  const files = [
    [1, FILE_ID],
    [2, OTHER_FILE_ID],
  ] as const;
  for (const [projectId, fileId] of files) {
    await getTestRepository(ProjectSchema).save({
      systemId: projectId,
      name: `P${projectId}`,
      description: '',
      type: 'Offline',
    });
    await getTestRepository(ArcDbFileSchema).save({
      systemId: fileId,
      projectSystemId: projectId,
      fileName: `f${fileId}.acdb`,
      description: '',
      metadata: '{}',
      isTarget: true,
      lastReservedId: 0,
    });
  }
}

/** System IDs of the rows seeded by `seedTwoSubgraphs`. */
export interface TwoSubgraphs {
  /** Subgraph that holds the source node. */
  sourceSubgraphId: number;
  /** Subgraph that holds the destination node. */
  destSubgraphId: number;
  /** Module node at the source end of a link. */
  sourceNodeId: number;
  /** Module node at the destination end of a link. */
  destNodeId: number;
  /** OUTPUT data port on the source node. */
  sourceDataPortId: number;
  /** INPUT data port on the destination node. */
  destDataPortId: number;
  /** Control port on the source node; lower than `destControlPortId`, as control_links requires. */
  sourceControlPortId: number;
  /** Control port on the destination node. */
  destControlPortId: number;
}

/**
 * Seeds two subgraphs and two module nodes in `fileId`, each node with one
 * data port and one control port. Every system ID is `base` plus a fixed
 * offset, so two calls with different bases never collide.
 */
export async function seedTwoSubgraphs(
  ds: DataSource,
  fileId: number,
  base: number,
): Promise<TwoSubgraphs> {
  const ids: TwoSubgraphs = {
    sourceSubgraphId: base + 1,
    destSubgraphId: base + 2,
    sourceNodeId: base + 10,
    destNodeId: base + 11,
    sourceDataPortId: base + 20,
    destDataPortId: base + 21,
    sourceControlPortId: base + 30,
    destControlPortId: base + 31,
  };
  for (const sgId of [ids.sourceSubgraphId, ids.destSubgraphId]) {
    await ds.query(
      `INSERT INTO subgraphs (system_id, name, subgraph_id, is_imported, file_system_id) VALUES (?, ?, ?, 0, ?)`,
      [sgId, `sg-${sgId}`, sgId, fileId],
    );
  }
  for (const nodeId of [ids.sourceNodeId, ids.destNodeId]) {
    await ds.query(
      `INSERT INTO nodes (system_id, type, parent_id, file_system_id) VALUES (?, 'module', NULL, ?)`,
      [nodeId, fileId],
    );
  }
  await ds.query(
    `INSERT INTO data_ports (system_id, data_port_id, port_io_type, is_static, node_system_id) VALUES (?, 1, 'OUTPUT', 1, ?)`,
    [ids.sourceDataPortId, ids.sourceNodeId],
  );
  await ds.query(
    `INSERT INTO data_ports (system_id, data_port_id, port_io_type, is_static, node_system_id) VALUES (?, 2, 'INPUT', 1, ?)`,
    [ids.destDataPortId, ids.destNodeId],
  );
  await ds.query(
    `INSERT INTO control_ports (system_id, port_id, is_static, node_system_id) VALUES (?, 1, 1, ?)`,
    [ids.sourceControlPortId, ids.sourceNodeId],
  );
  await ds.query(
    `INSERT INTO control_ports (system_id, port_id, is_static, node_system_id) VALUES (?, 2, 1, ?)`,
    [ids.destControlPortId, ids.destNodeId],
  );
  return ids;
}

/** Seeds one data link from the source data port to the destination data port. */
export async function seedDataLink(
  ds: DataSource,
  systemId: number,
  fileId: number,
  sg: TwoSubgraphs,
  linkType: 'NORMAL' | 'INTER_USECASE' | 'EC',
): Promise<void> {
  await ds.query(
    `INSERT INTO data_links (system_id, source_node_system_id, destination_node_system_id, source_port_system_id, destination_port_system_id, link_type, source_subgraph_system_id, dest_subgraph_system_id, file_system_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      systemId,
      sg.sourceNodeId,
      sg.destNodeId,
      sg.sourceDataPortId,
      sg.destDataPortId,
      linkType,
      sg.sourceSubgraphId,
      sg.destSubgraphId,
      fileId,
    ],
  );
}

/** Seeds one control link between the two control ports, with heap ID 0. */
export async function seedControlLink(
  ds: DataSource,
  systemId: number,
  fileId: number,
  sg: TwoSubgraphs,
  linkType: 'NORMAL' | 'INTER_USECASE',
): Promise<void> {
  await ds.query(
    `INSERT INTO control_links (system_id, file_system_id, peer_nodeA_system_id, peer_nodeB_system_id, nodeA_port_system_id, nodeB_port_system_id, heap_id, link_type, source_subgraph_system_id, dest_subgraph_system_id) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`,
    [
      systemId,
      fileId,
      sg.sourceNodeId,
      sg.destNodeId,
      sg.sourceControlPortId,
      sg.destControlPortId,
      linkType,
      sg.sourceSubgraphId,
      sg.destSubgraphId,
    ],
  );
}

/** Seeds one `LINKED` use case. */
export async function seedUseCase(
  ds: DataSource,
  systemId: number,
  fileId: number,
  alias: string,
  aliasId: number,
): Promise<void> {
  await ds.query(
    `INSERT INTO use_cases (system_id, alias_id, alias, type, file_system_id) VALUES (?, ?, ?, 'LINKED', ?)`,
    [systemId, aliasId, alias, fileId],
  );
}

/** Adds a subgraph to a use case. */
export async function seedUseCaseSubgraph(
  ds: DataSource,
  systemId: number,
  usecaseId: number,
  subgraphId: number,
): Promise<void> {
  await ds.query(
    `INSERT INTO use_case_subgraphs (system_id, usecase_system_id, subgraph_system_id) VALUES (?, ?, ?)`,
    [systemId, usecaseId, subgraphId],
  );
}

/** Adds a source → destination subgraph pair to a use case. */
export async function seedUseCasePair(
  ds: DataSource,
  systemId: number,
  usecaseId: number,
  sourceSubgraphId: number,
  destSubgraphId: number,
): Promise<void> {
  await ds.query(
    `INSERT INTO use_case_subgraph_pairs (system_id, usecase_system_id, source_subgraph_system_id, dest_subgraph_system_id) VALUES (?, ?, ?, ?)`,
    [systemId, usecaseId, sourceSubgraphId, destSubgraphId],
  );
}

/** Seeds one key definition and its value definitions, numbered from 1. */
export async function seedKeyWithValues(
  ds: DataSource,
  fileId: number,
  keySystemId: number,
  valueSystemIds: readonly number[],
): Promise<void> {
  await ds.query(
    `INSERT INTO arc_keys (system_id, key_id, name, file_system_id) VALUES (?, 1, 'key', ?)`,
    [keySystemId, fileId],
  );
  for (const [index, valueSystemId] of valueSystemIds.entries()) {
    await ds.query(
      `INSERT INTO arc_values (system_id, value_id, name, keys_system_id) VALUES (?, ?, ?, ?)`,
      [valueSystemId, index + 1, `val-${index + 1}`, keySystemId],
    );
  }
}

/** Adds one value definition to a use case's GKV. */
export async function seedGkvValue(
  ds: DataSource,
  systemId: number,
  usecaseId: number,
  valueDefSystemId: number,
): Promise<void> {
  await ds.query(
    `INSERT INTO usecase_gkv_values (system_id, usecase_system_id, value_def_system_id) VALUES (?, ?, ?)`,
    [systemId, usecaseId, valueDefSystemId],
  );
}

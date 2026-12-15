/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {jest} from '@jest/globals';
import {EntityBuilderService} from '../../../../../../src/application/file-operations/upload-file/services/entity-builder-service.js';
import {ParsedAcdb} from '../../../../../../src/application/file-operations/upload-file/models/parsed-acdb.js';
import {ParsedAwsp} from '../../../../../../src/application/file-operations/upload-file/models/parsed-awsp.js';
import {SubgraphDataChunk} from '../../../../../../src/application/file-operations/shared/acdb-chunks/subgraph-data-chunk.js';
import {SubgraphPairDataChunk} from '../../../../../../src/application/file-operations/shared/acdb-chunks/subgraph-pair-data-chunk.js';
import type {SubgraphDataEntry} from '../../../../../../src/application/file-operations/shared/acdb-chunks/subgraph-data-chunk.js';
import type {DataLink as DataLinkProperty} from '../../../../../../src/application/file-operations/shared/acdb-chunks/spf-properties/types.js';
import {PARSED_CHUNK_TYPES} from '../../../../../../src/application/file-operations/shared/constants/chunk-types.js';
import {LINK_RECORD_ORIGIN} from '../../../../../../src/domain/validation/upload/upload-link-candidate.js';
import type {IdGenerationPort} from '../../../../../../src/application/ports/id-generation/id-generation.port.js';
import type {NaturalIdGenerationPort} from '../../../../../../src/application/ports/id-generation/natural-id-generation.port.js';
import type {ForeignKeyMapper} from '../../../../../../src/application/file-operations/upload-file/services/foreign-key-mapper.js';
import {asSystemId} from '../../../../../../src/shared/types/branded-ids.js';
import type {EntityRef} from '../../../../../../src/domain/identity/entity-identity.js';
import {
  createMockLogger,
  createMockIdGenerator,
  createMockForeignKeyMapper,
} from '../../../../../helpers/index.js';

describe('EntityBuilderService - buildDataLinks', () => {
  const TEST_FILE_SYSTEM_ID = 123;
  // Subgraph natural IDs in the file, and the systemIds the mock maps them to (0x5000 + natural ID)
  const SOURCE_SUBGRAPH_ID = 0x10;
  const DEST_SUBGRAPH_ID = 0x20;
  const SOURCE_SUBGRAPH_SYSTEM_ID = 0x5010;
  const DEST_SUBGRAPH_SYSTEM_ID = 0x5020;

  let service: EntityBuilderService;
  let mockIdGenerator: jest.Mocked<IdGenerationPort>;
  let mockForeignKeyMapper: jest.Mocked<ForeignKeyMapper>;

  // A dangling link: stored in both subgraphs' link properties
  const danglingLink: DataLinkProperty = {
    sourceInstanceId: 101,
    sourcePortId: 1,
    destinationInstanceId: 102,
    destinationPortId: 2,
    isInterGraph: true,
  };
  // An SG-pair link: stored once in the SG-pair data
  const pairLink: DataLinkProperty = {
    sourceInstanceId: 103,
    sourcePortId: 3,
    destinationInstanceId: 104,
    destinationPortId: 4,
    isInterGraph: false,
  };

  /** A subgraph entry whose link property holds `links`. Only `dataLinks` is read by buildDataLinks. */
  const subgraphEntry = (
    subgraphId: number,
    links: DataLinkProperty[],
  ): SubgraphDataEntry =>
    ({
      subgraphId,
      driverProperties: {},
      spfProperties: {dataLinks: {dataLinks: links}},
    }) as unknown as SubgraphDataEntry;

  beforeEach(() => {
    mockIdGenerator = createMockIdGenerator();
    mockForeignKeyMapper = createMockForeignKeyMapper();
    let idCounter = 0;
    mockIdGenerator.getNextId.mockImplementation(async () => ++idCounter);
    // Every module instance and port is mapped
    const moduleRef = (id: number): EntityRef<'SpfModule'> => ({
      entityType: 'SpfModule',
      systemId: id * 10,
      identity: {definitionName: `Module_${id}`, naturalId: id},
    });
    mockForeignKeyMapper.getSpfModuleRef.mockImplementation(id =>
      moduleRef(id as unknown as number),
    );
    mockForeignKeyMapper.getSourceDataPortRef.mockImplementation(
      (id, port) => ({
        entityType: 'DataPort',
        systemId: 200,
        identity: {
          node: moduleRef(id as unknown as number),
          port: {name: null, naturalId: port as unknown as number},
        },
      }),
    );
    mockForeignKeyMapper.getDestinationDataPortRef.mockImplementation(
      (id, port) => ({
        entityType: 'DataPort',
        systemId: 300,
        identity: {
          node: moduleRef(id as unknown as number),
          port: {name: null, naturalId: port as unknown as number},
        },
      }),
    );
    mockForeignKeyMapper.getSubgraphSystemIdForModuleInstance.mockImplementation(
      id => asSystemId(2000 + (id as unknown as number)),
    );
    mockForeignKeyMapper.getSubgraphSystemId.mockImplementation(id =>
      asSystemId(0x5000 + (id as unknown as number)),
    );
    const mockNaturalIdPort = {
      registerBatch: jest.fn(),
      getNextId: jest.fn(),
    } as unknown as NaturalIdGenerationPort;

    service = new EntityBuilderService(
      mockIdGenerator,
      mockNaturalIdPort,
      mockForeignKeyMapper,
      undefined,
      createMockLogger(),
    );
  });

  it('keeps the origin of each record and groups copies of one link', async () => {
    const subgraphChunk = new SubgraphDataChunk();
    subgraphChunk.addSubgraphData(
      subgraphEntry(SOURCE_SUBGRAPH_ID, [danglingLink]),
    );
    subgraphChunk.addSubgraphData(
      subgraphEntry(DEST_SUBGRAPH_ID, [{...danglingLink}]),
    );
    const pairChunk = new SubgraphPairDataChunk();
    pairChunk.subgraphPairs.push({
      sourceSubgraphId: SOURCE_SUBGRAPH_ID,
      destinationSubgraphId: DEST_SUBGRAPH_ID,
      dataLinks: [pairLink],
      controlLinks: [],
    });
    const parsedAcdb = new ParsedAcdb();
    parsedAcdb.addChunk(PARSED_CHUNK_TYPES.SUBGRAPH_DATA, subgraphChunk);
    parsedAcdb.addChunk(PARSED_CHUNK_TYPES.SUBGRAPH_PAIR_DATA, pairChunk);

    const result = await service.buildDataLinks(
      parsedAcdb,
      TEST_FILE_SYSTEM_ID,
      new ParsedAwsp(),
    );

    expect(result.uploadIssueFacts).toEqual([]);
    expect(result.candidates.map(candidate => candidate.copies)).toEqual([
      [
        {
          origin: LINK_RECORD_ORIGIN.Subgraph,
          subgraphSystemId: SOURCE_SUBGRAPH_SYSTEM_ID,
          isInterGraph: true,
        },
        {
          origin: LINK_RECORD_ORIGIN.Subgraph,
          subgraphSystemId: DEST_SUBGRAPH_SYSTEM_ID,
          isInterGraph: true,
        },
      ],
      [
        {
          origin: LINK_RECORD_ORIGIN.SubgraphPair,
          pairSourceSubgraphSystemId: SOURCE_SUBGRAPH_SYSTEM_ID,
          pairDestSubgraphSystemId: DEST_SUBGRAPH_SYSTEM_ID,
          isInterGraph: false,
        },
      ],
    ]);
  });

  it('marks an SG-pair copy as not dangling even if the parsed record says so', async () => {
    const pairChunk = new SubgraphPairDataChunk();
    pairChunk.subgraphPairs.push({
      sourceSubgraphId: SOURCE_SUBGRAPH_ID,
      destinationSubgraphId: DEST_SUBGRAPH_ID,
      dataLinks: [{...pairLink, isInterGraph: true}],
      controlLinks: [],
    });
    const parsedAcdb = new ParsedAcdb();
    parsedAcdb.addChunk(PARSED_CHUNK_TYPES.SUBGRAPH_PAIR_DATA, pairChunk);

    const result = await service.buildDataLinks(
      parsedAcdb,
      TEST_FILE_SYSTEM_ID,
      new ParsedAwsp(),
    );

    expect(result.candidates[0].copies[0].isInterGraph).toBe(false);
  });

  it('returns no candidates and no facts when the file has no data links', async () => {
    const result = await service.buildDataLinks(
      new ParsedAcdb(),
      TEST_FILE_SYSTEM_ID,
      new ParsedAwsp(),
    );

    expect(result).toEqual({candidates: [], uploadIssueFacts: []});
  });
});

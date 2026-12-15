/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {jest} from '@jest/globals';
import {EntityBuilderService} from '../../../../../../src/application/file-operations/upload-file/services/entity-builder-service.js';
import {ParsedAcdb} from '../../../../../../src/application/file-operations/upload-file/models/parsed-acdb.js';
import {
  SubgraphDataChunk,
  type SubgraphDataEntry,
} from '../../../../../../src/application/file-operations/shared/acdb-chunks/subgraph-data-chunk.js';
import {SubgraphPairDataChunk} from '../../../../../../src/application/file-operations/shared/acdb-chunks/subgraph-pair-data-chunk.js';
import type {ControlLink as ControlLinkProperty} from '../../../../../../src/application/file-operations/shared/acdb-chunks/spf-properties/types.js';
import {PARSED_CHUNK_TYPES} from '../../../../../../src/application/file-operations/shared/constants/chunk-types.js';
import {LINK_RECORD_ORIGIN} from '../../../../../../src/domain/validation/upload/upload-link-candidate.js';
import type {ForeignKeyMapper} from '../../../../../../src/application/file-operations/upload-file/services/foreign-key-mapper.js';
import type {IdGenerationPort} from '../../../../../../src/application/ports/id-generation/id-generation.port.js';
import type {NaturalIdGenerationPort} from '../../../../../../src/application/ports/id-generation/natural-id-generation.port.js';
import {asSystemId} from '../../../../../../src/shared/types/branded-ids.js';
import {
  createMockLogger,
  createMockIdGenerator,
  createMockForeignKeyMapper,
} from '../../../../../helpers/index.js';

describe('EntityBuilderService - buildControlLinks', () => {
  const TEST_FILE_SYSTEM_ID = 123;
  // A dangling link: stored in both subgraphs' link properties.
  const DANGLING: ControlLinkProperty = {
    peer1InstanceId: 101,
    peer1PortId: 1,
    peer2InstanceId: 102,
    peer2PortId: 2,
    intents: [],
    heapId: 5,
    isInterGraph: true,
  };

  let service: EntityBuilderService;
  let mockIdGenerator: jest.Mocked<IdGenerationPort>;
  let mockForeignKeyMapper: jest.Mocked<ForeignKeyMapper>;

  beforeEach(() => {
    mockIdGenerator = createMockIdGenerator();
    let idCounter = 0;
    mockIdGenerator.getNextId.mockImplementation(async () => ++idCounter);
    mockForeignKeyMapper = createMockForeignKeyMapper();
    mockForeignKeyMapper.getSubgraphSystemId.mockImplementation(subgraphId =>
      asSystemId(5000 + Number(subgraphId)),
    );
    mockForeignKeyMapper.getSpfModuleRef.mockImplementation(instanceId => ({
      entityType: 'SpfModule',
      systemId: Number(instanceId) * 10,
      identity: {definitionName: 'Gain', naturalId: Number(instanceId)},
    }));
    mockForeignKeyMapper.getControlPortRef.mockImplementation(
      (instanceId, portId) => ({
        entityType: 'ControlPort',
        systemId: Number(portId) * 10,
        identity: {
          node: {entityType: 'SpfModule', systemId: Number(instanceId) * 10},
          port: {name: null, naturalId: Number(portId)},
        },
      }),
    );
    mockForeignKeyMapper.getSubgraphSystemIdForModuleInstance.mockImplementation(
      instanceId => asSystemId(3000 + Number(instanceId)),
    );
    service = new EntityBuilderService(
      mockIdGenerator,
      {
        registerBatch: jest.fn(),
        getNextId: jest.fn(),
      } as unknown as NaturalIdGenerationPort,
      mockForeignKeyMapper,
      undefined,
      createMockLogger(),
    );
  });

  // A subgraph data entry whose link property holds the given control links.
  function subgraphEntry(
    subgraphId: number,
    controlLinks: ControlLinkProperty[],
  ): SubgraphDataEntry {
    return {
      subgraphId,
      driverProperties: {} as SubgraphDataEntry['driverProperties'],
      spfProperties: {
        controlLinks: {controlLinks},
      } as unknown as SubgraphDataEntry['spfProperties'],
    };
  }

  it('keeps where each record came from, in file order, on one candidate', async () => {
    const parsedAcdb = new ParsedAcdb();
    const subgraphData = new SubgraphDataChunk();
    subgraphData.addSubgraphData(subgraphEntry(0x11, [DANGLING]));
    subgraphData.addSubgraphData(subgraphEntry(0x12, [DANGLING]));
    parsedAcdb.addChunk(PARSED_CHUNK_TYPES.SUBGRAPH_DATA, subgraphData);
    const pairs = new SubgraphPairDataChunk();
    pairs.subgraphPairs.push({
      sourceSubgraphId: 0x11,
      destinationSubgraphId: 0x12,
      dataLinks: [],
      controlLinks: [{...DANGLING, isInterGraph: true}],
    });
    parsedAcdb.addChunk(PARSED_CHUNK_TYPES.SUBGRAPH_PAIR_DATA, pairs);

    const result = await service.buildControlLinks(
      parsedAcdb,
      TEST_FILE_SYSTEM_ID,
    );

    expect(result.candidates).toHaveLength(1);
    expect(result.candidates[0].copies).toEqual([
      {
        origin: LINK_RECORD_ORIGIN.Subgraph,
        subgraphSystemId: 5000 + 0x11,
        isInterGraph: true,
      },
      {
        origin: LINK_RECORD_ORIGIN.Subgraph,
        subgraphSystemId: 5000 + 0x12,
        isInterGraph: true,
      },
      {
        origin: LINK_RECORD_ORIGIN.SubgraphPair,
        pairSourceSubgraphSystemId: 5000 + 0x11,
        pairDestSubgraphSystemId: 5000 + 0x12,
        isInterGraph: false,
      },
    ]);
    expect(result.uploadIssueFacts).toEqual([]);
  });

  it('returns an empty result when the file has no control links', async () => {
    const result = await service.buildControlLinks(
      new ParsedAcdb(),
      TEST_FILE_SYSTEM_ID,
    );

    expect(result).toEqual({
      candidates: [],
      controlPortIntents: new Map(),
      uploadIssueFacts: [],
    });
  });
});

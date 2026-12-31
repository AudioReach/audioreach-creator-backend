/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {jest} from '@jest/globals';
import {UsecaseBuilder} from '../../../../../../../src/application/file-operations/upload-file/services/entity-builders/usecase-builder.js';
import {UseCase} from '../../../../../../../src/domain/entities/usecase-data/usecase/usecase.js';
import type {UsecaseEntry} from '../../../../../../../src/application/file-operations/shared/acdb-chunks/usecase-data-chunk.js';
import type {Logger} from '../../../../../../../src/shared/types/logger.interface.js';
import type {IdGenerationPort} from '../../../../../../../src/application/ports/id-generation/id-generation.port.js';
import type {ForeignKeyMapper} from '../../../../../../../src/application/file-operations/upload-file/services/foreign-key-mapper.js';
import {asSystemId} from '../../../../../../../src/shared/types/branded-ids.js';
import {USECASE_TYPE} from '../../../../../../../src/domain/entities/usecase-data/usecase/usecase-type.js';
import {
  createMockLogger,
  createMockIdGenerator,
  createMockForeignKeyMapper,
} from '../../../../../../helpers/index.js';
import {
  KeyValue,
  KeyValuePairList,
} from '../../../../../../../src/shared/types/key-value-pair.js';
import {SubgraphPair} from '../../../../../../../src/shared/types/subgraph-pair.js';
import {DataLink} from '../../../../../../../src/domain/entities/usecase-data/links/data-link.js';
import {
  DATA_LINK_TYPE,
  type DataLinkType,
} from '../../../../../../../src/domain/entities/usecase-data/links/data-link-type.js';

const NO_DATA_LINKS: readonly DataLink[] = [];

/** Data link between two subgraph system IDs; only the subgraphs and link type matter here. */
function dataLink(
  sourceSubgraphSystemId: number,
  destSubgraphSystemId: number,
  linkType: DataLinkType,
): DataLink {
  return new DataLink({
    systemId: 1,
    sourceNodeSystemId: 1,
    destinationNodeSystemId: 2,
    sourcePortSystemId: 1,
    destinationPortSystemId: 2,
    linkType,
    sourceSubgraphSystemId,
    destSubgraphSystemId,
    fileSystemId: 123,
  });
}

describe('UsecaseBuilder', () => {
  let builder: UsecaseBuilder;
  let mockLogger: jest.Mocked<Logger>;
  let mockIdGenerator: jest.Mocked<IdGenerationPort>;
  let mockForeignKeyMapper: jest.Mocked<ForeignKeyMapper>;
  const TEST_FILE_SYSTEM_ID = 123;

  beforeEach(() => {
    mockLogger = createMockLogger();
    mockIdGenerator = createMockIdGenerator();
    mockForeignKeyMapper = createMockForeignKeyMapper();

    let idCounter = 0;
    mockIdGenerator.getNextId.mockImplementation(async () => {
      idCounter++;
      return idCounter;
    });

    mockForeignKeyMapper.getValueSystemId.mockImplementation(() =>
      asSystemId(500),
    );

    // Return distinct subgraph system IDs by natural subgraph ID
    mockForeignKeyMapper.getSubgraphSystemId.mockImplementation(naturalId => {
      return asSystemId(1000 + (naturalId as unknown as number));
    });

    builder = new UsecaseBuilder(
      mockIdGenerator,
      mockForeignKeyMapper,
      mockLogger,
    );
  });

  describe('buildUsecases', () => {
    describe('Happy Path', () => {
      it('should build usecases successfully with system IDs assigned', async () => {
        const usecaseEntries: UsecaseEntry[] = [
          {
            keyValuePairList: new KeyValuePairList([
              new KeyValue(1, 10),
              new KeyValue(2, 20),
            ]),
            sgPropOffset: 0,
            sgList: [1, 2],
            sgPairList: [],
          },
          {
            keyValuePairList: new KeyValuePairList([
              new KeyValue(3, 30),
              new KeyValue(4, 40),
            ]),
            sgPropOffset: 0,
            sgList: [3],
            sgPairList: [new SubgraphPair(1, 2)],
          },
        ];

        const {usecases: result} = await builder.buildUsecases(
          usecaseEntries,
          TEST_FILE_SYSTEM_ID,
          NO_DATA_LINKS,
        );

        expect(result).toHaveLength(2);
        expect(result[0].systemId).toBeGreaterThan(0);
        expect(result[0].fileSystemId).toBe(TEST_FILE_SYSTEM_ID);
        expect(result[0].keyVector.valueSystemIds).toEqual([500, 500]);
        expect(result[0].subgraphSystemIds.length).toBeGreaterThan(0);
        expect(result[1].subgraphPairs).toHaveLength(1);
        expect(mockIdGenerator.getNextId).toHaveBeenCalledTimes(2);
      });

      it('should handle empty input arrays', async () => {
        const {usecases: result} = await builder.buildUsecases(
          [],
          TEST_FILE_SYSTEM_ID,
          NO_DATA_LINKS,
        );
        expect(result).toEqual([]);
      });

      it('should log completion message', async () => {
        const usecaseEntries: UsecaseEntry[] = [
          {
            keyValuePairList: new KeyValuePairList([new KeyValue(1, 10)]),
            sgPropOffset: 0,
            sgList: [],
            sgPairList: [],
          },
        ];

        await builder.buildUsecases(
          usecaseEntries,
          TEST_FILE_SYSTEM_ID,
          NO_DATA_LINKS,
        );

        expect(mockLogger.logInfo).toHaveBeenCalledWith(
          expect.objectContaining({
            eventName: 'usecase_conversion_complete',
            description: expect.stringContaining('system IDs assigned'),
            component: 'UsecaseBuilder',
          }),
        );
      });

      it('should assign unique system IDs to each usecase', async () => {
        const usecaseEntries: UsecaseEntry[] = [
          {
            keyValuePairList: new KeyValuePairList([new KeyValue(1, 10)]),
            sgPropOffset: 0,
            sgList: [],
            sgPairList: [],
          },
          {
            keyValuePairList: new KeyValuePairList([new KeyValue(2, 20)]),
            sgPropOffset: 0,
            sgList: [],
            sgPairList: [],
          },
        ];

        const {usecases: result} = await builder.buildUsecases(
          usecaseEntries,
          TEST_FILE_SYSTEM_ID,
          NO_DATA_LINKS,
        );

        const systemIds = result.map(uc => uc.systemId);
        expect(new Set(systemIds).size).toBe(systemIds.length);
      });

      it('should add subgraph system IDs from sgList', async () => {
        const usecaseEntries: UsecaseEntry[] = [
          {
            keyValuePairList: new KeyValuePairList([new KeyValue(1, 10)]),
            sgPropOffset: 0,
            sgList: [1, 2],
            sgPairList: [],
          },
        ];

        const {usecases: result} = await builder.buildUsecases(
          usecaseEntries,
          TEST_FILE_SYSTEM_ID,
          NO_DATA_LINKS,
        );

        expect(result[0].subgraphSystemIds).toHaveLength(2);
        expect(result[0].subgraphSystemIds).toEqual([1001, 1002]);
      });

      it('should add subgraph pairs from sgPairList', async () => {
        const usecaseEntries: UsecaseEntry[] = [
          {
            keyValuePairList: new KeyValuePairList([new KeyValue(1, 10)]),
            sgPropOffset: 0,
            sgList: [1, 2],
            sgPairList: [new SubgraphPair(1, 2)],
          },
        ];

        const {usecases: result} = await builder.buildUsecases(
          usecaseEntries,
          TEST_FILE_SYSTEM_ID,
          NO_DATA_LINKS,
        );

        expect(result[0].subgraphPairs).toHaveLength(1);
        expect(result[0].subgraphPairs[0]).toEqual({
          sourceSubgraphSystemId: 1001,
          destSubgraphSystemId: 1002,
        });
      });

      it('should handle usecases with no subgraphs', async () => {
        const usecaseEntries: UsecaseEntry[] = [
          {
            keyValuePairList: new KeyValuePairList([new KeyValue(1, 10)]),
            sgPropOffset: 0,
            sgList: [],
            sgPairList: [],
          },
        ];

        const {usecases: result} = await builder.buildUsecases(
          usecaseEntries,
          TEST_FILE_SYSTEM_ID,
          NO_DATA_LINKS,
        );

        expect(result).toHaveLength(1);
        expect(result[0].subgraphSystemIds).toHaveLength(0);
        expect(result[0].subgraphPairs).toHaveLength(0);
      });
    });

    describe('Edge Cases', () => {
      it('should return empty array when input is null', async () => {
        const {usecases: result} = await builder.buildUsecases(
          null as any,
          TEST_FILE_SYSTEM_ID,
          NO_DATA_LINKS,
        );
        expect(result).toEqual([]);
      });

      it('should return empty array when input is undefined', async () => {
        const {usecases: result} = await builder.buildUsecases(
          undefined as any,
          TEST_FILE_SYSTEM_ID,
          NO_DATA_LINKS,
        );
        expect(result).toEqual([]);
      });

      it('should log warning when subgraph mapping is missing', async () => {
        mockForeignKeyMapper.getSubgraphSystemId.mockReturnValue(undefined);

        const usecaseEntries: UsecaseEntry[] = [
          {
            keyValuePairList: new KeyValuePairList([new KeyValue(1, 10)]),
            sgPropOffset: 0,
            sgList: [99],
            sgPairList: [],
          },
        ];

        const {usecases: result} = await builder.buildUsecases(
          usecaseEntries,
          TEST_FILE_SYSTEM_ID,
          NO_DATA_LINKS,
        );

        expect(result).toHaveLength(1);
        expect(result[0].subgraphSystemIds).toHaveLength(0);
        expect(mockLogger.logWarn).toHaveBeenCalledWith(
          expect.objectContaining({
            eventName: 'subgraph_mapping_missing',
          }),
        );
      });
    });

    describe('Error Handling', () => {
      it('should throw when a GKV key-value mapping is missing', async () => {
        mockForeignKeyMapper.getValueSystemId = jest
          .fn()
          .mockReturnValue(undefined) as any;

        const usecaseEntries: UsecaseEntry[] = [
          {
            keyValuePairList: new KeyValuePairList([new KeyValue(1, 10)]),
            sgPropOffset: 0,
            sgList: [],
            sgPairList: [],
          },
        ];

        await expect(
          builder.buildUsecases(
            usecaseEntries,
            TEST_FILE_SYSTEM_ID,
            NO_DATA_LINKS,
          ),
        ).rejects.toThrow(
          'Use case entry 0: GKV key 0x1 has no value 0xa in the workspace key definitions',
        );
        expect(mockIdGenerator.getNextId).not.toHaveBeenCalled();
      });

      it('should fail the build when a later usecase fails conversion', async () => {
        mockForeignKeyMapper.getValueSystemId = jest
          .fn()
          .mockReturnValueOnce(asSystemId(500))
          .mockReturnValue(undefined) as any;

        const usecaseEntries: UsecaseEntry[] = [
          {
            keyValuePairList: new KeyValuePairList([new KeyValue(1, 10)]),
            sgPropOffset: 0,
            sgList: [],
            sgPairList: [],
          },
          {
            keyValuePairList: new KeyValuePairList([new KeyValue(2, 20)]),
            sgPropOffset: 0,
            sgList: [],
            sgPairList: [],
          },
        ];

        await expect(
          builder.buildUsecases(
            usecaseEntries,
            TEST_FILE_SYSTEM_ID,
            NO_DATA_LINKS,
          ),
        ).rejects.toThrow('Use case entry 1: GKV key 0x2 has no value 0x14');
      });
    });

    describe('Logging', () => {
      it('should log the converted usecase count', async () => {
        const usecaseEntries: UsecaseEntry[] = [
          {
            keyValuePairList: new KeyValuePairList([new KeyValue(1, 10)]),
            sgPropOffset: 0,
            sgList: [],
            sgPairList: [],
          },
          {
            keyValuePairList: new KeyValuePairList([new KeyValue(2, 20)]),
            sgPropOffset: 0,
            sgList: [],
            sgPairList: [],
          },
        ];

        await builder.buildUsecases(
          usecaseEntries,
          TEST_FILE_SYSTEM_ID,
          NO_DATA_LINKS,
        );

        expect(mockLogger.logInfo).toHaveBeenCalledWith(
          expect.objectContaining({
            eventName: 'usecase_conversion_complete',
            description: 'Converted 2 usecases, system IDs assigned',
          }),
        );
      });

      it('should not log when no logger is provided', async () => {
        const builderWithoutLogger = new UsecaseBuilder(
          mockIdGenerator,
          mockForeignKeyMapper,
        );

        const usecaseEntries: UsecaseEntry[] = [
          {
            keyValuePairList: new KeyValuePairList([new KeyValue(1, 10)]),
            sgPropOffset: 0,
            sgList: [],
            sgPairList: [],
          },
        ];

        await expect(
          builderWithoutLogger.buildUsecases(
            usecaseEntries,
            TEST_FILE_SYSTEM_ID,
            NO_DATA_LINKS,
          ),
        ).resolves.not.toThrow();
      });
    });

    describe('System ID Assignment', () => {
      it('should call idGenerator.getNextId for each usecase', async () => {
        const usecaseEntries: UsecaseEntry[] = [
          {
            keyValuePairList: new KeyValuePairList([new KeyValue(1, 10)]),
            sgPropOffset: 0,
            sgList: [],
            sgPairList: [],
          },
          {
            keyValuePairList: new KeyValuePairList([new KeyValue(2, 20)]),
            sgPropOffset: 0,
            sgList: [],
            sgPairList: [],
          },
        ];

        await builder.buildUsecases(
          usecaseEntries,
          TEST_FILE_SYSTEM_ID,
          NO_DATA_LINKS,
        );

        expect(mockIdGenerator.getNextId).toHaveBeenCalledTimes(2);
        expect(mockIdGenerator.getNextId).toHaveBeenCalledWith(
          TEST_FILE_SYSTEM_ID,
        );
      });
    });

    describe('UseCase Entity', () => {
      it('should create UseCase instances', async () => {
        const usecaseEntries: UsecaseEntry[] = [
          {
            keyValuePairList: new KeyValuePairList([new KeyValue(1, 10)]),
            sgPropOffset: 0,
            sgList: [],
            sgPairList: [],
          },
        ];

        const {usecases: result} = await builder.buildUsecases(
          usecaseEntries,
          TEST_FILE_SYSTEM_ID,
          NO_DATA_LINKS,
        );

        expect(result[0]).toBeInstanceOf(UseCase);
      });

      it('should set fileSystemId correctly', async () => {
        const usecaseEntries: UsecaseEntry[] = [
          {
            keyValuePairList: new KeyValuePairList([new KeyValue(1, 10)]),
            sgPropOffset: 0,
            sgList: [],
            sgPairList: [],
          },
        ];

        const {usecases: result} = await builder.buildUsecases(
          usecaseEntries,
          TEST_FILE_SYSTEM_ID,
          NO_DATA_LINKS,
        );

        expect(result[0].fileSystemId).toBe(TEST_FILE_SYSTEM_ID);
      });

      it('should populate keyVector with value system IDs', async () => {
        mockForeignKeyMapper.getValueSystemId = jest
          .fn()
          .mockReturnValueOnce(501)
          .mockReturnValueOnce(502)
          .mockReturnValueOnce(503) as any;

        const usecaseEntries: UsecaseEntry[] = [
          {
            keyValuePairList: new KeyValuePairList([
              new KeyValue(1, 10),
              new KeyValue(2, 20),
              new KeyValue(3, 30),
            ]),
            sgPropOffset: 0,
            sgList: [],
            sgPairList: [],
          },
        ];

        const {usecases: result} = await builder.buildUsecases(
          usecaseEntries,
          TEST_FILE_SYSTEM_ID,
          NO_DATA_LINKS,
        );

        expect(result[0].keyVector.valueSystemIds).toEqual([501, 502, 503]);
      });
    });
  });

  describe('UseCase type at import', () => {
    // Natural subgraph IDs 1, 2, 3 map to system IDs 1001, 1002, 1003.
    const entry = (
      sgList: number[],
      sgPairList: SubgraphPair[],
    ): UsecaseEntry => ({
      keyValuePairList: new KeyValuePairList([new KeyValue(0xa2, 0xa3)]),
      sgPropOffset: 0,
      sgList,
      sgPairList,
    });
    const uiMetadataWith = (usecases: object[]) => ({
      version: {major: 1, minor: 0},
      payloadMap: [],
      subsystems: [],
      subgraphs: [],
      modules: [],
      dataLinks: [],
      usecases,
    });
    const uiMetadataWithType = (type: string) =>
      uiMetadataWith([{type, keyValue: '[0xA2: 0xA3]'}]);

    describe('when a ui-metadata usecase matches', () => {
      it('takes the type from ui-metadata, not from the data links', async () => {
        const result = await builder.buildUsecases(
          [entry([1, 2], [new SubgraphPair(1, 2)])],
          TEST_FILE_SYSTEM_ID,
          [dataLink(1001, 1002, DATA_LINK_TYPE.Ec)],
          undefined,
          uiMetadataWithType('Island') as any,
        );

        expect(result.usecases[0].type).toBe(USECASE_TYPE.Island);
        expect(result.usecasesWithDerivedType).toEqual([]);
      });

      it.each([
        ['Ec', USECASE_TYPE.Ec],
        ['Linked', USECASE_TYPE.Linked],
        ['Island', USECASE_TYPE.Island],
      ])('maps ui-metadata type %s', async (awspType, expected) => {
        const {
          usecases: [usecase],
        } = await builder.buildUsecases(
          [entry([1], [])],
          TEST_FILE_SYSTEM_ID,
          NO_DATA_LINKS,
          undefined,
          uiMetadataWithType(awspType) as any,
        );

        expect(usecase.type).toBe(expected);
      });

      it('reads the other ui-metadata fields', async () => {
        const uiMetadata = uiMetadataWith([
          {
            type: 'Ec',
            keyValue: '[0xA2: 0xA3]',
            categoryName: 'Voice',
            orderedKeys: [{id: 0xa2}],
          },
        ]);

        const {
          usecases: [usecase],
        } = await builder.buildUsecases(
          [entry([1], [])],
          TEST_FILE_SYSTEM_ID,
          NO_DATA_LINKS,
          undefined,
          uiMetadata as any,
        );

        expect(usecase.categories).toEqual(['Voice']);
        expect(usecase.orderedKeys).toEqual([{naturalId: 0xa2}]);
        expect(usecase.type).toBe(USECASE_TYPE.Ec);
      });
    });

    describe('when no ui-metadata usecase matches', () => {
      it.each([
        [
          'EC when a pair is backed by an EC data link',
          [dataLink(1001, 1002, DATA_LINK_TYPE.Ec)],
          USECASE_TYPE.Ec,
        ],
        [
          'LINKED when normal data links connect every subgraph',
          [dataLink(1001, 1002, DATA_LINK_TYPE.Normal)],
          USECASE_TYPE.Linked,
        ],
      ])('derives %s', async (_label, links, expected) => {
        const result = await builder.buildUsecases(
          [entry([1, 2], [new SubgraphPair(1, 2)])],
          TEST_FILE_SYSTEM_ID,
          links,
        );

        expect(result.usecases[0].type).toBe(expected);
        expect(result.usecasesWithDerivedType).toEqual([result.usecases[0]]);
      });

      it('derives ISLAND when a subgraph has no data link to the others', async () => {
        const {
          usecases: [usecase],
        } = await builder.buildUsecases(
          [entry([1, 2, 3], [new SubgraphPair(1, 2), new SubgraphPair(2, 3)])],
          TEST_FILE_SYSTEM_ID,
          [dataLink(1001, 1002, DATA_LINK_TYPE.Normal)],
        );

        expect(usecase.type).toBe(USECASE_TYPE.Island);
      });

      it('derives the type when ui-metadata has only other usecases', async () => {
        mockForeignKeyMapper.getValueSystemId.mockImplementation(
          (_key, value) => asSystemId(value as unknown as number),
        );
        const uiMetadata = uiMetadataWith([
          {type: 'Island', keyValue: '[0xA2: 0xFF]', categoryName: 'Voice'},
        ]);

        const result = await builder.buildUsecases(
          [entry([1, 2], [new SubgraphPair(1, 2)])],
          TEST_FILE_SYSTEM_ID,
          [dataLink(1001, 1002, DATA_LINK_TYPE.Normal)],
          undefined,
          uiMetadata as any,
        );

        const [usecase] = result.usecases;
        expect(usecase.type).toBe(USECASE_TYPE.Linked);
        expect(usecase.categories).toBeUndefined();
        expect(result.usecasesWithDerivedType).toEqual([usecase]);
        expect(mockLogger.logWarn).toHaveBeenCalledWith(
          expect.objectContaining({eventName: 'usecase_ui_metadata_missing'}),
        );
      });
    });
  });
});

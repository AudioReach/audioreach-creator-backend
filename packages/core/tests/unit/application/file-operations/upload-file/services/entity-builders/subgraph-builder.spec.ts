/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {jest} from '@jest/globals';
import {SubgraphBuilder} from '../../../../../../../src/application/file-operations/upload-file/services/entity-builders/subgraph-builder.js';
import {Subgraph} from '../../../../../../../src/domain/entities/usecase-data/subgraph/subgraph.js';
import type {AcdbSubgraphProperties} from '../../../../../../../src/application/file-operations/shared/acdb-chunks/spf-properties/types.js';
import type {Logger} from '../../../../../../../src/shared/types/logger.interface.js';
import type {IdGenerationPort} from '../../../../../../../src/application/ports/id-generation/id-generation.port.js';
import type {ForeignKeyMapper} from '../../../../../../../src/application/file-operations/upload-file/services/foreign-key-mapper.js';
import {IssueSeverity} from '../../../../../../../src/shared/issues/index.js';
import {ENTITY_TYPE} from '../../../../../../../src/shared/entity-type.js';
import {ERROR_CODES} from '../../../../../../../src/shared/errors/error-codes.js';
import {
  createMockLogger,
  createMockIdGenerator,
  createMockForeignKeyMapper,
} from '../../../../../../helpers/index.js';
import {asSystemId} from '../../../../../../../src/shared/types/branded-ids.js';

describe('SubgraphBuilder', () => {
  let builder: SubgraphBuilder;
  let mockLogger: jest.Mocked<Logger>;
  let mockIdGenerator: jest.Mocked<IdGenerationPort>;
  let mockForeignKeyMapper: jest.Mocked<ForeignKeyMapper>;
  const TEST_FILE_SYSTEM_ID = 123;

  beforeEach(() => {
    mockLogger = createMockLogger();
    mockIdGenerator = createMockIdGenerator();
    mockForeignKeyMapper = createMockForeignKeyMapper();

    // Configure mock to return incrementing IDs
    let idCounter = 0;
    mockIdGenerator.getNextId.mockImplementation(async () => {
      idCounter++;
      return idCounter;
    });

    builder = new SubgraphBuilder(
      mockIdGenerator,
      mockForeignKeyMapper,
      mockLogger,
    );
  });

  describe('buildSubgraphs', () => {
    describe('Happy Path', () => {
      it('should build subgraphs successfully from valid properties with system IDs assigned', async () => {
        const properties: AcdbSubgraphProperties[] = [
          {
            subgraphId: 1,
            properties: new Map(),
          },
          {
            subgraphId: 2,
            properties: new Map(),
          },
        ];

        const result = await builder.buildSubgraphs(
          properties,
          TEST_FILE_SYSTEM_ID,
        );

        expect(result.entities).toHaveLength(2);
        expect(result.issues).toEqual([]);

        // Verify first subgraph
        expect(result.entities[0].systemId).toBeGreaterThan(0);
        expect(result.entities[0].fileSystemId).toBe(TEST_FILE_SYSTEM_ID);
        expect(result.entities[0].naturalId).toBe(1);
        expect(result.entities[0].name).toBeUndefined();
        expect(result.entities[0].isImported).toBe(false);

        // Verify second subgraph
        expect(result.entities[1].systemId).toBeGreaterThan(0);
        expect(result.entities[1].fileSystemId).toBe(TEST_FILE_SYSTEM_ID);
        expect(result.entities[1].naturalId).toBe(2);
        expect(result.entities[1].name).toBeUndefined();

        // Verify ID generation was called
        expect(mockIdGenerator.getNextId).toHaveBeenCalledTimes(2);
        expect(mockIdGenerator.getNextId).toHaveBeenCalledWith(
          TEST_FILE_SYSTEM_ID,
        );

        // Verify foreign key mappings were stored
        expect(mockForeignKeyMapper.addSubgraphMapping).toHaveBeenCalledTimes(
          2,
        );
      });

      it('should handle empty input arrays', async () => {
        const result = await builder.buildSubgraphs([], TEST_FILE_SYSTEM_ID);

        expect(result.entities).toEqual([]);
        expect(result.issues).toEqual([]);
      });

      it('should process multiple subgraph properties', async () => {
        const properties: AcdbSubgraphProperties[] = [
          {
            subgraphId: 1,
            properties: new Map(),
          },
          {
            subgraphId: 5,
            properties: new Map(),
          },
          {
            subgraphId: 10,
            properties: new Map(),
          },
        ];

        const result = await builder.buildSubgraphs(
          properties,
          TEST_FILE_SYSTEM_ID,
        );

        expect(result.entities).toHaveLength(3);
        expect(result.entities[0].naturalId).toBe(1);
        expect(result.entities[1].naturalId).toBe(5);
        expect(result.entities[2].naturalId).toBe(10);
      });

      it('should verify correct BuildResult structure', async () => {
        const properties: AcdbSubgraphProperties[] = [
          {
            subgraphId: 1,
            properties: new Map(),
          },
        ];

        const result = await builder.buildSubgraphs(
          properties,
          TEST_FILE_SYSTEM_ID,
        );

        expect(result).toHaveProperty('entities');
        expect(result).toHaveProperty('issues');
        expect(Array.isArray(result.entities)).toBe(true);
        expect(Array.isArray(result.issues)).toBe(true);
      });

      it('should log info message on successful conversion', async () => {
        const properties: AcdbSubgraphProperties[] = [
          {
            subgraphId: 1,
            properties: new Map(),
          },
        ];

        await builder.buildSubgraphs(properties, TEST_FILE_SYSTEM_ID);

        expect(mockLogger.logInfo).toHaveBeenCalledWith(
          expect.objectContaining({
            eventName: 'subgraph_building_complete',
            description: expect.stringContaining(
              'Successfully built 1 subgraphs with system IDs assigned',
            ),
            component: 'SubgraphBuilder',
          }),
        );
      });

      it('should assign fileSystemId to all subgraphs', async () => {
        const properties: AcdbSubgraphProperties[] = [
          {
            subgraphId: 1,
            properties: new Map(),
          },
          {
            subgraphId: 2,
            properties: new Map(),
          },
        ];

        const result = await builder.buildSubgraphs(
          properties,
          TEST_FILE_SYSTEM_ID,
        );

        expect(result.entities[0].fileSystemId).toBe(TEST_FILE_SYSTEM_ID);
        expect(result.entities[1].fileSystemId).toBe(TEST_FILE_SYSTEM_ID);
      });

      it('should handle multiple subgraphs with different IDs', async () => {
        const properties: AcdbSubgraphProperties[] = [
          {
            subgraphId: 1,
            properties: new Map(),
          },
          {
            subgraphId: 5,
            properties: new Map(),
          },
          {
            subgraphId: 10,
            properties: new Map(),
          },
        ];

        const result = await builder.buildSubgraphs(
          properties,
          TEST_FILE_SYSTEM_ID,
        );

        expect(result.entities).toHaveLength(3);
        expect(result.entities[0].naturalId).toBe(1);
        expect(result.entities[1].naturalId).toBe(5);
        expect(result.entities[2].naturalId).toBe(10);
      });

      it('should leave the name undefined when ui-metadata has none', async () => {
        const properties: AcdbSubgraphProperties[] = [
          {
            subgraphId: 123,
            properties: new Map(),
          },
        ];

        const result = await builder.buildSubgraphs(
          properties,
          TEST_FILE_SYSTEM_ID,
        );

        expect(result.entities[0].name).toBeUndefined();
      });

      it('should set isImported to false by default', async () => {
        const properties: AcdbSubgraphProperties[] = [
          {
            subgraphId: 1,
            properties: new Map(),
          },
        ];

        const result = await builder.buildSubgraphs(
          properties,
          TEST_FILE_SYSTEM_ID,
        );

        expect(result.entities[0].isImported).toBe(false);
      });
    });

    describe('Edge Cases', () => {
      it('should return empty result when input is null', async () => {
        const result = await builder.buildSubgraphs(
          null as any,
          TEST_FILE_SYSTEM_ID,
        );

        expect(result.entities).toEqual([]);
        expect(result.issues).toEqual([]);
      });

      it('should return empty result when input is undefined', async () => {
        const result = await builder.buildSubgraphs(
          undefined as any,
          TEST_FILE_SYSTEM_ID,
        );

        expect(result.entities).toEqual([]);
        expect(result.issues).toEqual([]);
      });

      it('should handle subgraph properties with empty properties map', async () => {
        const properties: AcdbSubgraphProperties[] = [
          {
            subgraphId: 1,
            properties: new Map(),
          },
        ];

        const result = await builder.buildSubgraphs(
          properties,
          TEST_FILE_SYSTEM_ID,
        );

        expect(result.entities).toHaveLength(1);
      });

      it('should handle subgraph properties with populated properties map', async () => {
        const propertiesMap = new Map<number, Uint8Array>();
        propertiesMap.set(1, new Uint8Array([100]));
        propertiesMap.set(2, new Uint8Array([200]));

        const properties: AcdbSubgraphProperties[] = [
          {
            subgraphId: 1,
            properties: propertiesMap,
          },
        ];

        mockForeignKeyMapper.getSubgraphPropertyDefinitionSystemId.mockImplementation(
          naturalId => asSystemId(1000 + Number(naturalId)),
        );

        const result = await builder.buildSubgraphs(
          properties,
          TEST_FILE_SYSTEM_ID,
        );

        expect(result.entities).toHaveLength(1);
        expect(result.issues).toEqual([]);
        expect(result.entities[0].properties).toHaveLength(2);
      });

      it('should report an issue when a property is not in the AWSP definitions', async () => {
        const propertiesMap = new Map<number, Uint8Array>();
        propertiesMap.set(0x11, new Uint8Array([100]));

        mockForeignKeyMapper.getSubgraphPropertyDefinitionSystemId.mockReturnValue(
          undefined,
        );

        const result = await builder.buildSubgraphs(
          [{subgraphId: 1, properties: propertiesMap}],
          TEST_FILE_SYSTEM_ID,
        );

        expect(result.entities).toHaveLength(0);
        expect(result.issues).toHaveLength(1);
        expect(result.issues[0].message).toBe(
          'Subgraph 0x1: property 0x11 is not in the AWSP subgraph property definitions',
        );
      });

      it('should handle large number of subgraph properties', async () => {
        const properties: AcdbSubgraphProperties[] = [];
        for (let i = 1; i <= 100; i++) {
          properties.push({
            subgraphId: i,
            properties: new Map(),
          });
        }

        const result = await builder.buildSubgraphs(
          properties,
          TEST_FILE_SYSTEM_ID,
        );

        expect(result.entities).toHaveLength(100);
        expect(result.issues).toHaveLength(0);
      });
    });

    describe('Error Handling', () => {
      it('should collect issues when subgraph conversion fails', async () => {
        // Spy on the private convertAcdbSubgraphPropertyData method to simulate failure
        const convertSpy = jest
          .spyOn(builder as any, 'convertAcdbSubgraphPropertyData')
          .mockImplementation(() => {
            throw new Error('Invalid subgraph data');
          });

        const properties: AcdbSubgraphProperties[] = [
          {
            subgraphId: 1,
            properties: new Map(),
          },
        ];

        const result = await builder.buildSubgraphs(
          properties,
          TEST_FILE_SYSTEM_ID,
        );

        convertSpy.mockRestore();

        expect(result.entities).toHaveLength(0);
        expect(result.issues).toHaveLength(1);
        expect(result.issues[0].severity).toBe(IssueSeverity.Error);
        expect(result.issues[0].impactedEntity?.entityType).toBe(
          ENTITY_TYPE.Subgraph,
        );
      });

      it('should log warning when conversion fails', async () => {
        // Spy on the private convertAcdbSubgraphPropertyData method to simulate failure
        const convertSpy = jest
          .spyOn(builder as any, 'convertAcdbSubgraphPropertyData')
          .mockImplementation(() => {
            throw new Error('Test error');
          });

        const properties: AcdbSubgraphProperties[] = [
          {
            subgraphId: 1,
            properties: new Map(),
          },
        ];

        await builder.buildSubgraphs(properties, TEST_FILE_SYSTEM_ID);

        convertSpy.mockRestore();

        expect(mockLogger.logWarn).toHaveBeenCalledWith(
          expect.objectContaining({
            eventName: 'subgraph_conversion_failed',
            description: expect.stringContaining(
              'Failed to convert subgraph property',
            ),
            component: 'SubgraphBuilder',
          }),
        );
      });

      it('should continue processing after a conversion failure', async () => {
        let callCount = 0;
        const originalConvert = (
          builder as any
        ).convertAcdbSubgraphPropertyData.bind(builder);
        const convertSpy = jest
          .spyOn(builder as any, 'convertAcdbSubgraphPropertyData')
          .mockImplementation((...args: unknown[]) => {
            callCount++;
            if (callCount === 2) {
              throw new Error('Second subgraph fails');
            }
            return originalConvert(...args);
          });

        const properties: AcdbSubgraphProperties[] = [
          {
            subgraphId: 1,
            properties: new Map(),
          },
          {
            subgraphId: 2,
            properties: new Map(),
          },
          {
            subgraphId: 3,
            properties: new Map(),
          },
        ];

        const result = await builder.buildSubgraphs(
          properties,
          TEST_FILE_SYSTEM_ID,
        );

        convertSpy.mockRestore();

        expect(result.entities).toHaveLength(2);
        expect(result.issues).toHaveLength(1);
      });

      it('should include subgraphId in error issue', async () => {
        const convertSpy = jest
          .spyOn(builder as any, 'convertAcdbSubgraphPropertyData')
          .mockImplementation(() => {
            throw new Error('Test error');
          });

        const properties: AcdbSubgraphProperties[] = [
          {
            subgraphId: 42,
            properties: new Map(),
          },
        ];

        const result = await builder.buildSubgraphs(
          properties,
          TEST_FILE_SYSTEM_ID,
        );

        convertSpy.mockRestore();

        expect(result.issues[0].impactedEntity?.systemId).toBe(42);
      });

      it('should use correct error code in issues', async () => {
        const convertSpy = jest
          .spyOn(builder as any, 'convertAcdbSubgraphPropertyData')
          .mockImplementation(() => {
            throw new Error('Test error');
          });

        const properties: AcdbSubgraphProperties[] = [
          {
            subgraphId: 1,
            properties: new Map(),
          },
        ];

        const result = await builder.buildSubgraphs(
          properties,
          TEST_FILE_SYSTEM_ID,
        );

        convertSpy.mockRestore();

        expect(result.issues[0].code).toBe(ERROR_CODES.INVALID_ENTITY_DATA);
      });

      it('should handle unknown error types', async () => {
        const convertSpy = jest
          .spyOn(builder as any, 'convertAcdbSubgraphPropertyData')
          .mockImplementation(() => {
            throw 'String error'; // Non-Error object
          });

        const properties: AcdbSubgraphProperties[] = [
          {
            subgraphId: 1,
            properties: new Map(),
          },
        ];

        const result = await builder.buildSubgraphs(
          properties,
          TEST_FILE_SYSTEM_ID,
        );

        convertSpy.mockRestore();

        expect(result.issues).toHaveLength(1);
        expect(result.issues[0].message).toBe('Unknown error');
      });
    });

    describe('Logging', () => {
      it('should log conversion complete with success and error counts', async () => {
        const properties: AcdbSubgraphProperties[] = [
          {
            subgraphId: 1,
            properties: new Map(),
          },
          {
            subgraphId: 2,
            properties: new Map(),
          },
        ];

        await builder.buildSubgraphs(properties, TEST_FILE_SYSTEM_ID);

        expect(mockLogger.logInfo).toHaveBeenCalledWith(
          expect.objectContaining({
            eventName: 'subgraph_building_complete',
            description:
              'Successfully built 2 subgraphs with system IDs assigned, 0 failed',
            component: 'SubgraphBuilder',
            tag: 'subgraph-building',
          }),
        );
      });

      it('should not log when no logger is provided', async () => {
        const builderWithoutLogger = new SubgraphBuilder(
          mockIdGenerator,
          mockForeignKeyMapper,
        );

        const properties: AcdbSubgraphProperties[] = [
          {
            subgraphId: 1,
            properties: new Map(),
          },
        ];

        // Should not throw error
        await expect(
          builderWithoutLogger.buildSubgraphs(properties, TEST_FILE_SYSTEM_ID),
        ).resolves.not.toThrow();
      });
    });

    describe('BuildResult Structure', () => {
      it('should return BuildResult with all required fields', async () => {
        const properties: AcdbSubgraphProperties[] = [
          {
            subgraphId: 1,
            properties: new Map(),
          },
        ];

        const result = await builder.buildSubgraphs(
          properties,
          TEST_FILE_SYSTEM_ID,
        );

        expect(result).toMatchObject({
          entities: expect.any(Array),
          issues: expect.any(Array),
        });
      });

      it('should have entities as Subgraph instances', async () => {
        const properties: AcdbSubgraphProperties[] = [
          {
            subgraphId: 1,
            properties: new Map(),
          },
        ];

        const result = await builder.buildSubgraphs(
          properties,
          TEST_FILE_SYSTEM_ID,
        );

        expect(result.entities[0]).toBeInstanceOf(Subgraph);
      });
    });

    describe('System ID Assignment', () => {
      it('should call idGenerator.getNextId for each subgraph', async () => {
        const properties: AcdbSubgraphProperties[] = [
          {
            subgraphId: 1,
            properties: new Map(),
          },
          {
            subgraphId: 2,
            properties: new Map(),
          },
          {
            subgraphId: 3,
            properties: new Map(),
          },
        ];

        await builder.buildSubgraphs(properties, TEST_FILE_SYSTEM_ID);

        expect(mockIdGenerator.getNextId).toHaveBeenCalledTimes(3);
        expect(mockIdGenerator.getNextId).toHaveBeenCalledWith(
          TEST_FILE_SYSTEM_ID,
        );
      });

      it('should store foreign key mappings for all subgraphs', async () => {
        const properties: AcdbSubgraphProperties[] = [
          {
            subgraphId: 1,
            properties: new Map(),
          },
          {
            subgraphId: 2,
            properties: new Map(),
          },
        ];

        await builder.buildSubgraphs(properties, TEST_FILE_SYSTEM_ID);

        expect(mockForeignKeyMapper.addSubgraphMapping).toHaveBeenCalledTimes(
          2,
        );
      });

      it('should assign unique system IDs to each subgraph', async () => {
        const properties: AcdbSubgraphProperties[] = [
          {
            subgraphId: 1,
            properties: new Map(),
          },
          {
            subgraphId: 2,
            properties: new Map(),
          },
        ];

        const result = await builder.buildSubgraphs(
          properties,
          TEST_FILE_SYSTEM_ID,
        );

        const systemIds = result.entities.map(e => e.systemId);
        const uniqueSystemIds = new Set(systemIds);
        expect(uniqueSystemIds.size).toBe(systemIds.length);
      });
    });

    describe('name deduplication', () => {
      function makeProps(id: number): AcdbSubgraphProperties {
        return {subgraphId: id, properties: new Map()};
      }

      it('should suffix all members of a duplicate group with _1, _2', async () => {
        const result = await builder.buildSubgraphs(
          [makeProps(1), makeProps(2)],
          TEST_FILE_SYSTEM_ID,
          {
            version: {major: 1, minor: 0},
            subgraphs: [
              {id: 1, name: 'RxPath', supportedKeyValues: []},
              {id: 2, name: 'RxPath', supportedKeyValues: []},
            ],
            usecases: [],
            subsystems: [],
            modules: [],
            dataLinks: [],
            payloadMap: [],
          },
        );

        expect(result.entities[0].name).toBe('RxPath_1');
        expect(result.entities[1].name).toBe('RxPath_2');
      });

      it('should suffix only the duplicate group when mixed with unique names', async () => {
        const result = await builder.buildSubgraphs(
          [makeProps(1), makeProps(2), makeProps(3)],
          TEST_FILE_SYSTEM_ID,
          {
            version: {major: 1, minor: 0},
            subgraphs: [
              {id: 1, name: 'RxPath', supportedKeyValues: []},
              {id: 2, name: 'TxPath', supportedKeyValues: []},
              {id: 3, name: 'RxPath', supportedKeyValues: []},
            ],
            usecases: [],
            subsystems: [],
            modules: [],
            dataLinks: [],
            payloadMap: [],
          },
        );

        expect(result.entities[0].name).toBe('RxPath_1');
        expect(result.entities[1].name).toBe('TxPath');
        expect(result.entities[2].name).toBe('RxPath_2');
      });

      it('should leave all names unchanged when all are unique', async () => {
        const result = await builder.buildSubgraphs(
          [makeProps(1), makeProps(2)],
          TEST_FILE_SYSTEM_ID,
          {
            version: {major: 1, minor: 0},
            subgraphs: [
              {id: 1, name: 'RxPath', supportedKeyValues: []},
              {id: 2, name: 'TxPath', supportedKeyValues: []},
            ],
            usecases: [],
            subsystems: [],
            modules: [],
            dataLinks: [],
            payloadMap: [],
          },
        );

        expect(result.entities[0].name).toBe('RxPath');
        expect(result.entities[1].name).toBe('TxPath');
      });

      it('should suffix all three when all share the same name', async () => {
        const result = await builder.buildSubgraphs(
          [makeProps(1), makeProps(2), makeProps(3)],
          TEST_FILE_SYSTEM_ID,
          {
            version: {major: 1, minor: 0},
            subgraphs: [
              {id: 1, name: 'RxPath', supportedKeyValues: []},
              {id: 2, name: 'RxPath', supportedKeyValues: []},
              {id: 3, name: 'RxPath', supportedKeyValues: []},
            ],
            usecases: [],
            subsystems: [],
            modules: [],
            dataLinks: [],
            payloadMap: [],
          },
        );

        expect(result.entities[0].name).toBe('RxPath_1');
        expect(result.entities[1].name).toBe('RxPath_2');
        expect(result.entities[2].name).toBe('RxPath_3');
      });

      it('should log a warning listing the original name and all renamed values', async () => {
        await builder.buildSubgraphs(
          [makeProps(1), makeProps(2)],
          TEST_FILE_SYSTEM_ID,
          {
            version: {major: 1, minor: 0},
            subgraphs: [
              {id: 1, name: 'RxPath', supportedKeyValues: []},
              {id: 2, name: 'RxPath', supportedKeyValues: []},
            ],
            usecases: [],
            subsystems: [],
            modules: [],
            dataLinks: [],
            payloadMap: [],
          },
        );

        expect(mockLogger.logWarn).toHaveBeenCalledWith(
          expect.objectContaining({
            eventName: 'subgraph_name_deduplicated',
            description: expect.stringContaining('RxPath'),
          }),
        );
      });
    });
  });

  describe('with ui-metadata', () => {
    it('should use name from ui-metadata when present', async () => {
      const uiMetadata = {
        version: {major: 1, minor: 0},
        payloadMap: [],
        usecases: [],
        subsystems: [],
        modules: [],
        dataLinks: [],
        subgraphs: [{id: 1, name: 'Speaker', supportedKeyValues: []}],
      };
      const props: AcdbSubgraphProperties[] = [
        {subgraphId: 1, properties: new Map()},
      ];
      const result = await builder.buildSubgraphs(
        props,
        TEST_FILE_SYSTEM_ID,
        uiMetadata as any,
      );
      expect(result.entities[0].name).toBe('Speaker');
    });

    it('should leave the name undefined when absent in ui-metadata', async () => {
      const uiMetadata = {
        version: {major: 1, minor: 0},
        payloadMap: [],
        usecases: [],
        subsystems: [],
        modules: [],
        dataLinks: [],
        subgraphs: [{id: 1, supportedKeyValues: []}],
      };
      const props: AcdbSubgraphProperties[] = [
        {subgraphId: 1, properties: new Map()},
      ];
      const result = await builder.buildSubgraphs(
        props,
        TEST_FILE_SYSTEM_ID,
        uiMetadata as any,
      );
      expect(result.entities[0].name).toBeUndefined();
    });

    it('should leave the name undefined when subgraph not in ui-metadata', async () => {
      const uiMetadata = {
        version: {major: 1, minor: 0},
        payloadMap: [],
        usecases: [],
        subsystems: [],
        modules: [],
        dataLinks: [],
        subgraphs: [],
      };
      const props: AcdbSubgraphProperties[] = [
        {subgraphId: 99, properties: new Map()},
      ];
      const result = await builder.buildSubgraphs(
        props,
        TEST_FILE_SYSTEM_ID,
        uiMetadata as any,
      );
      expect(result.entities[0].name).toBeUndefined();
    });

    it('should build SGKVs from supportedKeyValues', async () => {
      mockForeignKeyMapper.getValueSystemId.mockReturnValue(asSystemId(500));
      const uiMetadata = {
        version: {major: 1, minor: 0},
        payloadMap: [],
        usecases: [],
        subsystems: [],
        modules: [],
        dataLinks: [],
        subgraphs: [
          {
            id: 1,
            name: 'S',
            supportedKeyValues: [{keyValue: '[0xA2000000: 0xA2000001]'}],
          },
        ],
      };
      const props: AcdbSubgraphProperties[] = [
        {subgraphId: 1, properties: new Map()},
      ];
      const result = await builder.buildSubgraphs(
        props,
        TEST_FILE_SYSTEM_ID,
        uiMetadata as any,
      );
      expect(result.entities[0].sgkvs).toHaveLength(1);
      expect(result.entities[0].sgkvs[0].valueDefinitionSystemIds).toEqual([
        500,
      ]);
    });

    it('should report an issue for an unresolved SGKV entry', async () => {
      mockForeignKeyMapper.getValueSystemId.mockReturnValue(undefined);
      const uiMetadata = {
        version: {major: 1, minor: 0},
        payloadMap: [],
        usecases: [],
        subsystems: [],
        modules: [],
        dataLinks: [],
        subgraphs: [
          {id: 1, name: 'S', supportedKeyValues: [{keyValue: '[0xA2: 0xA3]'}]},
        ],
      };
      const props: AcdbSubgraphProperties[] = [
        {subgraphId: 1, properties: new Map()},
      ];
      const result = await builder.buildSubgraphs(
        props,
        TEST_FILE_SYSTEM_ID,
        uiMetadata as any,
      );
      expect(result.entities).toHaveLength(0);
      expect(result.issues).toHaveLength(1);
      expect(result.issues[0].message).toBe(
        'Subgraph S supported key value "[0xA2: 0xA3]": key 0xa2 has no value 0xa3',
      );
    });
  });
});

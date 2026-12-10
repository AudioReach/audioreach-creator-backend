/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {describe, it, expect, beforeEach, jest} from '@jest/globals';
import {TagDataBuilder} from '../../../../../../../src/application/file-operations/upload-file/services/entity-builders/tag-data-builder.js';
import type {ParsedAcdb} from '../../../../../../../src/application/file-operations/upload-file/models/parsed-acdb.js';
import type {ForeignKeyMapper} from '../../../../../../../src/application/file-operations/upload-file/services/foreign-key-mapper.js';
import type {IdGenerationPort} from '../../../../../../../src/application/ports/id-generation/id-generation.port.js';
import type {Logger} from '../../../../../../../src/shared/types/logger.interface.js';
import type {AwspTagDefinition} from '../../../../../../../src/application/file-operations/shared/awsp-serializers/v1/definitions/tag-definition/tag-definition.js';
import {
  createMockIdGenerator,
  createMockForeignKeyMapperWithOverrides,
  createMockForeignKeyMapper,
  createMockLogger,
  createMockIdGeneratorWithOverrides,
} from '../../../../../../helpers/index.js';
import {
  asNaturalId,
  asSystemId,
} from '../../../../../../../src/shared/types/branded-ids.js';

describe('TagDataBuilder', () => {
  let builder: TagDataBuilder;
  let mockIdGenerator: jest.Mocked<IdGenerationPort>;
  let mockForeignKeyMapper: jest.Mocked<ForeignKeyMapper>;
  let mockLogger: jest.Mocked<Logger>;
  const TEST_FILE_SYSTEM_ID = 123;

  beforeEach(() => {
    mockIdGenerator = createMockIdGenerator();
    mockForeignKeyMapper = createMockForeignKeyMapper();
    mockLogger = createMockLogger();
    builder = new TagDataBuilder(mockIdGenerator, mockLogger);
  });

  describe('buildTagDataByModule', () => {
    it('should return empty map when no tag data chunks are present', async () => {
      // Arrange
      const mockParsedAcdb = {
        getChunk: jest.fn().mockReturnValue(undefined),
      } as unknown as jest.Mocked<ParsedAcdb>;

      // Act
      const result = await builder.buildTagDataByModule(
        mockParsedAcdb,
        mockForeignKeyMapper,
        TEST_FILE_SYSTEM_ID,
      );

      // Assert
      expect(result.size).toBe(0);
    });

    it('should fail when the ACDB has tag data but the AWSP has no tag definitions', async () => {
      const mockParsedAcdb = {
        getChunk: jest.fn().mockImplementation((type: string) => {
          if (type === 'TAG_DATA') return {tagIndexEntries: []};
          return undefined;
        }),
      } as unknown as jest.Mocked<ParsedAcdb>;

      await expect(
        builder.buildTagDataByModule(
          mockParsedAcdb,
          mockForeignKeyMapper,
          TEST_FILE_SYSTEM_ID,
          [],
          new Map(),
        ),
      ).rejects.toThrow(
        'The ACDB has tag data but the AWSP has no tag definitions to resolve its key values',
      );
    });

    it('should fail when datapool chunk is missing', async () => {
      const mockParsedAcdb = {
        getChunk: jest.fn().mockImplementation((type: string) => {
          if (type === 'TAG_DATA') return {tagIndexEntries: []};
          return undefined;
        }),
      } as unknown as jest.Mocked<ParsedAcdb>;

      await expect(
        builder.buildTagDataByModule(
          mockParsedAcdb,
          mockForeignKeyMapper,
          TEST_FILE_SYSTEM_ID,
          [{id: 100, keys: []} as unknown as AwspTagDefinition],
          new Map(),
        ),
      ).rejects.toThrow(
        'Datapool chunk not found; cannot read tag data payloads',
      );
    });

    it('should group TagData by module systemId', async () => {
      // Arrange
      const mockParsedAcdb = {
        getChunk: jest.fn().mockReturnValue(undefined),
      } as unknown as jest.Mocked<ParsedAcdb>;

      // Act
      const result = await builder.buildTagDataByModule(
        mockParsedAcdb,
        mockForeignKeyMapper,
        TEST_FILE_SYSTEM_ID,
      );

      // Assert
      expect(result).toBeInstanceOf(Map);
    });

    it('should produce one KvData with two parameterPayloads when one module has two params sharing the same key vector', async () => {
      // Arrange
      const MODULE_INSTANCE_ID = 10;
      const MODULE_SYSTEM_ID = asSystemId(100);
      const MODULE_DEF_SYSTEM_ID = asSystemId(200);
      const PARAM_ID_A = 1;
      const PARAM_ID_B = 2;
      const PARAM_SYSTEM_ID_A = asSystemId(301);
      const PARAM_SYSTEM_ID_B = asSystemId(302);
      const TAG_ID = 42;
      const TAG_DEF_SYSTEM_ID = asSystemId(500);
      const TAG_DEF_OFFSET = 0;
      const TAG_DOT_OFFSET = 100;
      const DATA_OFFSET_A = 0;
      const DATA_OFFSET_B = 1;
      const VALUE_KEY_ID = 7;
      const VALUE_SYSTEM_ID = asSystemId(700);

      const payloadA = new Uint8Array([0xaa]);
      const payloadB = new Uint8Array([0xbb]);

      // One tag LUT table with one key vector entry pointing at two (moduleId, paramId) pairs
      const tagDataDefEntry = {
        taggedIdEntries: [
          {moduleInstanceId: MODULE_INSTANCE_ID, paramId: PARAM_ID_A},
          {moduleInstanceId: MODULE_INSTANCE_ID, paramId: PARAM_ID_B},
        ],
      };
      const tagDataDotEntry = {
        taggedDataOffsets: [DATA_OFFSET_A, DATA_OFFSET_B],
      };

      const mockTagDataChunk = {
        tagIndexEntries: [
          {subgraphId: 1, tagId: TAG_ID, offsetTagDataTable: 0},
        ],
        getTagLutDataTable: jest.fn().mockReturnValue({
          tagKeyVectorEntries: [
            {
              tagKeyValues: [VALUE_KEY_ID],
              offsetTagDataDEF: TAG_DEF_OFFSET,
              offsetTagDataDOT: TAG_DOT_OFFSET,
            },
          ],
        }),
        getTagDataDefEntry: jest.fn().mockReturnValue(tagDataDefEntry),
        getTagDataDotEntry: jest.fn().mockReturnValue(tagDataDotEntry),
      };

      const mockDatapoolChunk = {
        getDataAtOffset: jest.fn().mockImplementation((offset: number) => {
          if (offset === DATA_OFFSET_A) return payloadA;
          if (offset === DATA_OFFSET_B) return payloadB;
          return null;
        }),
      };

      const mockParsedAcdb = {
        getChunk: jest.fn().mockImplementation((type: string) => {
          if (type === 'TAG_DATA') return mockTagDataChunk;
          if (type === 'DATAPOOL') return mockDatapoolChunk;
          return undefined;
        }),
      } as unknown as jest.Mocked<ParsedAcdb>;

      const mockFkMapper = createMockForeignKeyMapperWithOverrides({
        getTagDefinitionSystemId: jest.fn().mockReturnValue(TAG_DEF_SYSTEM_ID),
        getSpfModuleSystemId: jest.fn().mockReturnValue(MODULE_SYSTEM_ID),
        getValueSystemId: jest.fn().mockReturnValue(VALUE_SYSTEM_ID),
        getParamDefinitionSystemId: jest
          .fn()
          .mockImplementation((_modDefId: unknown, paramNaturalId: unknown) => {
            if (paramNaturalId === PARAM_ID_A) return PARAM_SYSTEM_ID_A;
            if (paramNaturalId === PARAM_ID_B) return PARAM_SYSTEM_ID_B;
            return undefined;
          }),
      } as unknown as Partial<jest.Mocked<ForeignKeyMapper>>);

      const instanceToDefinitionMap = new Map([
        [asNaturalId(MODULE_INSTANCE_ID), MODULE_DEF_SYSTEM_ID],
      ]);

      const awspTagDefinition = {
        id: TAG_ID,
        keys: [{id: VALUE_KEY_ID}],
      };

      let idCounter = 1000;
      const mockIdGen = createMockIdGeneratorWithOverrides({
        getNextId: jest.fn().mockImplementation(async () => idCounter++),
      });
      const localBuilder = new TagDataBuilder(mockIdGen, mockLogger);

      // Act
      const result = await localBuilder.buildTagDataByModule(
        mockParsedAcdb,
        mockFkMapper,
        TEST_FILE_SYSTEM_ID,
        [awspTagDefinition] as any,
        instanceToDefinitionMap,
      );

      // Assert: one module entry
      expect(result.size).toBe(1);
      const tagDataList = result.get(MODULE_SYSTEM_ID)!;
      expect(tagDataList).toHaveLength(1);

      const tagData = tagDataList[0];
      expect(tagData.tagDefinitionSystemId).toBe(TAG_DEF_SYSTEM_ID);

      // One KvData (not two) despite two params
      expect(tagData.tkvs).toHaveLength(1);
      const kvData = tagData.tkvs[0];

      // Both params are attached as parameterPayloads on that single KvData
      expect(kvData.parameterPayloads).toHaveLength(2);
      const paramIds = kvData.parameterPayloads.map(
        p => p.paramDefintionSystemId,
      );
      expect(paramIds).toContain(PARAM_SYSTEM_ID_A);
      expect(paramIds).toContain(PARAM_SYSTEM_ID_B);
    });
  });

  describe('resolveTagKeyValuesToValueSystemIds', () => {
    it('should resolve values position-by-position against the tag keys', () => {
      mockForeignKeyMapper.getValueSystemId.mockImplementation(
        (keyId: unknown, valueId: unknown) =>
          (keyId as number) * 1000 + (valueId as number),
      );
      const tagDefinition = {
        id: 100,
        keys: [{id: 1}, {id: 2}],
      } as unknown as AwspTagDefinition;

      const result = (builder as any).resolveTagKeyValuesToValueSystemIds(
        [10, 20],
        100,
        mockForeignKeyMapper,
        tagDefinition,
      );

      expect(result).toEqual([1010, 2020]);
    });

    it('should throw when the tag definition is missing', () => {
      expect(() =>
        (builder as any).resolveTagKeyValuesToValueSystemIds(
          [10, 20, 30],
          100,
          mockForeignKeyMapper,
          undefined,
        ),
      ).toThrow(
        'Tag definition not found or has no supported keys for tagId 100',
      );
    });

    it('should throw when there is no key at a value position', () => {
      const tagDefinition = {
        id: 100,
        keys: [{id: 1}],
      } as unknown as AwspTagDefinition;
      mockForeignKeyMapper.getValueSystemId.mockReturnValue(5 as any);

      expect(() =>
        (builder as any).resolveTagKeyValuesToValueSystemIds(
          [10, 20],
          100,
          mockForeignKeyMapper,
          tagDefinition,
        ),
      ).toThrow('No supported key at position 1 for tag 100');
    });

    it('should throw when a value is not in the key definitions', () => {
      const tagDefinition = {
        id: 100,
        keys: [{id: 1}],
      } as unknown as AwspTagDefinition;
      mockForeignKeyMapper.getValueSystemId.mockReturnValue(undefined);

      expect(() =>
        (builder as any).resolveTagKeyValuesToValueSystemIds(
          [10],
          100,
          mockForeignKeyMapper,
          tagDefinition,
        ),
      ).toThrow('Value system ID not found for value 10 in key 1 for tag 100');
    });
  });
});

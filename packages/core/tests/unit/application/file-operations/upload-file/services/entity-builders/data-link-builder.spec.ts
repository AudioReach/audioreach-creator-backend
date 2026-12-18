/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {jest} from '@jest/globals';
import {ISSUE_CODE} from '../../../../../../../src/shared/issues/operational-codes.js';
import {DataLinkBuilder} from '../../../../../../../src/application/file-operations/upload-file/services/entity-builders/data-link-builder.js';
import {DataLink} from '../../../../../../../src/domain/entities/usecase-data/links/data-link.js';
import {DATA_LINK_TYPE} from '../../../../../../../src/domain/entities/usecase-data/links/data-link-type.js';
import type {DataLink as DataLinkProperty} from '../../../../../../../src/application/file-operations/shared/acdb-chunks/spf-properties/types.js';
import type {Logger} from '../../../../../../../src/shared/types/logger.interface.js';
import type {IdGenerationPort} from '../../../../../../../src/application/ports/id-generation/id-generation.port.js';
import type {ForeignKeyMapper} from '../../../../../../../src/application/file-operations/upload-file/services/foreign-key-mapper.js';
import {asSystemId} from '../../../../../../../src/shared/types/branded-ids.js';
import type {
  DataLinkBuildResult,
  DataLinkRecord,
} from '../../../../../../../src/application/file-operations/upload-file/services/entity-builders/data-link-builder.js';
import {LINK_RECORD_ORIGIN} from '../../../../../../../src/domain/validation/upload/upload-link-candidate.js';
import type {LinkRecordCopy} from '../../../../../../../src/domain/validation/upload/upload-link-candidate.js';
import type {UiMetadata} from '../../../../../../../src/application/file-operations/shared/awsp-serializers/v1/ui-metadata/index.js';
import type {EntityRef} from '../../../../../../../src/domain/identity/entity-identity.js';
import {DATA_LINK_ENDPOINT_PART} from '../../../../../../../src/domain/validation/upload/upload-build-issue.factory.js';
import {IssueRenderer} from '../../../../../../../src/application/issues/issue-renderer.js';
import {
  createMockLogger,
  createMockIdGenerator,
  createMockForeignKeyMapper,
} from '../../../../../../helpers/index.js';

describe('DataLinkBuilder', () => {
  let builder: DataLinkBuilder;
  let mockLogger: jest.Mocked<Logger>;
  let mockIdGenerator: jest.Mocked<IdGenerationPort>;
  let mockForeignKeyMapper: jest.Mocked<ForeignKeyMapper>;
  const TEST_FILE_SYSTEM_ID = 123;

  // Helper function to calculate expected system ID from instance ID
  const getExpectedSystemId = (instanceId: number): number => instanceId * 10;

  /** The ref ForeignKeyMapper returns for a mapped module instance. */
  const moduleRef = (instanceId: number): EntityRef<'SpfModule'> => ({
    entityType: 'SpfModule',
    systemId: getExpectedSystemId(instanceId),
    identity: {definitionName: `Module_${instanceId}`, naturalId: instanceId},
  });

  /** The ref ForeignKeyMapper returns for a mapped data port, named with its module. */
  const portRef = (
    instanceId: number,
    portId: number,
    systemId: number,
  ): EntityRef<'DataPort'> => ({
    entityType: 'DataPort',
    systemId,
    identity: {
      node: moduleRef(instanceId),
      port: {name: `Port_${portId}`, naturalId: portId},
    },
  });

  /** The module instances in `instanceIds` are not in the file; every other one is mapped. */
  const modulesMissing = (...instanceIds: number[]): void => {
    mockForeignKeyMapper.getSpfModuleRef.mockImplementation(id =>
      instanceIds.includes(id as unknown as number)
        ? undefined
        : moduleRef(id as unknown as number),
    );
  };

  // systemId of the subgraph whose link property holds the records in most tests
  const SUBGRAPH_SYSTEM_ID = 0x5001;

  /** Wraps each property as a SUBGRAPH copy, as EntityBuilderService does for a subgraph's link property. */
  const toRecords = (
    properties: DataLinkProperty[],
    subgraphSystemId: number = SUBGRAPH_SYSTEM_ID,
  ): DataLinkRecord[] =>
    properties.map(property => ({
      property,
      copy: {
        origin: LINK_RECORD_ORIGIN.Subgraph,
        subgraphSystemId,
        isInterGraph: property.isInterGraph,
      },
    }));

  /** Runs the builder on SUBGRAPH records and returns the whole result. */
  const build = (
    properties: DataLinkProperty[],
    uiMetadata?: UiMetadata,
  ): Promise<DataLinkBuildResult> =>
    builder.buildDataLinks(
      toRecords(properties),
      TEST_FILE_SYSTEM_ID,
      uiMetadata,
    );

  /** Runs the builder and returns only the built links, for tests that check links. */
  const buildLinks = async (
    properties: DataLinkProperty[],
    uiMetadata?: UiMetadata,
  ): Promise<DataLink[]> =>
    (await build(properties, uiMetadata)).candidates.map(
      candidate => candidate.link,
    );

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

    // Every module instance and port is mapped; module systemIds differ per instance
    modulesMissing();
    mockForeignKeyMapper.getSourceDataPortRef.mockImplementation(
      (instanceId, portId) =>
        portRef(
          instanceId as unknown as number,
          portId as unknown as number,
          200,
        ),
    );
    mockForeignKeyMapper.getDestinationDataPortRef.mockImplementation(
      (instanceId, portId) =>
        portRef(
          instanceId as unknown as number,
          portId as unknown as number,
          300,
        ),
    );
    // Return distinct subgraph IDs so intra vs intra-usecase can be differentiated
    mockForeignKeyMapper.getSubgraphSystemIdForModuleInstance.mockImplementation(
      instanceId => asSystemId(2000 + (instanceId as unknown as number)),
    );

    builder = new DataLinkBuilder(
      mockIdGenerator,
      mockForeignKeyMapper,
      mockLogger,
    );
  });

  describe('buildDataLinks', () => {
    describe('Happy Path', () => {
      it('should build data links successfully with system IDs assigned', async () => {
        const dataLinkProperties: DataLinkProperty[] = [
          {
            sourceInstanceId: 101,
            destinationInstanceId: 102,
            sourcePortId: 1,
            destinationPortId: 2,
            isInterGraph: false,
          },
          {
            sourceInstanceId: 103,
            destinationInstanceId: 104,
            sourcePortId: 3,
            destinationPortId: 4,
            isInterGraph: true,
          },
        ];

        const result = await buildLinks(dataLinkProperties);

        expect(result).toHaveLength(2);

        // Verify first data link
        expect(result[0].systemId).toBeGreaterThan(0);
        expect(result[0].fileSystemId).toBe(TEST_FILE_SYSTEM_ID);
        expect(result[0].sourceNodeSystemId).toBe(getExpectedSystemId(101));
        expect(result[0].destinationNodeSystemId).toBe(
          getExpectedSystemId(102),
        );
        expect(result[0].sourcePortSystemId).toBe(200);
        expect(result[0].destinationPortSystemId).toBe(300);
        expect(result[0].linkType).toBe(DATA_LINK_TYPE.Normal);

        // Verify second data link
        expect(result[1].systemId).toBeGreaterThan(0);
        expect(result[1].linkType).toBe(DATA_LINK_TYPE.InterUsecase);

        // Verify ID generation was called
        expect(mockIdGenerator.getNextId).toHaveBeenCalledTimes(2);
        expect(mockIdGenerator.getNextId).toHaveBeenCalledWith(
          TEST_FILE_SYSTEM_ID,
        );
      });

      it('should handle empty input arrays', async () => {
        const result = await build([]);

        expect(result).toEqual({candidates: [], uploadIssueFacts: []});
        expect(mockLogger.logDebug).toHaveBeenCalledWith(
          expect.objectContaining({
            eventName: 'no_data_link_properties',
            description: 'No data link properties provided for building',
          }),
        );
      });

      it('should deduplicate data links with identical natural IDs', async () => {
        const dataLinkProperties: DataLinkProperty[] = [
          {
            sourceInstanceId: 101,
            destinationInstanceId: 102,
            sourcePortId: 1,
            destinationPortId: 2,
            isInterGraph: false,
          },
          {
            sourceInstanceId: 101,
            destinationInstanceId: 102,
            sourcePortId: 1,
            destinationPortId: 2,
            isInterGraph: false,
          },
          {
            sourceInstanceId: 103,
            destinationInstanceId: 104,
            sourcePortId: 3,
            destinationPortId: 4,
            isInterGraph: true,
          },
        ];

        const result = await buildLinks(dataLinkProperties);

        expect(result).toHaveLength(2);
        expect(mockLogger.logInfo).toHaveBeenCalledWith(
          expect.objectContaining({
            eventName: 'data_link_deduplication',
            description: expect.stringContaining('3 total → 2 unique links'),
          }),
        );
      });

      it('should log completion message', async () => {
        const dataLinkProperties: DataLinkProperty[] = [
          {
            sourceInstanceId: 101,
            destinationInstanceId: 102,
            sourcePortId: 1,
            destinationPortId: 2,
            isInterGraph: false,
          },
        ];

        await buildLinks(dataLinkProperties);

        expect(mockLogger.logInfo).toHaveBeenCalledWith(
          expect.objectContaining({
            eventName: 'data_link_building_complete',
            description: expect.stringContaining('system IDs assigned'),
            component: 'DataLinkBuilder',
          }),
        );
      });

      it('should assign unique system IDs to each data link', async () => {
        const dataLinkProperties: DataLinkProperty[] = [
          {
            sourceInstanceId: 101,
            destinationInstanceId: 102,
            sourcePortId: 1,
            destinationPortId: 2,
            isInterGraph: false,
          },
          {
            sourceInstanceId: 103,
            destinationInstanceId: 104,
            sourcePortId: 3,
            destinationPortId: 4,
            isInterGraph: true,
          },
        ];

        const result = await buildLinks(dataLinkProperties);

        const systemIds = result.map(link => link.systemId);
        const uniqueSystemIds = new Set(systemIds);
        expect(uniqueSystemIds.size).toBe(systemIds.length);
      });
    });

    describe('Edge Cases', () => {
      it('should return empty array when input is null', async () => {
        const result = await builder.buildDataLinks(
          null as any,
          TEST_FILE_SYSTEM_ID,
        );

        expect(result).toEqual({candidates: [], uploadIssueFacts: []});
      });

      it('should return empty array when input is undefined', async () => {
        const result = await builder.buildDataLinks(
          undefined as any,
          TEST_FILE_SYSTEM_ID,
        );

        expect(result).toEqual({candidates: [], uploadIssueFacts: []});
      });

      it('should handle all duplicates', async () => {
        const dataLinkProperties: DataLinkProperty[] = [
          {
            sourceInstanceId: 101,
            destinationInstanceId: 102,
            sourcePortId: 1,
            destinationPortId: 2,
            isInterGraph: false,
          },
          {
            sourceInstanceId: 101,
            destinationInstanceId: 102,
            sourcePortId: 1,
            destinationPortId: 2,
            isInterGraph: false,
          },
          {
            sourceInstanceId: 101,
            destinationInstanceId: 102,
            sourcePortId: 1,
            destinationPortId: 2,
            isInterGraph: false,
          },
        ];

        const result = await buildLinks(dataLinkProperties);

        expect(result).toHaveLength(1);
      });
    });

    describe('Error Handling', () => {
      it('should skip data link when source module mapping fails', async () => {
        modulesMissing(101);

        const dataLinkProperties: DataLinkProperty[] = [
          {
            sourceInstanceId: 101,
            destinationInstanceId: 102,
            sourcePortId: 1,
            destinationPortId: 2,
            isInterGraph: false,
          },
        ];

        const result = await buildLinks(dataLinkProperties);

        expect(result).toHaveLength(0);
        expect(mockLogger.logWarn).toHaveBeenCalledWith(
          expect.objectContaining({
            eventName: 'source_module_mapping_failed',
            description: expect.stringContaining('Failed to map source module'),
          }),
        );
      });

      it('should skip data link when destination module mapping fails', async () => {
        modulesMissing(102);

        const dataLinkProperties: DataLinkProperty[] = [
          {
            sourceInstanceId: 101,
            destinationInstanceId: 102,
            sourcePortId: 1,
            destinationPortId: 2,
            isInterGraph: false,
          },
        ];

        const result = await buildLinks(dataLinkProperties);

        expect(result).toHaveLength(0);
        expect(mockLogger.logWarn).toHaveBeenCalledWith(
          expect.objectContaining({
            eventName: 'destination_module_mapping_failed',
            description: expect.stringContaining(
              'Failed to map destination module',
            ),
          }),
        );
      });

      it('should skip data link when source port mapping fails', async () => {
        mockForeignKeyMapper.getSourceDataPortRef.mockReturnValue(undefined);

        const dataLinkProperties: DataLinkProperty[] = [
          {
            sourceInstanceId: 101,
            destinationInstanceId: 102,
            sourcePortId: 1,
            destinationPortId: 2,
            isInterGraph: false,
          },
        ];

        const result = await buildLinks(dataLinkProperties);

        expect(result).toHaveLength(0);
        expect(mockLogger.logWarn).toHaveBeenCalledWith(
          expect.objectContaining({
            eventName: 'source_port_mapping_failed',
            description: expect.stringContaining('Failed to map source port'),
          }),
        );
      });

      it('should skip data link when destination port mapping fails', async () => {
        mockForeignKeyMapper.getDestinationDataPortRef.mockReturnValue(
          undefined,
        );

        const dataLinkProperties: DataLinkProperty[] = [
          {
            sourceInstanceId: 101,
            destinationInstanceId: 102,
            sourcePortId: 1,
            destinationPortId: 2,
            isInterGraph: false,
          },
        ];

        const result = await buildLinks(dataLinkProperties);

        expect(result).toHaveLength(0);
        expect(mockLogger.logWarn).toHaveBeenCalledWith(
          expect.objectContaining({
            eventName: 'destination_port_mapping_failed',
            description: expect.stringContaining(
              'Failed to map destination port',
            ),
          }),
        );
      });

      it('should continue processing after a conversion failure', async () => {
        modulesMissing(101); // the first link's source module

        const dataLinkProperties: DataLinkProperty[] = [
          {
            sourceInstanceId: 101,
            destinationInstanceId: 102,
            sourcePortId: 1,
            destinationPortId: 2,
            isInterGraph: false,
          },
          {
            sourceInstanceId: 103,
            destinationInstanceId: 104,
            sourcePortId: 3,
            destinationPortId: 4,
            isInterGraph: true,
          },
        ];

        const result = await buildLinks(dataLinkProperties);

        expect(result).toHaveLength(1);
      });

      it('should handle unexpected errors during conversion', async () => {
        mockForeignKeyMapper.getSpfModuleRef.mockImplementation(() => {
          throw new Error('Unexpected error');
        });

        const dataLinkProperties: DataLinkProperty[] = [
          {
            sourceInstanceId: 101,
            destinationInstanceId: 102,
            sourcePortId: 1,
            destinationPortId: 2,
            isInterGraph: false,
          },
        ];

        const result = await buildLinks(dataLinkProperties);

        expect(result).toHaveLength(0);
        expect(mockLogger.logWarn).toHaveBeenCalledWith(
          expect.objectContaining({
            eventName: 'data_link_conversion_error',
            description: expect.stringContaining('Unexpected error converting'),
          }),
        );
      });
    });

    describe('Logging', () => {
      it('should log deduplication results', async () => {
        const dataLinkProperties: DataLinkProperty[] = [
          {
            sourceInstanceId: 101,
            destinationInstanceId: 102,
            sourcePortId: 1,
            destinationPortId: 2,
            isInterGraph: false,
          },
          {
            sourceInstanceId: 101,
            destinationInstanceId: 102,
            sourcePortId: 1,
            destinationPortId: 2,
            isInterGraph: false,
          },
        ];

        await buildLinks(dataLinkProperties);

        expect(mockLogger.logInfo).toHaveBeenCalledWith(
          expect.objectContaining({
            eventName: 'data_link_deduplication',
            description:
              'Data link deduplication: 2 total → 1 unique links (1 extra copies kept on their link)',
            component: 'DataLinkBuilder',
          }),
        );
      });

      it('should not log when no logger is provided', async () => {
        const builderWithoutLogger = new DataLinkBuilder(
          mockIdGenerator,
          mockForeignKeyMapper,
        );

        const dataLinkProperties: DataLinkProperty[] = [
          {
            sourceInstanceId: 101,
            destinationInstanceId: 102,
            sourcePortId: 1,
            destinationPortId: 2,
            isInterGraph: false,
          },
        ];

        await expect(
          builderWithoutLogger.buildDataLinks(
            toRecords(dataLinkProperties),
            TEST_FILE_SYSTEM_ID,
          ),
        ).resolves.not.toThrow();
      });
    });

    describe('System ID Assignment', () => {
      it('should call idGenerator.getNextId for each unique data link', async () => {
        const dataLinkProperties: DataLinkProperty[] = [
          {
            sourceInstanceId: 101,
            destinationInstanceId: 102,
            sourcePortId: 1,
            destinationPortId: 2,
            isInterGraph: false,
          },
          {
            sourceInstanceId: 103,
            destinationInstanceId: 104,
            sourcePortId: 3,
            destinationPortId: 4,
            isInterGraph: true,
          },
        ];

        await buildLinks(dataLinkProperties);

        expect(mockIdGenerator.getNextId).toHaveBeenCalledTimes(2);
        expect(mockIdGenerator.getNextId).toHaveBeenCalledWith(
          TEST_FILE_SYSTEM_ID,
        );
      });

      it('should not call idGenerator when all links fail conversion', async () => {
        modulesMissing(101, 102);

        const dataLinkProperties: DataLinkProperty[] = [
          {
            sourceInstanceId: 101,
            destinationInstanceId: 102,
            sourcePortId: 1,
            destinationPortId: 2,
            isInterGraph: false,
          },
        ];

        await buildLinks(dataLinkProperties);

        expect(mockIdGenerator.getNextId).not.toHaveBeenCalled();
      });
    });

    describe('DataLink Entity', () => {
      it('should create DataLink instances', async () => {
        const dataLinkProperties: DataLinkProperty[] = [
          {
            sourceInstanceId: 101,
            destinationInstanceId: 102,
            sourcePortId: 1,
            destinationPortId: 2,
            isInterGraph: false,
          },
        ];

        const result = await buildLinks(dataLinkProperties);

        expect(result[0]).toBeInstanceOf(DataLink);
      });

      it('should preserve linkType flag', async () => {
        const dataLinkProperties: DataLinkProperty[] = [
          {
            sourceInstanceId: 101,
            destinationInstanceId: 102,
            sourcePortId: 1,
            destinationPortId: 2,
            isInterGraph: true,
          },
        ];

        const result = await buildLinks(dataLinkProperties);

        expect(result[0].linkType).toBe(DATA_LINK_TYPE.InterUsecase);
      });
    });

    describe('Candidates', () => {
      // A dangling link stored in both of its subgraphs
      const danglingCopyInSource: DataLinkProperty = {
        sourceInstanceId: 101,
        sourcePortId: 1,
        destinationInstanceId: 102,
        destinationPortId: 2,
        isInterGraph: true,
      };
      const otherLink: DataLinkProperty = {
        sourceInstanceId: 103,
        sourcePortId: 3,
        destinationInstanceId: 104,
        destinationPortId: 4,
        isInterGraph: false,
      };
      const copyInSource: LinkRecordCopy = {
        origin: LINK_RECORD_ORIGIN.Subgraph,
        subgraphSystemId: 0x5001,
        isInterGraph: true,
      };
      const copyInDestination: LinkRecordCopy = {
        origin: LINK_RECORD_ORIGIN.Subgraph,
        subgraphSystemId: 0x5002,
        isInterGraph: true,
      };
      const copyInPair: LinkRecordCopy = {
        origin: LINK_RECORD_ORIGIN.SubgraphPair,
        pairSourceSubgraphSystemId: 0x5001,
        pairDestSubgraphSystemId: 0x5002,
        isInterGraph: false,
      };

      it('keeps every copy of the same link on one candidate, in file order', async () => {
        const records: DataLinkRecord[] = [
          {property: danglingCopyInSource, copy: copyInSource},
          {property: otherLink, copy: copyInPair},
          {property: {...danglingCopyInSource}, copy: copyInDestination},
        ];

        const result = await builder.buildDataLinks(
          records,
          TEST_FILE_SYSTEM_ID,
        );

        expect(result.candidates).toHaveLength(2);
        expect(result.candidates[0].copies).toEqual([
          copyInSource,
          copyInDestination,
        ]);
        expect(result.candidates[1].copies).toEqual([copyInPair]);
        expect(result.uploadIssueFacts).toEqual([]);
      });

      it('builds one link per candidate: one systemId and one mapping', async () => {
        const records: DataLinkRecord[] = [
          {property: danglingCopyInSource, copy: copyInSource},
          {property: {...danglingCopyInSource}, copy: copyInDestination},
        ];

        const result = await builder.buildDataLinks(
          records,
          TEST_FILE_SYSTEM_ID,
        );

        expect(result.candidates).toHaveLength(1);
        expect(result.candidates[0].link.systemId).toBe(1);
        expect(mockIdGenerator.getNextId).toHaveBeenCalledTimes(1);
        expect(mockForeignKeyMapper.addDataLinkMapping).toHaveBeenCalledTimes(
          1,
        );
        expect(mockForeignKeyMapper.addDataLinkMapping).toHaveBeenCalledWith(
          101,
          1,
          102,
          2,
          1,
        );
      });

      it('takes linkType from the first copy', async () => {
        const records: DataLinkRecord[] = [
          {
            property: {...danglingCopyInSource, isInterGraph: false},
            copy: copyInPair,
          },
          {property: danglingCopyInSource, copy: copyInSource},
        ];

        const result = await builder.buildDataLinks(
          records,
          TEST_FILE_SYSTEM_ID,
        );

        expect(result.candidates).toHaveLength(1);
        expect(result.candidates[0].link.linkType).toBe(DATA_LINK_TYPE.Normal);
      });

      it("sets fileIds to the file's own IDs for the link", async () => {
        const result = await build([danglingCopyInSource]);

        expect(result.candidates[0].fileIds).toEqual({
          sourceInstanceId: 101,
          sourcePortId: 1,
          destinationInstanceId: 102,
          destinationPortId: 2,
        });
      });

      it('sets both port refs, with identity, from the lookups of the endpoint checks', async () => {
        const result = await build([danglingCopyInSource]);

        expect(result.candidates[0].sourcePort).toEqual(portRef(101, 1, 200));
        expect(result.candidates[0].destinationPort).toEqual(
          portRef(102, 2, 300),
        );
        // One lookup per end: the candidate reuses the refs of the endpoint checks
        expect(mockForeignKeyMapper.getSourceDataPortRef).toHaveBeenCalledTimes(
          1,
        );
        expect(
          mockForeignKeyMapper.getDestinationDataPortRef,
        ).toHaveBeenCalledTimes(1);
      });

      it('keeps links with the same modules but different ports apart', async () => {
        const result = await build([
          danglingCopyInSource,
          {...danglingCopyInSource, destinationPortId: 5},
        ]);

        expect(result.candidates).toHaveLength(2);
      });
    });

    describe(`${ISSUE_CODE.LINK_DATA_ENDPOINT_NOT_FOUND}: endpoint not found`, () => {
      // 101 = 0x65, 102 = 0x66
      const LINK: DataLinkProperty = {
        sourceInstanceId: 101,
        sourcePortId: 1,
        destinationInstanceId: 102,
        destinationPortId: 2,
        isInterGraph: false,
      };
      const UPLOAD_ISSUE_KEY = `${ISSUE_CODE.LINK_DATA_ENDPOINT_NOT_FOUND}:0x00000065:0x00000001->0x00000066:0x00000002`;
      const SOURCE_PORT = portRef(101, 1, 200);
      const DESTINATION_PORT = portRef(102, 2, 300);
      const {
        SourceModule,
        DestinationModule,
        SourcePort,
        DestinationPort,
        SourceSubgraph,
        DestinationSubgraph,
      } = DATA_LINK_ENDPOINT_PART;

      /** The subgraph of the module instance `instanceId` cannot be found; every other one maps to 2000 + instanceId. */
      const subgraphMissingFor = (instanceId: number): void => {
        mockForeignKeyMapper.getSubgraphSystemIdForModuleInstance.mockImplementation(
          id =>
            (id as unknown as number) === instanceId
              ? undefined
              : asSystemId(2000 + (id as unknown as number)),
        );
      };

      /** Builds LINK, checks that no candidate and exactly one fact came out, and returns the fact. */
      const buildOneIssue = async () => {
        const result = await build([LINK]);
        expect(result.candidates).toEqual([]);
        expect(result.uploadIssueFacts).toHaveLength(1);
        return result.uploadIssueFacts[0];
      };

      it('builds a candidate and no issue when modules, ports and subgraphs are all found', async () => {
        const result = await build([LINK]);

        expect(result.candidates).toHaveLength(1);
        expect(result.uploadIssueFacts).toEqual([]);
      });

      it('names a missing source module by its instance ID, with no source ref and no port', async () => {
        modulesMissing(101);

        const fact = await buildOneIssue();

        expect(fact.code).toBe(ISSUE_CODE.LINK_DATA_ENDPOINT_NOT_FOUND);
        expect(fact.impactedEntity).toBeUndefined();
        expect(fact.relatedEntities).toEqual({
          destinationPort: DESTINATION_PORT,
        });
        expect(fact.params).toEqual({
          sourceInstanceId: 101,
          missing: SourceModule,
          uploadIssueKey: UPLOAD_ISSUE_KEY,
        });
        expect(IssueRenderer.renderWithoutReads([fact])[0].message).toBe(
          "Data link from module instance 0x00000065 to Module 'Module_102' " +
            '(0x00000066) / Port_2 was not loaded: module instance 0x00000065 ' +
            'cannot be found.',
        );
      });

      it('names a missing destination module by its instance ID, with no destination ref', async () => {
        modulesMissing(102);

        const fact = await buildOneIssue();

        expect(fact.relatedEntities).toEqual({sourcePort: SOURCE_PORT});
        expect(fact.params).toEqual({
          destinationInstanceId: 102,
          missing: DestinationModule,
          uploadIssueKey: UPLOAD_ISSUE_KEY,
        });
      });

      it('reports both module instances, with no refs and no port or subgraph lookups', async () => {
        modulesMissing(101, 102);

        const fact = await buildOneIssue();

        expect(fact.relatedEntities).toEqual({});
        expect(fact.params).toEqual({
          sourceInstanceId: 101,
          destinationInstanceId: 102,
          missing: `${SourceModule},${DestinationModule}`,
          uploadIssueKey: UPLOAD_ISSUE_KEY,
        });
        expect(
          mockForeignKeyMapper.getSourceDataPortRef,
        ).not.toHaveBeenCalled();
        expect(
          mockForeignKeyMapper.getDestinationDataPortRef,
        ).not.toHaveBeenCalled();
        expect(
          mockForeignKeyMapper.getSubgraphSystemIdForModuleInstance,
        ).not.toHaveBeenCalled();
      });

      it('names a missing source port by its module ref and port ID', async () => {
        mockForeignKeyMapper.getSourceDataPortRef.mockReturnValue(undefined);

        const fact = await buildOneIssue();

        expect(fact.relatedEntities).toEqual({
          sourceModule: moduleRef(101),
          destinationPort: DESTINATION_PORT,
        });
        expect(fact.params).toEqual({
          sourcePortId: 1,
          missing: SourcePort,
          uploadIssueKey: UPLOAD_ISSUE_KEY,
        });
      });

      it('names a missing destination port by its module ref and port ID', async () => {
        mockForeignKeyMapper.getDestinationDataPortRef.mockReturnValue(
          undefined,
        );

        const fact = await buildOneIssue();

        expect(fact.relatedEntities).toEqual({
          sourcePort: SOURCE_PORT,
          destinationModule: moduleRef(102),
        });
        expect(fact.params).toEqual({
          destinationPortId: 2,
          missing: DestinationPort,
          uploadIssueKey: UPLOAD_ISSUE_KEY,
        });
      });

      it('names a found source by its port ref when the destination module is missing', async () => {
        modulesMissing(102);

        const fact = await buildOneIssue();

        expect(fact.relatedEntities).toEqual({sourcePort: SOURCE_PORT});
        expect(fact.params).not.toHaveProperty('sourcePortId');
        expect(fact.params).not.toHaveProperty('sourceInstanceId');
        expect(fact.params).toHaveProperty('destinationInstanceId', 102);
      });

      it('names the source by its module when the source subgraph is missing, even though its port was found', async () => {
        subgraphMissingFor(101);

        const fact = await buildOneIssue();

        expect(fact.relatedEntities).toEqual({
          sourceModule: moduleRef(101),
          destinationPort: DESTINATION_PORT,
        });
        expect(fact.params).toEqual({
          sourcePortId: 1,
          missing: SourceSubgraph,
          uploadIssueKey: UPLOAD_ISSUE_KEY,
        });
      });

      it('names the destination by its module when the destination subgraph is missing', async () => {
        subgraphMissingFor(102);

        const fact = await buildOneIssue();

        expect(fact.relatedEntities).toEqual({
          sourcePort: SOURCE_PORT,
          destinationModule: moduleRef(102),
        });
        expect(fact.params).toEqual({
          destinationPortId: 2,
          missing: DestinationSubgraph,
          uploadIssueKey: UPLOAD_ISSUE_KEY,
        });
      });

      it('lists everything missing in one issue: source module and destination port', async () => {
        modulesMissing(101);
        mockForeignKeyMapper.getDestinationDataPortRef.mockReturnValue(
          undefined,
        );

        const fact = await buildOneIssue();

        expect(fact.relatedEntities).toEqual({
          destinationModule: moduleRef(102),
        });
        expect(fact.params).toEqual({
          sourceInstanceId: 101,
          destinationPortId: 2,
          missing: `${SourceModule},${DestinationPort}`,
          uploadIssueKey: UPLOAD_ISSUE_KEY,
        });
      });

      it('gives one issue when the same record is stored twice', async () => {
        modulesMissing(101);

        const result = await build([LINK, {...LINK}]);

        expect(result.uploadIssueFacts).toHaveLength(1);
      });

      it('still writes the log line for each missing endpoint', async () => {
        modulesMissing(101);
        mockForeignKeyMapper.getDestinationDataPortRef.mockReturnValue(
          undefined,
        );

        await build([LINK]);

        expect(mockLogger.logWarn).toHaveBeenCalledWith(
          expect.objectContaining({eventName: 'source_module_mapping_failed'}),
        );
        expect(mockLogger.logWarn).toHaveBeenCalledWith(
          expect.objectContaining({
            eventName: 'destination_port_mapping_failed',
          }),
        );
      });

      it('keeps an unexpected error log-only, with no issue', async () => {
        mockForeignKeyMapper.getSpfModuleRef.mockImplementation(() => {
          throw new Error('Unexpected error');
        });

        const result = await build([LINK]);

        expect(result.candidates).toEqual([]);
        expect(result.uploadIssueFacts).toEqual([]);
        expect(mockLogger.logWarn).toHaveBeenCalledWith(
          expect.objectContaining({eventName: 'data_link_conversion_error'}),
        );
      });
    });
  });

  describe('DataLinkBuilder classification from ui-metadata', () => {
    it('should set EC for a link matching ui-metadata isEcLink=true', async () => {
      const uiMetadata = {
        version: {major: 1, minor: 0},
        payloadMap: [],
        usecases: [],
        subsystems: [],
        subgraphs: [],
        modules: [],
        dataLinks: [
          {
            isEcLink: true,
            sourceId: 1,
            sourcePortId: 10,
            destinationId: 2,
            destinationPortId: 20,
          },
        ],
      };

      const property: DataLinkProperty = {
        sourceInstanceId: 1,
        sourcePortId: 10,
        destinationInstanceId: 2,
        destinationPortId: 20,
        isInterGraph: false,
      };

      const links = await buildLinks([property], uiMetadata as any);
      expect(links).toHaveLength(1);
      expect(links[0].linkType).toBe(DATA_LINK_TYPE.Ec);
    });

    it('should set NORMAL when a link is not in ui-metadata', async () => {
      const uiMetadata = {
        version: {major: 1, minor: 0},
        payloadMap: [],
        usecases: [],
        subsystems: [],
        subgraphs: [],
        modules: [],
        dataLinks: [],
      };

      const property: DataLinkProperty = {
        sourceInstanceId: 1,
        sourcePortId: 10,
        destinationInstanceId: 2,
        destinationPortId: 20,
        isInterGraph: false,
      };

      const links = await buildLinks([property], uiMetadata as any);
      expect(links).toHaveLength(1);
      expect(links[0].linkType).toBe(DATA_LINK_TYPE.Normal);
    });
  });
});

/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {jest} from '@jest/globals';
import {
  ControlLinkBuilder,
  type ControlLinkBuildResult,
  type ControlLinkRecord,
} from '../../../../../../../src/application/file-operations/upload-file/services/entity-builders/control-link-builder.js';
import {ControlLink} from '../../../../../../../src/domain/entities/usecase-data/links/control-link.js';
import {CONTROL_LINK_TYPE} from '../../../../../../../src/domain/entities/usecase-data/links/control-link-type.js';
import type {ControlLink as ControlLinkProperty} from '../../../../../../../src/application/file-operations/shared/acdb-chunks/spf-properties/types.js';
import type {Logger} from '../../../../../../../src/shared/types/logger.interface.js';
import type {IdGenerationPort} from '../../../../../../../src/application/ports/id-generation/id-generation.port.js';
import type {ForeignKeyMapper} from '../../../../../../../src/application/file-operations/upload-file/services/foreign-key-mapper.js';
import type {EntityRef} from '../../../../../../../src/domain/identity/entity-identity.js';
import {asSystemId} from '../../../../../../../src/shared/types/branded-ids.js';
import {LINK_RECORD_ORIGIN} from '../../../../../../../src/domain/validation/upload/upload-link-candidate.js';
import {IssueRenderer} from '../../../../../../../src/application/issues/issue-renderer.js';
import {FIX_COMMAND_TYPE} from '../../../../../../../src/domain/validation/fix-command-types.js';
import {CONTROL_LINK_ENDPOINT_PART} from '../../../../../../../src/domain/validation/upload/upload-build-issue.factory.js';
import {ISSUE_CODE} from '../../../../../../../src/shared/issues/operational-codes.js';
import {
  createMockLogger,
  createMockIdGenerator,
  createMockForeignKeyMapper,
} from '../../../../../../helpers/index.js';

describe('ControlLinkBuilder', () => {
  let builder: ControlLinkBuilder;
  let mockLogger: jest.Mocked<Logger>;
  let mockIdGenerator: jest.Mocked<IdGenerationPort>;
  let mockForeignKeyMapper: jest.Mocked<ForeignKeyMapper>;
  const TEST_FILE_SYSTEM_ID = 123;

  // Helper function to calculate expected system ID from instance ID
  const getExpectedSystemId = (instanceId: number): number => instanceId * 10;

  // Wraps parsed records as copies from one subgraph's link property (subgraph systemId 1).
  const asRecords = (properties: ControlLinkProperty[]): ControlLinkRecord[] =>
    properties.map(property => ({
      property,
      copy: {
        origin: LINK_RECORD_ORIGIN.Subgraph,
        subgraphSystemId: 1,
        isInterGraph: property.isInterGraph,
      },
    }));

  // The built links of a build result, in candidate order.
  const linksOf = (result: ControlLinkBuildResult): ControlLink[] =>
    result.candidates.map(candidate => candidate.link);

  // What Chapter 4's getSpfModuleRef returns: the module's systemId (instanceId * 10) and identity.
  const moduleRefOf = (instanceId: number): EntityRef<'SpfModule'> => ({
    entityType: 'SpfModule',
    systemId: getExpectedSystemId(instanceId),
    identity: {definitionName: 'Gain', naturalId: instanceId},
  });

  // What Chapter 4's getControlPortRef returns: the port's systemId (portId * 10 unless given) and its LinkEndpoint identity.
  const portRefOf = (
    instanceId: number,
    portId: number,
    systemId: number = portId * 10,
  ): EntityRef<'ControlPort'> => ({
    entityType: 'ControlPort',
    systemId,
    identity: {
      node: moduleRefOf(instanceId),
      port: {name: null, naturalId: portId},
    },
  });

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

    mockForeignKeyMapper.getSpfModuleRef.mockImplementation(instanceId =>
      moduleRefOf(Number(instanceId)),
    );
    mockForeignKeyMapper.getControlPortRef.mockImplementation(
      (instanceId, portId) => portRefOf(Number(instanceId), Number(portId)),
    );
    mockForeignKeyMapper.getSubgraphSystemIdForModuleInstance.mockImplementation(
      instanceId => asSystemId(3000 + (instanceId as unknown as number)),
    );

    builder = new ControlLinkBuilder(
      mockIdGenerator,
      mockForeignKeyMapper,
      mockLogger,
    );
  });

  describe('buildControlLinks', () => {
    describe('Happy Path', () => {
      it('should build control links successfully with system IDs assigned', async () => {
        const controlLinkProperties: ControlLinkProperty[] = [
          {
            peer1InstanceId: 101,
            peer2InstanceId: 102,
            peer1PortId: 1,
            peer2PortId: 2,
            intents: [1001, 1002],
            heapId: 5,
            isInterGraph: false,
          },
          {
            peer1InstanceId: 103,
            peer2InstanceId: 104,
            peer1PortId: 3,
            peer2PortId: 4,
            intents: [1003],
            heapId: 6,
            isInterGraph: true,
          },
        ];

        const result = await builder.buildControlLinks(
          asRecords(controlLinkProperties),
          TEST_FILE_SYSTEM_ID,
        );

        expect(linksOf(result)).toHaveLength(2);
        expect(result.controlPortIntents.size).toBeGreaterThan(0);

        // Verify first control link
        expect(linksOf(result)[0].systemId).toBeGreaterThan(0);
        expect(linksOf(result)[0].fileSystemId).toBe(TEST_FILE_SYSTEM_ID);
        expect(linksOf(result)[0].peerNodeASystemId).toBe(
          getExpectedSystemId(101),
        );
        expect(linksOf(result)[0].peerNodeBSystemId).toBe(
          getExpectedSystemId(102),
        );
        expect(linksOf(result)[0].nodeAPortSystemId).toBe(10); // peer1PortId(1) * 10
        expect(linksOf(result)[0].nodeBPortSystemId).toBe(20); // peer2PortId(2) * 10
        expect(linksOf(result)[0].heapId).toBe(5);
        expect(linksOf(result)[0].linkType).toBe(CONTROL_LINK_TYPE.Normal);

        // Verify second control link
        expect(linksOf(result)[1].systemId).toBeGreaterThan(0);
        expect(linksOf(result)[1].heapId).toBe(6);
        expect(linksOf(result)[1].linkType).toBe(
          CONTROL_LINK_TYPE.InterUsecase,
        );

        // Verify ID generation was called
        expect(mockIdGenerator.getNextId).toHaveBeenCalledTimes(2);
        expect(mockIdGenerator.getNextId).toHaveBeenCalledWith(
          TEST_FILE_SYSTEM_ID,
        );
      });

      it('should handle empty input arrays', async () => {
        const result = await builder.buildControlLinks([], TEST_FILE_SYSTEM_ID);

        expect(linksOf(result)).toEqual([]);
        expect(result.controlPortIntents.size).toBe(0);
        expect(mockLogger.logDebug).toHaveBeenCalledWith(
          expect.objectContaining({
            eventName: 'no_control_link_properties',
            description: 'No control link properties provided for building',
          }),
        );
      });

      it('should deduplicate control links by composite key', async () => {
        const controlLinkProperties: ControlLinkProperty[] = [
          {
            peer1InstanceId: 101,
            peer2InstanceId: 102,
            peer1PortId: 1,
            peer2PortId: 2,
            intents: [1001],
            heapId: 5,
            isInterGraph: false,
          },
          {
            peer1InstanceId: 101,
            peer2InstanceId: 102,
            peer1PortId: 1,
            peer2PortId: 2,
            intents: [1001],
            heapId: 5,
            isInterGraph: false,
          },
          {
            peer1InstanceId: 103,
            peer2InstanceId: 104,
            peer1PortId: 3,
            peer2PortId: 4,
            intents: [1002],
            heapId: 6,
            isInterGraph: true,
          },
        ];

        const result = await builder.buildControlLinks(
          asRecords(controlLinkProperties),
          TEST_FILE_SYSTEM_ID,
        );

        expect(linksOf(result)).toHaveLength(2);
        expect(mockLogger.logInfo).toHaveBeenCalledWith(
          expect.objectContaining({
            eventName: 'control_link_deduplication',
            description: expect.stringContaining(
              '3 total → 2 unique properties',
            ),
          }),
        );
      });

      it('should treat bidirectional links as identical', async () => {
        const controlLinkProperties: ControlLinkProperty[] = [
          {
            peer1InstanceId: 101,
            peer2InstanceId: 102,
            peer1PortId: 1,
            peer2PortId: 2,
            intents: [1001],
            heapId: 5,
            isInterGraph: false,
          },
          {
            peer1InstanceId: 102,
            peer2InstanceId: 101,
            peer1PortId: 2,
            peer2PortId: 1,
            intents: [1001],
            heapId: 5,
            isInterGraph: false,
          },
        ];

        const result = await builder.buildControlLinks(
          asRecords(controlLinkProperties),
          TEST_FILE_SYSTEM_ID,
        );

        expect(linksOf(result)).toHaveLength(1);
      });

      it('should collect intents for control ports', async () => {
        // Mock to return different port IDs for different module/port combinations
        mockForeignKeyMapper.getControlPortRef.mockImplementation(
          (instanceId, portId) =>
            portRefOf(
              Number(instanceId),
              Number(portId),
              getExpectedSystemId(Number(instanceId)) + Number(portId),
            ),
        );

        const controlLinkProperties: ControlLinkProperty[] = [
          {
            peer1InstanceId: 101,
            peer2InstanceId: 102,
            peer1PortId: 1,
            peer2PortId: 2,
            intents: [1001, 1002],
            heapId: 5,
            isInterGraph: false,
          },
        ];

        const result = await builder.buildControlLinks(
          asRecords(controlLinkProperties),
          TEST_FILE_SYSTEM_ID,
        );

        expect(result.controlPortIntents.size).toBe(2);
        // Check that both ports have intents
        const port1SystemId = getExpectedSystemId(101) + 1; // 1010 + 1 = 1011
        const port2SystemId = getExpectedSystemId(102) + 2; // 1020 + 2 = 1022
        const port1Intents = result.controlPortIntents.get(port1SystemId);
        const port2Intents = result.controlPortIntents.get(port2SystemId);
        expect(port1Intents).toContain(1001);
        expect(port1Intents).toContain(1002);
        expect(port2Intents).toContain(1001);
        expect(port2Intents).toContain(1002);
      });

      it('should log completion message', async () => {
        const controlLinkProperties: ControlLinkProperty[] = [
          {
            peer1InstanceId: 101,
            peer2InstanceId: 102,
            peer1PortId: 1,
            peer2PortId: 2,
            intents: [1001],
            heapId: 5,
            isInterGraph: false,
          },
        ];

        await builder.buildControlLinks(
          asRecords(controlLinkProperties),
          TEST_FILE_SYSTEM_ID,
        );

        expect(mockLogger.logInfo).toHaveBeenCalledWith(
          expect.objectContaining({
            eventName: 'control_link_building_complete',
            description: expect.stringContaining('system IDs assigned'),
            component: 'ControlLinkBuilder',
          }),
        );
      });

      it('should assign unique system IDs to each control link', async () => {
        const controlLinkProperties: ControlLinkProperty[] = [
          {
            peer1InstanceId: 101,
            peer2InstanceId: 102,
            peer1PortId: 1,
            peer2PortId: 2,
            intents: [1001],
            heapId: 5,
            isInterGraph: false,
          },
          {
            peer1InstanceId: 103,
            peer2InstanceId: 104,
            peer1PortId: 3,
            peer2PortId: 4,
            intents: [1002],
            heapId: 6,
            isInterGraph: true,
          },
        ];

        const result = await builder.buildControlLinks(
          asRecords(controlLinkProperties),
          TEST_FILE_SYSTEM_ID,
        );

        const systemIds = linksOf(result).map(link => link.systemId);
        const uniqueSystemIds = new Set(systemIds);
        expect(uniqueSystemIds.size).toBe(systemIds.length);
      });
    });

    describe('Edge Cases', () => {
      it('should return empty result when input is null', async () => {
        const result = await builder.buildControlLinks(
          null as any,
          TEST_FILE_SYSTEM_ID,
        );

        expect(linksOf(result)).toEqual([]);
        expect(result.controlPortIntents.size).toBe(0);
      });

      it('should return empty result when input is undefined', async () => {
        const result = await builder.buildControlLinks(
          undefined as any,
          TEST_FILE_SYSTEM_ID,
        );

        expect(linksOf(result)).toEqual([]);
        expect(result.controlPortIntents.size).toBe(0);
      });

      it('should handle all duplicates', async () => {
        const controlLinkProperties: ControlLinkProperty[] = [
          {
            peer1InstanceId: 101,
            peer2InstanceId: 102,
            peer1PortId: 1,
            peer2PortId: 2,
            intents: [1001],
            heapId: 5,
            isInterGraph: false,
          },
          {
            peer1InstanceId: 101,
            peer2InstanceId: 102,
            peer1PortId: 1,
            peer2PortId: 2,
            intents: [1001],
            heapId: 5,
            isInterGraph: false,
          },
          {
            peer1InstanceId: 101,
            peer2InstanceId: 102,
            peer1PortId: 1,
            peer2PortId: 2,
            intents: [1001],
            heapId: 5,
            isInterGraph: false,
          },
        ];

        const result = await builder.buildControlLinks(
          asRecords(controlLinkProperties),
          TEST_FILE_SYSTEM_ID,
        );

        expect(linksOf(result)).toHaveLength(1);
      });

      it('should handle control links with no intents', async () => {
        const controlLinkProperties: ControlLinkProperty[] = [
          {
            peer1InstanceId: 101,
            peer2InstanceId: 102,
            peer1PortId: 1,
            peer2PortId: 2,
            intents: [],
            heapId: 5,
            isInterGraph: false,
          },
        ];

        const result = await builder.buildControlLinks(
          asRecords(controlLinkProperties),
          TEST_FILE_SYSTEM_ID,
        );

        expect(linksOf(result)).toHaveLength(1);
        expect(result.controlPortIntents.size).toBe(0);
      });
    });

    describe('Error Handling', () => {
      it('should skip control link when peer1 module mapping fails', async () => {
        mockForeignKeyMapper.getSpfModuleRef = jest
          .fn()
          .mockImplementation(() => {
            throw new Error('Module mapping not found');
          }) as any;

        const controlLinkProperties: ControlLinkProperty[] = [
          {
            peer1InstanceId: 101,
            peer2InstanceId: 102,
            peer1PortId: 1,
            peer2PortId: 2,
            intents: [1001],
            heapId: 5,
            isInterGraph: false,
          },
        ];

        const result = await builder.buildControlLinks(
          asRecords(controlLinkProperties),
          TEST_FILE_SYSTEM_ID,
        );

        expect(linksOf(result)).toHaveLength(0);
        expect(mockLogger.logWarn).toHaveBeenCalledWith(
          expect.objectContaining({
            eventName: 'control_link_conversion_failed',
            description: expect.stringContaining(
              'Failed to convert control link',
            ),
          }),
        );
      });

      it('should skip control link when control port mapping fails', async () => {
        mockForeignKeyMapper.getControlPortRef = jest
          .fn()
          .mockImplementation(() => {
            throw new Error('Port mapping not found');
          }) as any;

        const controlLinkProperties: ControlLinkProperty[] = [
          {
            peer1InstanceId: 101,
            peer2InstanceId: 102,
            peer1PortId: 1,
            peer2PortId: 2,
            intents: [1001],
            heapId: 5,
            isInterGraph: false,
          },
        ];

        const result = await builder.buildControlLinks(
          asRecords(controlLinkProperties),
          TEST_FILE_SYSTEM_ID,
        );

        expect(linksOf(result)).toHaveLength(0);
      });

      it('should continue processing after a conversion failure', async () => {
        let callCount = 0;
        mockForeignKeyMapper.getSpfModuleRef = jest
          .fn()
          .mockImplementation((...args: any[]) => {
            callCount++;
            if (callCount === 1) {
              throw new Error('First link fails');
            }
            // Return valid module refs for other calls
            const instanceId = args[0] as any;
            return moduleRefOf(Number(instanceId));
          }) as any;

        const controlLinkProperties: ControlLinkProperty[] = [
          {
            peer1InstanceId: 101,
            peer2InstanceId: 102,
            peer1PortId: 1,
            peer2PortId: 2,
            intents: [1001],
            heapId: 5,
            isInterGraph: false,
          },
          {
            peer1InstanceId: 103,
            peer2InstanceId: 104,
            peer1PortId: 3,
            peer2PortId: 4,
            intents: [1002],
            heapId: 6,
            isInterGraph: true,
          },
        ];

        const result = await builder.buildControlLinks(
          asRecords(controlLinkProperties),
          TEST_FILE_SYSTEM_ID,
        );

        expect(linksOf(result)).toHaveLength(1);
        expect(linksOf(result)[0].heapId).toBe(6);
      });
    });

    describe('Logging', () => {
      it('should log deduplication results', async () => {
        const controlLinkProperties: ControlLinkProperty[] = [
          {
            peer1InstanceId: 101,
            peer2InstanceId: 102,
            peer1PortId: 1,
            peer2PortId: 2,
            intents: [1001],
            heapId: 5,
            isInterGraph: false,
          },
          {
            peer1InstanceId: 101,
            peer2InstanceId: 102,
            peer1PortId: 1,
            peer2PortId: 2,
            intents: [1001],
            heapId: 5,
            isInterGraph: false,
          },
        ];

        await builder.buildControlLinks(
          asRecords(controlLinkProperties),
          TEST_FILE_SYSTEM_ID,
        );

        expect(mockLogger.logInfo).toHaveBeenCalledWith(
          expect.objectContaining({
            eventName: 'control_link_deduplication',
            description:
              'Control link deduplication: 2 total → 1 unique properties (1 duplicate copies kept on their link)',
            component: 'ControlLinkBuilder',
          }),
        );
      });

      it('should not log when no logger is provided', async () => {
        const builderWithoutLogger = new ControlLinkBuilder(
          mockIdGenerator,
          mockForeignKeyMapper,
        );

        const controlLinkProperties: ControlLinkProperty[] = [
          {
            peer1InstanceId: 101,
            peer2InstanceId: 102,
            peer1PortId: 1,
            peer2PortId: 2,
            intents: [1001],
            heapId: 5,
            isInterGraph: false,
          },
        ];

        await expect(
          builderWithoutLogger.buildControlLinks(
            asRecords(controlLinkProperties),
            TEST_FILE_SYSTEM_ID,
          ),
        ).resolves.not.toThrow();
      });
    });

    describe('System ID Assignment', () => {
      it('should call idGenerator.getNextId for each unique control link', async () => {
        const controlLinkProperties: ControlLinkProperty[] = [
          {
            peer1InstanceId: 101,
            peer2InstanceId: 102,
            peer1PortId: 1,
            peer2PortId: 2,
            intents: [1001],
            heapId: 5,
            isInterGraph: false,
          },
          {
            peer1InstanceId: 103,
            peer2InstanceId: 104,
            peer1PortId: 3,
            peer2PortId: 4,
            intents: [1002],
            heapId: 6,
            isInterGraph: true,
          },
        ];

        await builder.buildControlLinks(
          asRecords(controlLinkProperties),
          TEST_FILE_SYSTEM_ID,
        );

        expect(mockIdGenerator.getNextId).toHaveBeenCalledTimes(2);
        expect(mockIdGenerator.getNextId).toHaveBeenCalledWith(
          TEST_FILE_SYSTEM_ID,
        );
      });

      it('should not call idGenerator when all links fail conversion', async () => {
        mockForeignKeyMapper.getSpfModuleRef = jest
          .fn()
          .mockImplementation(() => {
            throw new Error('Mapping failed');
          }) as any;

        const controlLinkProperties: ControlLinkProperty[] = [
          {
            peer1InstanceId: 101,
            peer2InstanceId: 102,
            peer1PortId: 1,
            peer2PortId: 2,
            intents: [1001],
            heapId: 5,
            isInterGraph: false,
          },
        ];

        await builder.buildControlLinks(
          asRecords(controlLinkProperties),
          TEST_FILE_SYSTEM_ID,
        );

        expect(mockIdGenerator.getNextId).not.toHaveBeenCalled();
      });
    });

    describe('ControlLink Entity', () => {
      it('should create ControlLink instances', async () => {
        const controlLinkProperties: ControlLinkProperty[] = [
          {
            peer1InstanceId: 101,
            peer2InstanceId: 102,
            peer1PortId: 1,
            peer2PortId: 2,
            intents: [1001],
            heapId: 5,
            isInterGraph: false,
          },
        ];

        const result = await builder.buildControlLinks(
          asRecords(controlLinkProperties),
          TEST_FILE_SYSTEM_ID,
        );

        expect(linksOf(result)[0]).toBeInstanceOf(ControlLink);
      });

      it('should preserve linkType flag', async () => {
        const controlLinkProperties: ControlLinkProperty[] = [
          {
            peer1InstanceId: 101,
            peer2InstanceId: 102,
            peer1PortId: 1,
            peer2PortId: 2,
            intents: [1001],
            heapId: 5,
            isInterGraph: true,
          },
        ];

        const result = await builder.buildControlLinks(
          asRecords(controlLinkProperties),
          TEST_FILE_SYSTEM_ID,
        );

        expect(linksOf(result)[0].linkType).toBe(
          CONTROL_LINK_TYPE.InterUsecase,
        );
      });

      it('should preserve heapId', async () => {
        const controlLinkProperties: ControlLinkProperty[] = [
          {
            peer1InstanceId: 101,
            peer2InstanceId: 102,
            peer1PortId: 1,
            peer2PortId: 2,
            intents: [1001],
            heapId: 42,
            isInterGraph: false,
          },
        ];

        const result = await builder.buildControlLinks(
          asRecords(controlLinkProperties),
          TEST_FILE_SYSTEM_ID,
        );

        expect(linksOf(result)[0].heapId).toBe(42);
      });
    });

    describe('Intent Collection', () => {
      it('should merge intents from multiple links for same port', async () => {
        let portIdCounter = 200;
        mockForeignKeyMapper.getControlPortRef = jest
          .fn()
          .mockImplementation((...args: any[]) =>
            // Return the same port systemId for both calls
            portRefOf(Number(args[0]), Number(args[1]), portIdCounter),
          ) as any;

        const controlLinkProperties: ControlLinkProperty[] = [
          {
            peer1InstanceId: 101,
            peer2InstanceId: 102,
            peer1PortId: 1,
            peer2PortId: 2,
            intents: [1001, 1002],
            heapId: 5,
            isInterGraph: false,
          },
          {
            peer1InstanceId: 101,
            peer2InstanceId: 103,
            peer1PortId: 1,
            peer2PortId: 3,
            intents: [1003, 1004],
            heapId: 6,
            isInterGraph: false,
          },
        ];

        const result = await builder.buildControlLinks(
          asRecords(controlLinkProperties),
          TEST_FILE_SYSTEM_ID,
        );

        const portIntents = result.controlPortIntents.get(200);
        expect(portIntents).toBeDefined();
        expect(portIntents?.length).toBeGreaterThan(0);
      });

      it('should deduplicate intents for same port', async () => {
        mockForeignKeyMapper.getControlPortRef = jest
          .fn()
          .mockImplementation((...args: any[]) =>
            portRefOf(Number(args[0]), Number(args[1]), 200),
          ) as any;

        const controlLinkProperties: ControlLinkProperty[] = [
          {
            peer1InstanceId: 101,
            peer2InstanceId: 102,
            peer1PortId: 1,
            peer2PortId: 2,
            intents: [1001, 1002],
            heapId: 5,
            isInterGraph: false,
          },
          {
            peer1InstanceId: 101,
            peer2InstanceId: 103,
            peer1PortId: 1,
            peer2PortId: 3,
            intents: [1001, 1003],
            heapId: 6,
            isInterGraph: false,
          },
        ];

        const result = await builder.buildControlLinks(
          asRecords(controlLinkProperties),
          TEST_FILE_SYSTEM_ID,
        );

        const portIntents = result.controlPortIntents.get(200);
        expect(portIntents).toBeDefined();
        // Should have unique intents only
        const uniqueIntents = new Set(portIntents);
        expect(uniqueIntents.size).toBe(portIntents?.length);
      });
    });

    describe('Candidates', () => {
      const LINK_A: ControlLinkProperty = {
        peer1InstanceId: 101,
        peer1PortId: 1,
        peer2InstanceId: 102,
        peer2PortId: 2,
        intents: [1001],
        heapId: 5,
        isInterGraph: true,
      };
      // The same link as LINK_A, written with the peers the other way round.
      const LINK_A_REVERSED: ControlLinkProperty = {
        peer1InstanceId: 102,
        peer1PortId: 2,
        peer2InstanceId: 101,
        peer2PortId: 1,
        intents: [1002],
        heapId: 5,
        isInterGraph: false,
      };
      const LINK_B: ControlLinkProperty = {
        peer1InstanceId: 103,
        peer1PortId: 3,
        peer2InstanceId: 104,
        peer2PortId: 4,
        intents: [],
        heapId: 6,
        isInterGraph: false,
      };
      const records: ControlLinkRecord[] = [
        {
          property: LINK_A,
          copy: {
            origin: LINK_RECORD_ORIGIN.Subgraph,
            subgraphSystemId: 7,
            isInterGraph: true,
          },
        },
        {
          property: LINK_B,
          copy: {
            origin: LINK_RECORD_ORIGIN.Subgraph,
            subgraphSystemId: 7,
            isInterGraph: false,
          },
        },
        {
          property: LINK_A_REVERSED,
          copy: {
            origin: LINK_RECORD_ORIGIN.SubgraphPair,
            pairSourceSubgraphSystemId: 7,
            pairDestSubgraphSystemId: 8,
            isInterGraph: false,
          },
        },
      ];

      it('groups records with the same key into one candidate with every copy in file order', async () => {
        const result = await builder.buildControlLinks(
          records,
          TEST_FILE_SYSTEM_ID,
        );

        expect(result.candidates).toHaveLength(2);
        expect(result.candidates[0].copies).toEqual([
          records[0].copy,
          records[2].copy,
        ]);
        expect(result.candidates[1].copies).toEqual([records[1].copy]);
        expect(result.uploadIssueFacts).toEqual([]);
      });

      it('takes fileIds and linkType from the first copy and assigns one systemId per candidate', async () => {
        const result = await builder.buildControlLinks(
          records,
          TEST_FILE_SYSTEM_ID,
        );

        expect(result.candidates[0].fileIds).toEqual({
          peer1InstanceId: 101,
          peer1PortId: 1,
          peer2InstanceId: 102,
          peer2PortId: 2,
        });
        expect(result.candidates[0].link.linkType).toBe(
          CONTROL_LINK_TYPE.InterUsecase,
        );
        expect(result.candidates[0].link.systemId).toBeGreaterThan(0);
        expect(result.candidates[1].link.systemId).toBeGreaterThan(0);
        expect(mockIdGenerator.getNextId).toHaveBeenCalledTimes(2);
      });

      it('carries both port references from the endpoint checks, in the first copy’s peer order', async () => {
        const result = await builder.buildControlLinks(
          records,
          TEST_FILE_SYSTEM_ID,
        );

        expect(result.candidates[0].peer1Port).toEqual(portRefOf(101, 1));
        expect(result.candidates[0].peer2Port).toEqual(portRefOf(102, 2));
        expect(result.candidates[1].peer1Port).toEqual(portRefOf(103, 3));
        expect(result.candidates[1].peer2Port).toEqual(portRefOf(104, 4));
        // one lookup per peer of each candidate: no second lookup for the refs
        expect(mockForeignKeyMapper.getControlPortRef).toHaveBeenCalledTimes(4);
      });

      it('collects intents from the first copy only, as before', async () => {
        const result = await builder.buildControlLinks(
          records,
          TEST_FILE_SYSTEM_ID,
        );

        // port systemIds are portId * 10 in this spec's mapper mock
        expect(result.controlPortIntents.get(10)).toEqual([1001]);
        expect(result.controlPortIntents.get(20)).toEqual([1001]);
      });
    });

    describe('Missing endpoints', () => {
      const LINK: ControlLinkProperty = {
        peer1InstanceId: 101,
        peer1PortId: 1,
        peer2InstanceId: 102,
        peer2PortId: 2,
        intents: [1001],
        heapId: 5,
        isInterGraph: false,
      };

      it('skips a link whose module is not found and logs control_link_endpoint_not_found with the record key in hex', async () => {
        mockForeignKeyMapper.getSpfModuleRef.mockImplementation(instanceId =>
          Number(instanceId) === 101
            ? undefined
            : moduleRefOf(Number(instanceId)),
        );

        const result = await builder.buildControlLinks(
          asRecords([LINK]),
          TEST_FILE_SYSTEM_ID,
        );

        expect(result.candidates).toEqual([]);
        expect(result.controlPortIntents.size).toBe(0);
        expect(mockLogger.logWarn).toHaveBeenCalledWith(
          expect.objectContaining({
            eventName: 'control_link_endpoint_not_found',
            description: expect.stringContaining(
              '0x00000065:0x00000001<->0x00000066:0x00000002',
            ),
          }),
        );
      });

      it('skips a link whose module has no subgraph and logs dest_subgraph_mapping_failed in hex', async () => {
        mockForeignKeyMapper.getSubgraphSystemIdForModuleInstance.mockImplementation(
          instanceId =>
            Number(instanceId) === 102
              ? undefined
              : asSystemId(3000 + Number(instanceId)),
        );

        const result = await builder.buildControlLinks(
          asRecords([LINK]),
          TEST_FILE_SYSTEM_ID,
        );

        expect(result.candidates).toEqual([]);
        expect(mockLogger.logWarn).toHaveBeenCalledWith(
          expect.objectContaining({
            eventName: 'dest_subgraph_mapping_failed',
            description: expect.stringContaining('0x00000066'),
          }),
        );
      });
    });

    describe(`${ISSUE_CODE.LINK_CONTROL_ENDPOINT_NOT_FOUND}: endpoint not found`, () => {
      const LINK: ControlLinkProperty = {
        peer1InstanceId: 101,
        peer1PortId: 1,
        peer2InstanceId: 102,
        peer2PortId: 2,
        intents: [1001],
        heapId: 5,
        isInterGraph: false,
      };
      // controlLinkRecordKey of LINK (101 = 0x65, 102 = 0x66)
      const KEY = `${ISSUE_CODE.LINK_CONTROL_ENDPOINT_NOT_FOUND}:0x00000065:0x00000001<->0x00000066:0x00000002`;
      const {Peer1Module, Peer2Module, Peer1Port, Peer2Port, Peer2Subgraph} =
        CONTROL_LINK_ENDPOINT_PART;

      // Makes the mapper find nothing for the given module instance IDs,
      // control port IDs, and module instances whose subgraph is unknown.
      function withMissing(missing: {
        modules?: number[];
        ports?: number[];
        subgraphsOf?: number[];
      }): void {
        const modules = new Set(missing.modules ?? []);
        const ports = new Set(missing.ports ?? []);
        const subgraphsOf = new Set(missing.subgraphsOf ?? []);
        mockForeignKeyMapper.getSpfModuleRef.mockImplementation(instanceId =>
          modules.has(Number(instanceId))
            ? undefined
            : moduleRefOf(Number(instanceId)),
        );
        mockForeignKeyMapper.getControlPortRef.mockImplementation(
          (instanceId, portId) =>
            ports.has(Number(portId))
              ? undefined
              : portRefOf(Number(instanceId), Number(portId)),
        );
        mockForeignKeyMapper.getSubgraphSystemIdForModuleInstance.mockImplementation(
          instanceId =>
            subgraphsOf.has(Number(instanceId))
              ? undefined
              : asSystemId(3000 + Number(instanceId)),
        );
      }

      // Builds the records and checks: no candidate, no intents, exactly one fact. Returns the fact.
      async function buildOneIssue(properties: ControlLinkProperty[] = [LINK]) {
        const result = await builder.buildControlLinks(
          asRecords(properties),
          TEST_FILE_SYSTEM_ID,
        );
        expect(result.candidates).toEqual([]);
        expect(result.controlPortIntents.size).toBe(0);
        expect(result.uploadIssueFacts).toHaveLength(1);
        return result.uploadIssueFacts[0];
      }

      it('modules, control ports and subgraphs all found: candidate built with both port refs, no issue', async () => {
        withMissing({});

        const result = await builder.buildControlLinks(
          asRecords([LINK]),
          TEST_FILE_SYSTEM_ID,
        );

        expect(result.candidates).toHaveLength(1);
        expect(result.candidates[0].peer1Port).toEqual(portRefOf(101, 1));
        expect(result.candidates[0].peer2Port).toEqual(portRefOf(102, 2));
        expect(result.uploadIssueFacts).toEqual([]);
      });

      it('peer 1 module missing: peer1InstanceId in params, no peer 1 ref; the message names peer 1 as module instance 0x… with no port', async () => {
        withMissing({modules: [101]});

        const fact = await buildOneIssue();

        expect(fact.code).toBe(ISSUE_CODE.LINK_CONTROL_ENDPOINT_NOT_FOUND);
        expect(fact.impactedEntity).toBeUndefined();
        expect(fact.relatedEntities).toEqual({peer2Port: portRefOf(102, 2)});
        expect(fact.params).toEqual({
          peer1InstanceId: 101,
          missing: Peer1Module,
          uploadIssueKey: KEY,
        });
        expect(fact.fixOptions).toEqual([
          {
            id: 'resolve-upload-issue',
            kind: 'RESOLVE',
            commandType: FIX_COMMAND_TYPE.ResolveUploadIssue,
            commandPayload: {uploadIssueKey: KEY},
            requiredClientInputs: [],
          },
        ]);
        // peer 1's port and subgraph are not looked up
        expect(mockForeignKeyMapper.getControlPortRef).not.toHaveBeenCalledWith(
          101,
          1,
        );
        expect(
          mockForeignKeyMapper.getSubgraphSystemIdForModuleInstance,
        ).not.toHaveBeenCalledWith(101);

        const [issue] = IssueRenderer.renderWithoutReads([fact]);
        expect(issue.message).toBe(
          'Control link between module instance 0x00000065 and ' +
            "Module 'Gain' (0x00000066) / port 0x00000002 was not loaded: " +
            'module instance 0x00000065 cannot be found.',
        );
      });

      it('peer 2 module missing: peer2InstanceId in params, no peer 2 ref; peer 1 (module and port found) named by its port', async () => {
        withMissing({modules: [102]});

        const fact = await buildOneIssue();

        expect(fact.relatedEntities).toEqual({peer1Port: portRefOf(101, 1)});
        expect(fact.params).toEqual({
          peer2InstanceId: 102,
          missing: Peer2Module,
          uploadIssueKey: KEY,
        });
      });

      it('both modules missing: both instance IDs in params, no refs, no port or subgraph looked up', async () => {
        withMissing({modules: [101, 102], ports: [1, 2], subgraphsOf: [101]});

        const fact = await buildOneIssue();

        expect(fact.relatedEntities).toEqual({});
        expect(fact.params).toEqual({
          peer1InstanceId: 101,
          peer2InstanceId: 102,
          missing: [Peer1Module, Peer2Module].join(','),
          uploadIssueKey: KEY,
        });
        expect(mockForeignKeyMapper.getControlPortRef).not.toHaveBeenCalled();
        expect(
          mockForeignKeyMapper.getSubgraphSystemIdForModuleInstance,
        ).not.toHaveBeenCalled();
      });

      it('peer 1 control port missing (module found): peer1Module in relatedEntities, peer1PortId in params', async () => {
        withMissing({ports: [1]});

        const fact = await buildOneIssue();

        expect(fact.relatedEntities).toEqual({
          peer1Module: moduleRefOf(101),
          peer2Port: portRefOf(102, 2),
        });
        expect(fact.params).toEqual({
          peer1PortId: 1,
          missing: Peer1Port,
          uploadIssueKey: KEY,
        });
      });

      it('peer 2 module and port found, subgraph missing: peer2Module ref, no peer2Port, peer2PortId in params', async () => {
        withMissing({subgraphsOf: [102]});

        const fact = await buildOneIssue();

        // the port was found, but Step 4 names peer 2 by its module
        expect(mockForeignKeyMapper.getControlPortRef).toHaveBeenCalledWith(
          102,
          2,
        );
        expect(fact.relatedEntities).toEqual({
          peer1Port: portRefOf(101, 1),
          peer2Module: moduleRefOf(102),
        });
        expect(fact.params).toEqual({
          peer2PortId: 2,
          missing: Peer2Subgraph,
          uploadIssueKey: KEY,
        });
      });

      it('peer 1 module missing and peer 2 control port missing: one issue naming both', async () => {
        withMissing({modules: [101], ports: [2]});

        const fact = await buildOneIssue();

        expect(fact.relatedEntities).toEqual({peer2Module: moduleRefOf(102)});
        expect(fact.params).toEqual({
          peer1InstanceId: 101,
          peer2PortId: 2,
          missing: [Peer1Module, Peer2Port].join(','),
          uploadIssueKey: KEY,
        });
      });

      it('gives one issue for a link record stored twice', async () => {
        withMissing({modules: [101]});

        const fact = await buildOneIssue([LINK, {...LINK}]);

        expect(fact.params).toEqual({
          peer1InstanceId: 101,
          missing: Peer1Module,
          uploadIssueKey: KEY,
        });
      });

      it('keeps other errors log-only', async () => {
        mockForeignKeyMapper.getSpfModuleRef.mockImplementation(() => {
          throw new Error('Module mapping not found');
        });

        const result = await builder.buildControlLinks(
          asRecords([LINK]),
          TEST_FILE_SYSTEM_ID,
        );

        expect(result.candidates).toEqual([]);
        expect(result.uploadIssueFacts).toEqual([]);
        expect(mockLogger.logWarn).toHaveBeenCalledWith(
          expect.objectContaining({
            eventName: 'control_link_conversion_failed',
          }),
        );
      });
    });
  });
});

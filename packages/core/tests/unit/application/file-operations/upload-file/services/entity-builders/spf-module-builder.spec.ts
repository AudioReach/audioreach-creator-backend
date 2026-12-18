/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {jest} from '@jest/globals';
import {SpfModuleBuilder} from '../../../../../../../src/application/file-operations/upload-file/services/entity-builders/spf-module-builder.js';
import {SpfModule} from '../../../../../../../src/domain/entities/usecase-data/module/spf-module.js';
import type {
  SpfModuleInfo,
  ModulePropertyConfig,
} from '../../../../../../../src/application/file-operations/shared/acdb-chunks/spf-properties/types.js';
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
import {MODULE_PORT_STRATEGIES} from '../../../../../../../src/application/file-operations/shared/awsp-serializers/v1/configuration/index.js';
import {PORT_IO_TYPE} from '../../../../../../../src/domain/entities/common/enums/port-io-type.js';
import {asSystemId} from '../../../../../../../src/shared/types/branded-ids.js';
import {FIX_COMMAND_TYPE} from '../../../../../../../src/domain/validation/fix-command-types.js';
import {newModuleDefinitionNotFoundIssue} from '../../../../../../../src/domain/validation/upload/upload-build-issue.factory.js';
import {
  buildUploadIssueKey,
  moduleRecordKey,
} from '../../../../../../../src/domain/validation/upload/upload-issue-key.js';
import {ISSUE_CODE} from '../../../../../../../src/shared/issues/operational-codes.js';

describe('SpfModuleBuilder', () => {
  let builder: SpfModuleBuilder;
  let mockLogger: jest.Mocked<Logger>;
  let mockIdGenerator: jest.Mocked<IdGenerationPort>;
  let mockForeignKeyMapper: jest.Mocked<ForeignKeyMapper>;
  const TEST_FILE_SYSTEM_ID = 123;
  const TEST_PORT_STRATEGY = MODULE_PORT_STRATEGIES.INPUT_EVEN_OUTPUT_ODD;

  // Helper function to create module property config
  const createModulePropertyConfig = (
    instanceId: number,
  ): ModulePropertyConfig =>
    ({
      spfModuleInstanceId: instanceId,
      getPortInfo: () => ({maxInputPorts: 1, maxOutputPorts: 1}),
    }) as any;

  // Default test data for required parameters
  const defaultAwspTagDefinitions: any[] = [];
  const defaultContainerProcessorMap = new Map<number, number>([
    [2, 10],
    [3, 10],
  ]);
  const defaultActiveControlPortInfo = {
    activePortIdsPerModule: new Map<number, Set<number>>(),
  };
  const defaultParsedAcdb: any = {
    getChunk: jest.fn().mockReturnValue(null),
  };
  const defaultSpfModuleDefinitions: any[] = [
    {
      id: 1001,
      name: 'TestModule1',
      fileSystemId: TEST_FILE_SYSTEM_ID,
      systemId: 300,
    },
    {
      id: 1002,
      name: 'TestModule2',
      fileSystemId: TEST_FILE_SYSTEM_ID,
      systemId: 300,
    },
    {
      id: 1003,
      name: 'TestModule3',
      fileSystemId: TEST_FILE_SYSTEM_ID,
      systemId: 300,
    },
  ];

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

    // Mock foreign key mapper methods
    mockForeignKeyMapper.getSubgraphSystemId = jest
      .fn()
      .mockReturnValue(100) as any;
    mockForeignKeyMapper.getContainerSystemId = jest
      .fn()
      .mockReturnValue(200) as any;
    mockForeignKeyMapper.getModuleDefinitionSystemId = jest
      .fn()
      .mockReturnValue(300) as any;
    mockForeignKeyMapper.addSpfModuleMapping = jest.fn() as any;
    mockForeignKeyMapper.addDataPortMapping = jest.fn() as any;
    mockForeignKeyMapper.addControlPortMapping = jest.fn() as any;

    builder = new SpfModuleBuilder(
      mockIdGenerator,
      mockForeignKeyMapper,
      mockLogger,
    );
  });

  it('assigns module parent IDs from subgraph ownership mappings', () => {
    const module = new SpfModule({
      systemId: 600,
      naturalId: 20,
      definitionSystemId: 1,
      containerSystemId: 2,
      subgraphSystemId: 500,
      fileSystemId: TEST_FILE_SYSTEM_ID,
      dataPorts: [],
      controlPorts: [],
    });

    builder.assignParentIds(
      [module],
      new Map([[asSystemId(500), asSystemId(700)]]),
    );

    expect(module.parentSystemId).toBe(700);
  });

  describe('buildSpfModules', () => {
    describe('Happy Path', () => {
      it('should build SPF modules successfully with system IDs assigned', async () => {
        const spfModuleInfos: SpfModuleInfo[] = [
          {
            subgraphId: 1,
            containerId: 2,
            spfModules: [
              {
                instanceId: 101,
                moduleId: 1001,
              },
              {
                instanceId: 102,
                moduleId: 1002,
              },
            ],
          },
        ];

        const modulePropertyConfigs = [
          createModulePropertyConfig(101),
          createModulePropertyConfig(102),
        ];

        const result = await builder.buildSpfModules(
          spfModuleInfos,
          TEST_FILE_SYSTEM_ID,
          TEST_PORT_STRATEGY,
          modulePropertyConfigs,
          defaultSpfModuleDefinitions,
          defaultAwspTagDefinitions,
          defaultContainerProcessorMap,
          defaultActiveControlPortInfo,
          defaultParsedAcdb,
        );

        expect(result.entities).toHaveLength(2);
        expect(result.issues).toEqual([]);

        // Verify first module
        expect(result.entities[0].systemId).toBeGreaterThan(0);
        expect(result.entities[0].fileSystemId).toBe(TEST_FILE_SYSTEM_ID);
        expect(result.entities[0].naturalId).toBe(101);
        expect(result.entities[0].definitionSystemId).toBe(300);
        expect(result.entities[0].containerSystemId).toBe(200);
        expect(result.entities[0].subgraphSystemId).toBe(100);

        // Verify second module
        expect(result.entities[1].systemId).toBeGreaterThan(0);
        expect(result.entities[1].naturalId).toBe(102);

        // Verify ID generation was called
        expect(mockIdGenerator.getNextId).toHaveBeenCalled();

        // Verify foreign key mappings were stored
        expect(mockForeignKeyMapper.addSpfModuleMapping).toHaveBeenCalledTimes(
          2,
        );
      });

      it('stores each module with its definition name and natural ID', async () => {
        const spfModuleInfos: SpfModuleInfo[] = [
          {
            subgraphId: 1,
            containerId: 2,
            spfModules: [{instanceId: 101, moduleId: 1001}],
          },
        ];

        const result = await builder.buildSpfModules(
          spfModuleInfos,
          TEST_FILE_SYSTEM_ID,
          TEST_PORT_STRATEGY,
          [createModulePropertyConfig(101)],
          defaultSpfModuleDefinitions,
          defaultAwspTagDefinitions,
          defaultContainerProcessorMap,
          defaultActiveControlPortInfo,
          defaultParsedAcdb,
        );

        expect(mockForeignKeyMapper.addSpfModuleMapping).toHaveBeenCalledWith(
          101,
          result.entities[0].systemId,
          {alias: undefined, definitionName: 'TestModule1', naturalId: 101},
        );
      });

      it('stores each data port with its name', async () => {
        const spfModuleInfos: SpfModuleInfo[] = [
          {
            subgraphId: 1,
            containerId: 2,
            spfModules: [{instanceId: 101, moduleId: 1001}],
          },
        ];

        const result = await builder.buildSpfModules(
          spfModuleInfos,
          TEST_FILE_SYSTEM_ID,
          TEST_PORT_STRATEGY,
          [createModulePropertyConfig(101)],
          defaultSpfModuleDefinitions,
          defaultAwspTagDefinitions,
          defaultContainerProcessorMap,
          defaultActiveControlPortInfo,
          defaultParsedAcdb,
        );

        const [port] = result.entities[0].dataPorts;
        expect(mockForeignKeyMapper.addDataPortMapping).toHaveBeenCalledWith(
          result.entities[0].systemId,
          port.naturalId,
          port.systemId,
          port.portIoType,
          port.name,
        );
      });

      it('should handle empty input arrays', async () => {
        const result = await builder.buildSpfModules(
          [],
          TEST_FILE_SYSTEM_ID,
          TEST_PORT_STRATEGY,
          [],
          defaultSpfModuleDefinitions,
          defaultAwspTagDefinitions,
          defaultContainerProcessorMap,
          defaultActiveControlPortInfo,
          defaultParsedAcdb,
        );

        expect(result.entities).toEqual([]);
        expect(result.issues).toEqual([]);
      });

      it('should process multiple module infos', async () => {
        const spfModuleInfos: SpfModuleInfo[] = [
          {
            subgraphId: 1,
            containerId: 2,
            spfModules: [
              {
                instanceId: 101,
                moduleId: 1001,
              },
            ],
          },
          {
            subgraphId: 2,
            containerId: 3,
            spfModules: [
              {
                instanceId: 102,
                moduleId: 1002,
              },
            ],
          },
        ];

        const modulePropertyConfigs = [
          createModulePropertyConfig(101),
          createModulePropertyConfig(102),
        ];

        const result = await builder.buildSpfModules(
          spfModuleInfos,
          TEST_FILE_SYSTEM_ID,
          TEST_PORT_STRATEGY,
          modulePropertyConfigs,
          defaultSpfModuleDefinitions,
          defaultAwspTagDefinitions,
          defaultContainerProcessorMap,
          defaultActiveControlPortInfo,
          defaultParsedAcdb,
        );

        expect(result.entities).toHaveLength(2);
      });

      it('should verify correct BuildResult structure', async () => {
        const spfModuleInfos: SpfModuleInfo[] = [
          {
            subgraphId: 1,
            containerId: 2,
            spfModules: [
              {
                instanceId: 101,
                moduleId: 1001,
              },
            ],
          },
        ];

        const modulePropertyConfigs = [createModulePropertyConfig(101)];

        const result = await builder.buildSpfModules(
          spfModuleInfos,
          TEST_FILE_SYSTEM_ID,
          TEST_PORT_STRATEGY,
          modulePropertyConfigs,
          defaultSpfModuleDefinitions,
          defaultAwspTagDefinitions,
          defaultContainerProcessorMap,
          defaultActiveControlPortInfo,
          defaultParsedAcdb,
        );

        expect(result).toHaveProperty('entities');
        expect(result).toHaveProperty('issues');
        expect(Array.isArray(result.entities)).toBe(true);
        expect(Array.isArray(result.issues)).toBe(true);
      });

      it('should log info message on successful conversion', async () => {
        const spfModuleInfos: SpfModuleInfo[] = [
          {
            subgraphId: 1,
            containerId: 2,
            spfModules: [
              {
                instanceId: 101,
                moduleId: 1001,
              },
            ],
          },
        ];

        const modulePropertyConfigs = [createModulePropertyConfig(101)];

        await builder.buildSpfModules(
          spfModuleInfos,
          TEST_FILE_SYSTEM_ID,
          TEST_PORT_STRATEGY,
          modulePropertyConfigs,
          defaultSpfModuleDefinitions,
          defaultAwspTagDefinitions,
          defaultContainerProcessorMap,
          defaultActiveControlPortInfo,
          defaultParsedAcdb,
        );

        expect(mockLogger.logInfo).toHaveBeenCalledWith(
          expect.objectContaining({
            eventName: 'spf_module_building_complete',
            description: expect.stringContaining(
              'Successfully built 1 SPF modules with system IDs assigned',
            ),
            component: 'SpfModuleBuilder',
          }),
        );
      });

      it('should assign fileSystemId to all modules', async () => {
        const spfModuleInfos: SpfModuleInfo[] = [
          {
            subgraphId: 1,
            containerId: 2,
            spfModules: [
              {
                instanceId: 101,
                moduleId: 1001,
              },
              {
                instanceId: 102,
                moduleId: 1002,
              },
            ],
          },
        ];

        const modulePropertyConfigs = [
          createModulePropertyConfig(101),
          createModulePropertyConfig(102),
        ];

        const result = await builder.buildSpfModules(
          spfModuleInfos,
          TEST_FILE_SYSTEM_ID,
          TEST_PORT_STRATEGY,
          modulePropertyConfigs,
          defaultSpfModuleDefinitions,
          defaultAwspTagDefinitions,
          defaultContainerProcessorMap,
          defaultActiveControlPortInfo,
          defaultParsedAcdb,
        );

        expect(result.entities[0].fileSystemId).toBe(TEST_FILE_SYSTEM_ID);
        expect(result.entities[1].fileSystemId).toBe(TEST_FILE_SYSTEM_ID);
      });

      it('should not synthesize an alias when none is provided', async () => {
        const spfModuleInfos: SpfModuleInfo[] = [
          {
            subgraphId: 1,
            containerId: 2,
            spfModules: [
              {
                instanceId: 123,
                moduleId: 1001,
              },
            ],
          },
        ];

        const modulePropertyConfigs = [createModulePropertyConfig(123)];

        // A module definition name is not an instance alias.
        const moduleDefinitionsWithoutName = [
          {
            id: 1001,
            fileSystemId: TEST_FILE_SYSTEM_ID,
            systemId: 300,
          },
        ];

        const result = await builder.buildSpfModules(
          spfModuleInfos,
          TEST_FILE_SYSTEM_ID,
          TEST_PORT_STRATEGY,
          modulePropertyConfigs,
          moduleDefinitionsWithoutName,
          defaultAwspTagDefinitions,
          defaultContainerProcessorMap,
          defaultActiveControlPortInfo,
          defaultParsedAcdb,
        );

        expect(result.entities[0].alias).toBeUndefined();
      });
    });

    describe('Edge Cases', () => {
      it('should return empty result when input is null', async () => {
        const result = await builder.buildSpfModules(
          null as any,
          TEST_FILE_SYSTEM_ID,
          TEST_PORT_STRATEGY,
          [],
          defaultSpfModuleDefinitions,
          defaultAwspTagDefinitions,
          defaultContainerProcessorMap,
          defaultActiveControlPortInfo,
          defaultParsedAcdb,
        );

        expect(result.entities).toEqual([]);
        expect(result.issues).toEqual([]);
      });

      it('should return empty result when input is undefined', async () => {
        const result = await builder.buildSpfModules(
          undefined as any,
          TEST_FILE_SYSTEM_ID,
          TEST_PORT_STRATEGY,
          [],
          defaultSpfModuleDefinitions,
          defaultAwspTagDefinitions,
          defaultContainerProcessorMap,
          defaultActiveControlPortInfo,
          defaultParsedAcdb,
        );

        expect(result.entities).toEqual([]);
        expect(result.issues).toEqual([]);
      });

      it('should handle module infos with empty spfModules array', async () => {
        const spfModuleInfos: SpfModuleInfo[] = [
          {
            subgraphId: 1,
            containerId: 2,
            spfModules: [],
          },
        ];

        const result = await builder.buildSpfModules(
          spfModuleInfos,
          TEST_FILE_SYSTEM_ID,
          TEST_PORT_STRATEGY,
          [],
          defaultSpfModuleDefinitions,
          defaultAwspTagDefinitions,
          defaultContainerProcessorMap,
          defaultActiveControlPortInfo,
          defaultParsedAcdb,
        );

        expect(result.entities).toHaveLength(0);
      });
    });

    describe('Error Handling', () => {
      it('should collect issues when module conversion fails', async () => {
        // Mock foreign key mapper to throw error
        mockForeignKeyMapper.getSubgraphSystemId = jest
          .fn()
          .mockImplementation(() => {
            throw new Error('Subgraph mapping not found');
          }) as any;

        const spfModuleInfos: SpfModuleInfo[] = [
          {
            subgraphId: 1,
            containerId: 2,
            spfModules: [
              {
                instanceId: 101,
                moduleId: 1001,
              },
            ],
          },
        ];

        const result = await builder.buildSpfModules(
          spfModuleInfos,
          TEST_FILE_SYSTEM_ID,
          TEST_PORT_STRATEGY,
          [],
          defaultSpfModuleDefinitions,
          defaultAwspTagDefinitions,
          defaultContainerProcessorMap,
          defaultActiveControlPortInfo,
          defaultParsedAcdb,
        );

        expect(result.entities).toHaveLength(0);
        expect(result.issues).toHaveLength(1);
        expect(result.issues[0].severity).toBe(IssueSeverity.Error);
        expect(result.issues[0].impactedEntity?.entityType).toBe(
          ENTITY_TYPE.SpfModule,
        );
      });

      it('should log warning when conversion fails', async () => {
        mockForeignKeyMapper.getSubgraphSystemId = jest
          .fn()
          .mockImplementation(() => {
            throw new Error('Test error');
          }) as any;

        const spfModuleInfos: SpfModuleInfo[] = [
          {
            subgraphId: 1,
            containerId: 2,
            spfModules: [
              {
                instanceId: 101,
                moduleId: 1001,
              },
            ],
          },
        ];

        await builder.buildSpfModules(
          spfModuleInfos,
          TEST_FILE_SYSTEM_ID,
          TEST_PORT_STRATEGY,
          [],
          defaultSpfModuleDefinitions,
          defaultAwspTagDefinitions,
          defaultContainerProcessorMap,
          defaultActiveControlPortInfo,
          defaultParsedAcdb,
        );

        expect(mockLogger.logWarn).toHaveBeenCalledWith(
          expect.objectContaining({
            eventName: 'spf_module_conversion_failed',
            description: expect.stringContaining(
              'Failed to convert module instance',
            ),
            component: 'SpfModuleBuilder',
          }),
        );
      });

      it('should continue processing after a conversion failure', async () => {
        let callCount = 0;
        mockForeignKeyMapper.getSubgraphSystemId = jest
          .fn()
          .mockImplementation(() => {
            callCount++;
            if (callCount === 1) {
              throw new Error('First module fails');
            }
            return 100;
          }) as any;

        const spfModuleInfos: SpfModuleInfo[] = [
          {
            subgraphId: 1,
            containerId: 2,
            spfModules: [
              {
                instanceId: 101,
                moduleId: 1001,
              },
              {
                instanceId: 102,
                moduleId: 1002,
              },
            ],
          },
        ];

        const modulePropertyConfigs = [
          createModulePropertyConfig(101),
          createModulePropertyConfig(102),
        ];

        const result = await builder.buildSpfModules(
          spfModuleInfos,
          TEST_FILE_SYSTEM_ID,
          TEST_PORT_STRATEGY,
          modulePropertyConfigs,
          defaultSpfModuleDefinitions,
          defaultAwspTagDefinitions,
          defaultContainerProcessorMap,
          defaultActiveControlPortInfo,
          defaultParsedAcdb,
        );

        expect(result.entities).toHaveLength(1);
        expect(result.issues).toHaveLength(1);
      });

      it('should include instanceId in error issue', async () => {
        mockForeignKeyMapper.getSubgraphSystemId = jest
          .fn()
          .mockImplementation(() => {
            throw new Error('Test error');
          }) as any;

        const spfModuleInfos: SpfModuleInfo[] = [
          {
            subgraphId: 1,
            containerId: 2,
            spfModules: [
              {
                instanceId: 42,
                moduleId: 1001,
              },
            ],
          },
        ];

        const result = await builder.buildSpfModules(
          spfModuleInfos,
          TEST_FILE_SYSTEM_ID,
          TEST_PORT_STRATEGY,
          [],
          defaultSpfModuleDefinitions,
          defaultAwspTagDefinitions,
          defaultContainerProcessorMap,
          defaultActiveControlPortInfo,
          defaultParsedAcdb,
        );

        expect(result.issues[0].impactedEntity?.systemId).toBe(42);
      });

      it('should use correct error code in issues', async () => {
        mockForeignKeyMapper.getSubgraphSystemId = jest
          .fn()
          .mockImplementation(() => {
            throw new Error('Test error');
          }) as any;

        const spfModuleInfos: SpfModuleInfo[] = [
          {
            subgraphId: 1,
            containerId: 2,
            spfModules: [
              {
                instanceId: 101,
                moduleId: 1001,
              },
            ],
          },
        ];

        const result = await builder.buildSpfModules(
          spfModuleInfos,
          TEST_FILE_SYSTEM_ID,
          TEST_PORT_STRATEGY,
          [],
          defaultSpfModuleDefinitions,
          defaultAwspTagDefinitions,
          defaultContainerProcessorMap,
          defaultActiveControlPortInfo,
          defaultParsedAcdb,
        );

        expect(result.issues[0].code).toBe(ERROR_CODES.INVALID_ENTITY_DATA);
      });

      it('should handle unknown error types', async () => {
        mockForeignKeyMapper.getSubgraphSystemId = jest
          .fn()
          .mockImplementation(() => {
            throw 'String error'; // Non-Error object
          }) as any;

        const spfModuleInfos: SpfModuleInfo[] = [
          {
            subgraphId: 1,
            containerId: 2,
            spfModules: [
              {
                instanceId: 101,
                moduleId: 1001,
              },
            ],
          },
        ];

        const result = await builder.buildSpfModules(
          spfModuleInfos,
          TEST_FILE_SYSTEM_ID,
          TEST_PORT_STRATEGY,
          [],
          defaultSpfModuleDefinitions,
          defaultAwspTagDefinitions,
          defaultContainerProcessorMap,
          defaultActiveControlPortInfo,
          defaultParsedAcdb,
        );

        expect(result.issues).toHaveLength(1);
        expect(result.issues[0].message).toContain(
          'Module property config not found',
        );
      });
    });

    describe('Logging', () => {
      it('should log conversion complete with success and error counts', async () => {
        const spfModuleInfos: SpfModuleInfo[] = [
          {
            subgraphId: 1,
            containerId: 2,
            spfModules: [
              {
                instanceId: 101,
                moduleId: 1001,
              },
              {
                instanceId: 102,
                moduleId: 1002,
              },
            ],
          },
        ];

        const modulePropertyConfigs = [
          createModulePropertyConfig(101),
          createModulePropertyConfig(102),
        ];

        await builder.buildSpfModules(
          spfModuleInfos,
          TEST_FILE_SYSTEM_ID,
          TEST_PORT_STRATEGY,
          modulePropertyConfigs,
          defaultSpfModuleDefinitions,
          defaultAwspTagDefinitions,
          defaultContainerProcessorMap,
          defaultActiveControlPortInfo,
          defaultParsedAcdb,
        );

        expect(mockLogger.logInfo).toHaveBeenCalledWith(
          expect.objectContaining({
            eventName: 'spf_module_building_complete',
            description:
              'Successfully built 2 SPF modules with system IDs assigned, 0 failed',
            component: 'SpfModuleBuilder',
            tag: 'spf-module-building',
          }),
        );
      });

      it('should not log when no logger is provided', async () => {
        const builderWithoutLogger = new SpfModuleBuilder(
          mockIdGenerator,
          mockForeignKeyMapper,
        );

        const spfModuleInfos: SpfModuleInfo[] = [
          {
            subgraphId: 1,
            containerId: 2,
            spfModules: [
              {
                instanceId: 101,
                moduleId: 1001,
              },
            ],
          },
        ];

        // Should not throw error
        await expect(
          builderWithoutLogger.buildSpfModules(
            spfModuleInfos,
            TEST_FILE_SYSTEM_ID,
            TEST_PORT_STRATEGY,
            [],
            defaultSpfModuleDefinitions,
            defaultAwspTagDefinitions,
            defaultContainerProcessorMap,
            defaultActiveControlPortInfo,
            defaultParsedAcdb,
          ),
        ).resolves.not.toThrow();
      });
    });

    describe('BuildResult Structure', () => {
      it('should return BuildResult with all required fields', async () => {
        const spfModuleInfos: SpfModuleInfo[] = [
          {
            subgraphId: 1,
            containerId: 2,
            spfModules: [
              {
                instanceId: 101,
                moduleId: 1001,
              },
            ],
          },
        ];

        const result = await builder.buildSpfModules(
          spfModuleInfos,
          TEST_FILE_SYSTEM_ID,
          TEST_PORT_STRATEGY,
          [],
          defaultSpfModuleDefinitions,
          defaultAwspTagDefinitions,
          defaultContainerProcessorMap,
          defaultActiveControlPortInfo,
          defaultParsedAcdb,
        );

        expect(result).toMatchObject({
          entities: expect.any(Array),
          issues: expect.any(Array),
        });
      });

      it('should have entities as SpfModule instances', async () => {
        const spfModuleInfos: SpfModuleInfo[] = [
          {
            subgraphId: 1,
            containerId: 2,
            spfModules: [
              {
                instanceId: 101,
                moduleId: 1001,
              },
            ],
          },
        ];

        const modulePropertyConfigs = [createModulePropertyConfig(101)];

        const result = await builder.buildSpfModules(
          spfModuleInfos,
          TEST_FILE_SYSTEM_ID,
          TEST_PORT_STRATEGY,
          modulePropertyConfigs,
          defaultSpfModuleDefinitions,
          defaultAwspTagDefinitions,
          defaultContainerProcessorMap,
          defaultActiveControlPortInfo,
          defaultParsedAcdb,
        );

        expect(result.entities[0]).toBeInstanceOf(SpfModule);
      });
    });

    describe('System ID Assignment', () => {
      it('should call idGenerator.getNextId for each module', async () => {
        const spfModuleInfos: SpfModuleInfo[] = [
          {
            subgraphId: 1,
            containerId: 2,
            spfModules: [
              {
                instanceId: 101,
                moduleId: 1001,
              },
              {
                instanceId: 102,
                moduleId: 1002,
              },
              {
                instanceId: 103,
                moduleId: 1003,
              },
            ],
          },
        ];

        const modulePropertyConfigs = [
          createModulePropertyConfig(101),
          createModulePropertyConfig(102),
          createModulePropertyConfig(103),
        ];

        await builder.buildSpfModules(
          spfModuleInfos,
          TEST_FILE_SYSTEM_ID,
          TEST_PORT_STRATEGY,
          modulePropertyConfigs,
          defaultSpfModuleDefinitions,
          defaultAwspTagDefinitions,
          defaultContainerProcessorMap,
          defaultActiveControlPortInfo,
          defaultParsedAcdb,
        );

        // Called for each module (3 times)
        expect(mockIdGenerator.getNextId).toHaveBeenCalledWith(
          TEST_FILE_SYSTEM_ID,
        );
      });

      it('should store foreign key mappings for all modules', async () => {
        const spfModuleInfos: SpfModuleInfo[] = [
          {
            subgraphId: 1,
            containerId: 2,
            spfModules: [
              {
                instanceId: 101,
                moduleId: 1001,
              },
              {
                instanceId: 102,
                moduleId: 1002,
              },
            ],
          },
        ];

        const modulePropertyConfigs = [
          createModulePropertyConfig(101),
          createModulePropertyConfig(102),
        ];

        await builder.buildSpfModules(
          spfModuleInfos,
          TEST_FILE_SYSTEM_ID,
          TEST_PORT_STRATEGY,
          modulePropertyConfigs,
          defaultSpfModuleDefinitions,
          defaultAwspTagDefinitions,
          defaultContainerProcessorMap,
          defaultActiveControlPortInfo,
          defaultParsedAcdb,
        );

        expect(mockForeignKeyMapper.addSpfModuleMapping).toHaveBeenCalledTimes(
          2,
        );
      });

      it('should assign unique system IDs to each module', async () => {
        const spfModuleInfos: SpfModuleInfo[] = [
          {
            subgraphId: 1,
            containerId: 2,
            spfModules: [
              {
                instanceId: 101,
                moduleId: 1001,
              },
              {
                instanceId: 102,
                moduleId: 1002,
              },
            ],
          },
        ];

        const result = await builder.buildSpfModules(
          spfModuleInfos,
          TEST_FILE_SYSTEM_ID,
          TEST_PORT_STRATEGY,
          [],
          defaultSpfModuleDefinitions,
          defaultAwspTagDefinitions,
          defaultContainerProcessorMap,
          defaultActiveControlPortInfo,
          defaultParsedAcdb,
        );

        const systemIds = result.entities.map(e => e.systemId);
        const uniqueSystemIds = new Set(systemIds);
        expect(uniqueSystemIds.size).toBe(systemIds.length);
      });
    });

    describe(`${ISSUE_CODE.MOD_DEFINITION_NOT_FOUND}: module definition not found`, () => {
      // Container 2 runs on processor 10 (defaultContainerProcessorMap).
      const moduleInfos = (moduleId: number): SpfModuleInfo[] => [
        {
          subgraphId: 1,
          containerId: 2,
          spfModules: [{instanceId: 101, moduleId}],
        },
      ];

      async function build(
        moduleId: number,
        containerProcessorMap = defaultContainerProcessorMap,
      ) {
        return builder.buildSpfModules(
          moduleInfos(moduleId),
          TEST_FILE_SYSTEM_ID,
          TEST_PORT_STRATEGY,
          [createModulePropertyConfig(101)],
          defaultSpfModuleDefinitions,
          defaultAwspTagDefinitions,
          containerProcessorMap,
          defaultActiveControlPortInfo,
          defaultParsedAcdb,
        );
      }

      it('builds the module and adds no issue when the definition is found for the processor', async () => {
        const result = await build(1001);

        expect(result.entities).toHaveLength(1);
        expect(result.uploadIssueFacts).toEqual([]);
        expect(
          mockForeignKeyMapper.getModuleDefinitionSystemId,
        ).toHaveBeenCalledWith(10, 1001);
      });

      it(`skips the module and adds one ${ISSUE_CODE.MOD_DEFINITION_NOT_FOUND} issue with its key and the resolve fix when the AWSP definition is missing`, async () => {
        const result = await build(9999);

        expect(result.entities).toEqual([]);
        expect(result.issues).toEqual([]);
        expect(result.uploadIssueFacts).toEqual([
          newModuleDefinitionNotFoundIssue(
            {instanceId: 101, moduleId: 9999},
            10,
          ),
        ]);
        const uploadIssueKey = buildUploadIssueKey(
          ISSUE_CODE.MOD_DEFINITION_NOT_FOUND,
          moduleRecordKey(101),
        );
        expect(result.uploadIssueFacts[0]).toMatchObject({
          code: ISSUE_CODE.MOD_DEFINITION_NOT_FOUND,
          params: {
            instanceId: 101,
            moduleId: 9999,
            processorId: 10,
            uploadIssueKey,
          },
          fixOptions: [
            {
              kind: 'RESOLVE',
              commandType: FIX_COMMAND_TYPE.ResolveUploadIssue,
              commandPayload: {uploadIssueKey},
            },
          ],
        });
        expect(result.uploadIssueFacts[0].impactedEntity).toBeUndefined();
      });

      it(`skips the module and adds one ${ISSUE_CODE.MOD_DEFINITION_NOT_FOUND} issue when the AWSP definition exists but not for this processor`, async () => {
        mockForeignKeyMapper.getModuleDefinitionSystemId = jest
          .fn()
          .mockReturnValue(undefined) as any;

        const result = await build(1001);

        expect(result.entities).toEqual([]);
        expect(result.issues).toEqual([]);
        expect(result.uploadIssueFacts).toEqual([
          newModuleDefinitionNotFoundIssue(
            {instanceId: 101, moduleId: 1001},
            10,
          ),
        ]);
      });

      it('logs spf_module_definition_not_found with the IDs in hex', async () => {
        await build(9999);

        expect(mockLogger.logWarn).toHaveBeenCalledWith(
          expect.objectContaining({
            eventName: 'spf_module_definition_not_found',
            component: 'SpfModuleBuilder',
            description: expect.stringContaining('0x00000065'),
          }),
        );
      });

      it('keeps the ERR_2004 general issue when the container processor is unknown and an AWSP definition has the module ID', async () => {
        const result = await build(1001, new Map<number, number>());

        expect(result.entities).toEqual([]);
        expect(result.uploadIssueFacts).toEqual([]);
        expect(result.issues).toHaveLength(1);
        expect(result.issues[0].code).toBe(ERROR_CODES.INVALID_ENTITY_DATA);
        expect(result.issues[0].message).toContain(
          'No processor ID found for container 2',
        );
      });

      it(`keeps the ERR_2004 general issue, not ${ISSUE_CODE.MOD_DEFINITION_NOT_FOUND}, when the container processor is unknown and no AWSP definition has the module ID`, async () => {
        const result = await build(9999, new Map<number, number>());

        expect(result.entities).toEqual([]);
        expect(result.uploadIssueFacts).toEqual([]);
        expect(result.issues).toHaveLength(1);
        expect(result.issues[0].code).toBe(ERROR_CODES.INVALID_ENTITY_DATA);
        expect(result.issues[0].message).toContain(
          'Module definition not found for ID: 9999',
        );
      });
    });
  });
});

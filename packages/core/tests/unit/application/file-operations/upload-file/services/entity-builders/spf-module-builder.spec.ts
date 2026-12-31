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
import {
  createMockLogger,
  createMockIdGenerator,
  createMockForeignKeyMapper,
} from '../../../../../../helpers/index.js';
import {MODULE_PORT_STRATEGIES} from '../../../../../../../src/application/file-operations/shared/awsp-serializers/v1/configuration/index.js';
import {PORT_IO_TYPE} from '../../../../../../../src/domain/entities/common/enums/port-io-type.js';
import {asSystemId} from '../../../../../../../src/shared/types/branded-ids.js';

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
    linkIntentsPerPort: new Map<number, Map<number, ReadonlySet<number>>>(),
  };
  const defaultActiveDataPortInfo = {
    inputPortIdsPerModule: new Map<number, Set<number>>(),
    outputPortIdsPerModule: new Map<number, Set<number>>(),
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
          defaultActiveDataPortInfo,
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
          defaultActiveDataPortInfo,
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
          defaultActiveDataPortInfo,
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
          defaultActiveDataPortInfo,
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
          defaultActiveDataPortInfo,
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
          defaultActiveDataPortInfo,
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
          defaultActiveDataPortInfo,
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
          defaultActiveDataPortInfo,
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
          defaultActiveDataPortInfo,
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
          defaultActiveDataPortInfo,
          defaultParsedAcdb,
        );

        expect(result.entities).toHaveLength(0);
      });
    });

    describe('Error Handling', () => {
      it('should fail the build when a module mapping lookup fails', async () => {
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
        const modulePropertyConfigs = [createModulePropertyConfig(101)];

        await expect(
          builder.buildSpfModules(
            spfModuleInfos,
            TEST_FILE_SYSTEM_ID,
            TEST_PORT_STRATEGY,
            modulePropertyConfigs,
            defaultSpfModuleDefinitions,
            defaultAwspTagDefinitions,
            defaultContainerProcessorMap,
            defaultActiveControlPortInfo,
            defaultActiveDataPortInfo,
            defaultParsedAcdb,
          ),
        ).rejects.toThrow(
          'SPF module instance 0x65: Subgraph mapping not found',
        );
        expect(mockIdGenerator.getNextId).not.toHaveBeenCalled();
      });

      it('should fail the build when the module property config is missing', async () => {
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
        const modulePropertyConfigs: any[] = [];

        await expect(
          builder.buildSpfModules(
            spfModuleInfos,
            TEST_FILE_SYSTEM_ID,
            TEST_PORT_STRATEGY,
            modulePropertyConfigs,
            defaultSpfModuleDefinitions,
            defaultAwspTagDefinitions,
            defaultContainerProcessorMap,
            defaultActiveControlPortInfo,
            defaultActiveDataPortInfo,
            defaultParsedAcdb,
          ),
        ).rejects.toThrow(
          'SPF module instance 0x2a: Module property config not found for instance ID: 42',
        );
      });

      it('should fail the build when the module definition is missing', async () => {
        const spfModuleInfos: SpfModuleInfo[] = [
          {
            subgraphId: 1,
            containerId: 2,
            spfModules: [
              {
                instanceId: 101,
                moduleId: 9999,
              },
            ],
          },
        ];
        const modulePropertyConfigs = [createModulePropertyConfig(101)];

        await expect(
          builder.buildSpfModules(
            spfModuleInfos,
            TEST_FILE_SYSTEM_ID,
            TEST_PORT_STRATEGY,
            modulePropertyConfigs,
            defaultSpfModuleDefinitions,
            defaultAwspTagDefinitions,
            defaultContainerProcessorMap,
            defaultActiveControlPortInfo,
            defaultActiveDataPortInfo,
            defaultParsedAcdb,
          ),
        ).rejects.toThrow(
          'SPF module instance 0x65: Module definition not found for ID: 9999',
        );
      });

      it('should stop at the first failing module instance', async () => {
        let callCount = 0;
        mockForeignKeyMapper.getSubgraphSystemId = jest
          .fn()
          .mockImplementation(() => {
            callCount++;
            if (callCount === 2) {
              throw new Error('Second module fails');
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

        await expect(
          builder.buildSpfModules(
            spfModuleInfos,
            TEST_FILE_SYSTEM_ID,
            TEST_PORT_STRATEGY,
            modulePropertyConfigs,
            defaultSpfModuleDefinitions,
            defaultAwspTagDefinitions,
            defaultContainerProcessorMap,
            defaultActiveControlPortInfo,
            defaultActiveDataPortInfo,
            defaultParsedAcdb,
          ),
        ).rejects.toThrow('SPF module instance 0x66: Second module fails');
        expect(mockForeignKeyMapper.addSpfModuleMapping).not.toHaveBeenCalled();
      });

      it('should include non-Error throw values in the message', async () => {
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
        const modulePropertyConfigs = [createModulePropertyConfig(101)];

        await expect(
          builder.buildSpfModules(
            spfModuleInfos,
            TEST_FILE_SYSTEM_ID,
            TEST_PORT_STRATEGY,
            modulePropertyConfigs,
            defaultSpfModuleDefinitions,
            defaultAwspTagDefinitions,
            defaultContainerProcessorMap,
            defaultActiveControlPortInfo,
            defaultActiveDataPortInfo,
            defaultParsedAcdb,
          ),
        ).rejects.toThrow('SPF module instance 0x65: String error');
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
          defaultActiveDataPortInfo,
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
            [createModulePropertyConfig(101)],
            defaultSpfModuleDefinitions,
            defaultAwspTagDefinitions,
            defaultContainerProcessorMap,
            defaultActiveControlPortInfo,
            defaultActiveDataPortInfo,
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
          [createModulePropertyConfig(101)],
          defaultSpfModuleDefinitions,
          defaultAwspTagDefinitions,
          defaultContainerProcessorMap,
          defaultActiveControlPortInfo,
          defaultActiveDataPortInfo,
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
          defaultActiveDataPortInfo,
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
          defaultActiveDataPortInfo,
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
          defaultActiveDataPortInfo,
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
          [createModulePropertyConfig(101), createModulePropertyConfig(102)],
          defaultSpfModuleDefinitions,
          defaultAwspTagDefinitions,
          defaultContainerProcessorMap,
          defaultActiveControlPortInfo,
          defaultActiveDataPortInfo,
          defaultParsedAcdb,
        );

        const systemIds = result.entities.map(e => e.systemId);
        const uniqueSystemIds = new Set(systemIds);
        expect(uniqueSystemIds.size).toBe(systemIds.length);
      });
    });
  });

  describe('control port intents', () => {
    const STATIC_PORT = 0xc0000001;
    const UNLINKED_STATIC_PORT = 0xc0000003;
    const DYNAMIC_PORT = 0x80000004;
    const INTENT_A = 0x080011c9;
    const INTENT_B = 0x08001202;

    const definitionWithControlPorts: any = {
      id: 1001,
      name: 'TestModule1',
      fileSystemId: TEST_FILE_SYSTEM_ID,
      systemId: 300,
      controlPort: {
        staticPorts: [
          {
            id: STATIC_PORT,
            name: 'STATIC',
            intents: [{id: INTENT_A}, {id: INTENT_B}],
          },
          {
            id: UNLINKED_STATIC_PORT,
            name: 'UNLINKED',
            intents: [{id: INTENT_A}, {id: INTENT_B}],
          },
        ],
        dynamicIntents: [{id: INTENT_A}, {id: INTENT_B}],
      },
    };

    const buildPorts = async (
      linkIntents: Map<number, ReadonlySet<number>>,
    ) => {
      const result = await builder.buildSpfModules(
        [
          {
            subgraphId: 1,
            containerId: 2,
            spfModules: [{instanceId: 101, moduleId: 1001}],
          },
        ],
        TEST_FILE_SYSTEM_ID,
        TEST_PORT_STRATEGY,
        [createModulePropertyConfig(101)],
        [definitionWithControlPorts],
        defaultAwspTagDefinitions,
        defaultContainerProcessorMap,
        {linkIntentsPerPort: new Map([[101, linkIntents]])},
        defaultActiveDataPortInfo,
        defaultParsedAcdb,
      );
      const ports = result.entities[0].controlPorts;
      return (portId: number) =>
        ports.find(port => port.naturalId === portId)?.intentIds;
    };

    it('stores only the link intents on a linked dynamic port', async () => {
      const intentsOf = await buildPorts(
        new Map([[DYNAMIC_PORT, new Set([INTENT_B])]]),
      );

      expect(intentsOf(DYNAMIC_PORT)).toEqual([INTENT_B]);
    });

    it('stores only the link intents on a linked static port', async () => {
      const intentsOf = await buildPorts(
        new Map([[STATIC_PORT, new Set([INTENT_B])]]),
      );

      expect(intentsOf(STATIC_PORT)).toEqual([INTENT_B]);
    });

    it('keeps the definition intents on an unlinked static port', async () => {
      const intentsOf = await buildPorts(
        new Map([[STATIC_PORT, new Set([INTENT_B])]]),
      );

      expect(intentsOf(UNLINKED_STATIC_PORT)).toEqual([INTENT_A, INTENT_B]);
    });

    it('stores the union of intents when a port has several links', async () => {
      const intentsOf = await buildPorts(
        new Map([[DYNAMIC_PORT, new Set([INTENT_B, INTENT_A])]]),
      );

      expect(intentsOf(DYNAMIC_PORT)).toEqual([INTENT_B, INTENT_A]);
    });

    it('falls back to the definition intents when the links name none', async () => {
      const intentsOf = await buildPorts(new Map([[DYNAMIC_PORT, new Set()]]));

      expect(intentsOf(DYNAMIC_PORT)).toEqual([INTENT_A, INTENT_B]);
    });
  });
});

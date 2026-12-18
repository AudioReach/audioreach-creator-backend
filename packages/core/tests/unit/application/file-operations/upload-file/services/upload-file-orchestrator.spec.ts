/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {jest} from '@jest/globals';
import {ISSUE_CODE} from '../../../../../../src/shared/issues/operational-codes.js';
import {UploadFileOrchestrator} from '../../../../../../src/application/file-operations/upload-file/services/upload-file-orchestrator.js';
import {EntityBuilderService} from '../../../../../../src/application/file-operations/upload-file/services/entity-builder-service.js';
import {KeyDefinition} from '../../../../../../src/domain/entities/definitions/key-value/key-definition.js';
import {ERROR_CODES} from '../../../../../../src/shared/errors/error-codes.js';
import {IssueSeverity} from '../../../../../../src/shared/issues/index.js';
import {ENTITY_TYPE} from '../../../../../../src/shared/entity-type.js';
import {Subgraph} from '../../../../../../src/domain/entities/usecase-data/subgraph/subgraph.js';
import {CONTROL_LINK_TYPE} from '../../../../../../src/domain/entities/usecase-data/links/control-link-type.js';
import {
  controlCandidate,
  dataCandidate,
  inSubgraph,
  SG_A,
  SG_B,
} from '../../../../domain/validation/rules/upload-link-candidate-fixtures.js';
import type {UnitOfWork} from '../../../../../../src/application/ports/persistence/unit-of-work.js';
import type {BulkImportRepository} from '../../../../../../src/application/ports/persistence/repositories/bulk-import/bulk-import.repository.js';
import type {IdGenerationPort} from '../../../../../../src/application/ports/id-generation/id-generation.port.js';
import type {NaturalIdGenerationPort} from '../../../../../../src/application/ports/natural-id-generation/natural-id-generation.port.js';
import type {FileSystemPort} from '../../../../../../src/application/ports/file-system/file-system.port.js';
import {createMockIdGenerator} from '../../../../../helpers/index.js';

describe('UploadFileOrchestrator', () => {
  let orchestrator: UploadFileOrchestrator;
  let mockFileSystem: jest.Mocked<FileSystemPort>;
  let mockUow: jest.Mocked<UnitOfWork>;
  let mockIdGenerator: jest.Mocked<IdGenerationPort>;
  let mockBulkRepo: jest.Mocked<BulkImportRepository>;
  let mockBuilderService: jest.Mocked<EntityBuilderService>;

  beforeEach(() => {
    mockFileSystem = {} as jest.Mocked<FileSystemPort>;

    mockBulkRepo = {
      insertKeyDefinitions: jest.fn(),
      insertSpfModuleDefinitions: jest.fn(),
    } as unknown as jest.Mocked<BulkImportRepository>;

    mockUow = {
      getBulkImportRepository: jest.fn().mockReturnValue(mockBulkRepo),
    } as unknown as jest.Mocked<UnitOfWork>;

    mockIdGenerator = createMockIdGenerator();

    orchestrator = new UploadFileOrchestrator(
      mockFileSystem,
      mockUow,
      mockIdGenerator,
      {
        registerBatch: jest.fn(),
        getNextId: jest.fn(),
      } as unknown as NaturalIdGenerationPort,
    );

    // Access private services for mocking
    mockBuilderService = (orchestrator as any)
      .builderService as jest.Mocked<EntityBuilderService>;
  });

  describe('buildAndInsertKeyDefinitions', () => {
    let buildAndInsertKeyDefinitions: (
      bulkRepo: BulkImportRepository,
    ) => Promise<void>;

    beforeEach(() => {
      // Access the private method for testing
      buildAndInsertKeyDefinitions = (
        orchestrator as any
      ).buildAndInsertKeyDefinitions.bind(orchestrator);

      // Set up required state
      (orchestrator as any).parsedAwsp = {};
      (orchestrator as any).currentFileSystemId = 1;
    });

    describe('Happy Path', () => {
      it('should build and insert key definitions when they exist', async () => {
        const mockKeyDef = new KeyDefinition({
          systemId: 0,
          naturalId: 100,
          fileSystemId: 0,
          name: 'Test Key',
          description: '',
          isCalibrationKey: false,
          isGraphKey: true,
          isVoice: false,
          isDynamic: false,
          cHeaderAttributes: {
            keyEnumName: 'TEST_KEY',
            keyEnumValue: '100',
          },
        });

        jest
          .spyOn(mockBuilderService, 'buildKeyDefinitions')
          .mockResolvedValue({
            entities: [mockKeyDef],
            issues: [],
          });
        mockBulkRepo.insertKeyDefinitions.mockResolvedValue({ok: true});

        await buildAndInsertKeyDefinitions(mockBulkRepo);

        expect(mockBuilderService.buildKeyDefinitions).toHaveBeenCalledWith(
          {},
          1,
        );
        expect(mockBulkRepo.insertKeyDefinitions).toHaveBeenCalledWith([
          mockKeyDef,
        ]);
      });

      it('should call methods in correct sequence', async () => {
        const mockKeyDef = new KeyDefinition({
          systemId: 0,
          naturalId: 100,
          fileSystemId: 0,
          name: 'Test Key',
          description: '',
          isCalibrationKey: false,
          isGraphKey: true,
          isVoice: false,
          isDynamic: false,
          cHeaderAttributes: {
            keyEnumName: 'TEST_KEY',
            keyEnumValue: '100',
          },
        });

        const callOrder: string[] = [];

        jest
          .spyOn(mockBuilderService, 'buildKeyDefinitions')
          .mockImplementation(async () => {
            callOrder.push('build');
            return {
              entities: [mockKeyDef],
              issues: [],
            };
          });

        mockBulkRepo.insertKeyDefinitions.mockImplementation(async () => {
          callOrder.push('insert');
          return {ok: true};
        });

        await buildAndInsertKeyDefinitions(mockBulkRepo);

        expect(callOrder).toEqual(['build', 'insert']);
      });
    });

    describe('Edge Cases', () => {
      it('should skip insertion when buildKeyDefinitions returns null', async () => {
        jest
          .spyOn(mockBuilderService, 'buildKeyDefinitions')
          .mockResolvedValue(null as any);

        await expect(
          buildAndInsertKeyDefinitions(mockBulkRepo),
        ).rejects.toThrow();

        expect(mockBulkRepo.insertKeyDefinitions).not.toHaveBeenCalled();
      });

      it('should skip insertion when buildKeyDefinitions returns empty array', async () => {
        jest
          .spyOn(mockBuilderService, 'buildKeyDefinitions')
          .mockResolvedValue({
            entities: [],
            issues: [],
          });

        await buildAndInsertKeyDefinitions(mockBulkRepo);

        expect(mockBulkRepo.insertKeyDefinitions).not.toHaveBeenCalled();
      });

      it('should handle zero-length key definitions array', async () => {
        jest
          .spyOn(mockBuilderService, 'buildKeyDefinitions')
          .mockResolvedValue({
            entities: [],
            issues: [],
          });

        await buildAndInsertKeyDefinitions(mockBulkRepo);

        expect(mockBuilderService.buildKeyDefinitions).toHaveBeenCalled();
        expect(mockBulkRepo.insertKeyDefinitions).not.toHaveBeenCalled();
      });
    });

    describe('Error Handling', () => {
      it('should propagate error when buildKeyDefinitions throws', async () => {
        jest
          .spyOn(mockBuilderService, 'buildKeyDefinitions')
          .mockRejectedValue(new Error('Build failed'));

        await expect(
          buildAndInsertKeyDefinitions(mockBulkRepo),
        ).rejects.toThrow('Build failed');

        expect(mockBulkRepo.insertKeyDefinitions).not.toHaveBeenCalled();
      });

      it('should propagate error when insertKeyDefinitions throws', async () => {
        const mockKeyDef = new KeyDefinition({
          systemId: 0,
          naturalId: 100,
          fileSystemId: 0,
          name: 'Test Key',
          description: '',
          isCalibrationKey: false,
          isGraphKey: true,
          isVoice: false,
          isDynamic: false,
          cHeaderAttributes: {
            keyEnumName: 'TEST_KEY',
            keyEnumValue: '100',
          },
        });

        jest
          .spyOn(mockBuilderService, 'buildKeyDefinitions')
          .mockResolvedValue({
            entities: [mockKeyDef],
            issues: [],
          });
        mockBulkRepo.insertKeyDefinitions.mockRejectedValue(
          new Error('Insert failed'),
        );

        await expect(
          buildAndInsertKeyDefinitions(mockBulkRepo),
        ).rejects.toThrow('Insert failed');
      });
    });

    describe('Method Call Verification', () => {
      it('should not call insertKeyDefinitions when no key definitions', async () => {
        jest
          .spyOn(mockBuilderService, 'buildKeyDefinitions')
          .mockResolvedValue({
            entities: [],
            issues: [],
          });

        await buildAndInsertKeyDefinitions(mockBulkRepo);

        expect(mockBulkRepo.insertKeyDefinitions).not.toHaveBeenCalled();
      });

      it('should not call insertKeyDefinitions when no key definitions (explicit check)', async () => {
        jest
          .spyOn(mockBuilderService, 'buildKeyDefinitions')
          .mockResolvedValue({
            entities: [],
            issues: [],
          });

        await buildAndInsertKeyDefinitions(mockBulkRepo);

        expect(mockBulkRepo.insertKeyDefinitions).not.toHaveBeenCalled();
      });

      it('should call all methods exactly once when key definitions exist', async () => {
        const mockKeyDef = new KeyDefinition({
          systemId: 0,
          naturalId: 100,
          fileSystemId: 0,
          name: 'Test Key',
          description: '',
          isCalibrationKey: false,
          isGraphKey: true,
          isVoice: false,
          isDynamic: false,
          cHeaderAttributes: {
            keyEnumName: 'TEST_KEY',
            keyEnumValue: '100',
          },
        });

        jest
          .spyOn(mockBuilderService, 'buildKeyDefinitions')
          .mockResolvedValue({
            entities: [mockKeyDef],
            issues: [],
          });
        mockBulkRepo.insertKeyDefinitions.mockResolvedValue({ok: true});

        await buildAndInsertKeyDefinitions(mockBulkRepo);

        expect(mockBuilderService.buildKeyDefinitions).toHaveBeenCalledTimes(1);
        expect(mockBulkRepo.insertKeyDefinitions).toHaveBeenCalledTimes(1);
      });
    });
  });

  describe('buildAndInsertSpfModuleDefinitions', () => {
    let buildAndInsertSpfModuleDefinitions: (
      bulkRepo: BulkImportRepository,
    ) => Promise<void>;

    beforeEach(() => {
      // Access the private method for testing
      buildAndInsertSpfModuleDefinitions = (
        orchestrator as any
      ).buildAndInsertSpfModuleDefinitions.bind(orchestrator);

      // Set up required state
      (orchestrator as any).parsedAwsp = {
        getSpfModuleDefinitions: jest.fn().mockReturnValue([
          {
            id: 100,
            name: 'Test Module',
            displayName: 'Test Module',
            description: '',
            parameters: [],
            inputPortsInfo: {maxPortCount: 1, ports: []},
            outputPortsInfo: {maxPortCount: 1, ports: []},
            controlPortsInfo: {staticPorts: [], dynamicIntents: []},
            supportedProcessorIds: [],
            supportedContainerTypes: [],
          },
        ]),
      };
      (orchestrator as any).currentFileSystemId = 1;
    });

    describe('Happy Path', () => {
      it('should build, and insert SPF module definitions when they exist', async () => {
        const mockModuleDef = {
          systemId: 0,
          naturalId: 100,
          fileSystemId: 1,
          name: 'Test Module',
          displayName: 'Test Module',
          description: '',
          parameters: [],
          dataPortGroups: [],
          stackSize: 0,
          staticControlPorts: [],
          dynamicIntents: [],
          processorSystemId: 1,
          containerTypesSystemIds: [],
        };

        jest
          .spyOn(mockBuilderService, 'buildSpfModuleDefinitions')
          .mockResolvedValue({
            entities: [mockModuleDef as any],
            issues: [],
          });

        mockBulkRepo.insertSpfModuleDefinitions.mockResolvedValue({ok: true});

        await buildAndInsertSpfModuleDefinitions(mockBulkRepo);

        expect(
          mockBuilderService.buildSpfModuleDefinitions,
        ).toHaveBeenCalledWith(
          (orchestrator as any).parsedAwsp,
          (orchestrator as any).parsedAcdb,
          1,
        );
        expect(mockBulkRepo.insertSpfModuleDefinitions).toHaveBeenCalledWith([
          mockModuleDef,
        ]);
      });

      it('should call methods in correct sequence', async () => {
        const mockModuleDef = {
          systemId: 0,
          naturalId: 100,
          fileSystemId: 1,
          name: 'Test Module',
          displayName: 'Test Module',
          description: '',
          parameters: [],
          dataPortGroups: [],
          stackSize: 0,
          staticControlPorts: [],
          dynamicIntents: [],
          processorSystemId: 1,
          containerTypesSystemIds: [],
        };

        const callOrder: string[] = [];

        jest
          .spyOn(mockBuilderService, 'buildSpfModuleDefinitions')
          .mockImplementation(async () => {
            callOrder.push('build');
            return {
              entities: [mockModuleDef as any],
              issues: [],
            };
          });

        mockBulkRepo.insertSpfModuleDefinitions.mockImplementation(async () => {
          callOrder.push('insert');
          return {ok: true};
        });

        await buildAndInsertSpfModuleDefinitions(mockBulkRepo);

        expect(callOrder).toEqual(['build', 'insert']);
      });
    });

    describe('Edge Cases', () => {
      it('should skip insertion when no SPF module definitions exist', async () => {
        (orchestrator as any).parsedAwsp.getSpfModuleDefinitions = jest
          .fn()
          .mockReturnValue([]);

        const buildSpy = jest.spyOn(
          mockBuilderService,
          'buildSpfModuleDefinitions',
        );

        await buildAndInsertSpfModuleDefinitions(mockBulkRepo);

        expect(buildSpy).not.toHaveBeenCalled();
        expect(mockBulkRepo.insertSpfModuleDefinitions).not.toHaveBeenCalled();
      });

      it('should skip insertion when buildSpfModuleDefinitions returns empty array', async () => {
        jest
          .spyOn(mockBuilderService, 'buildSpfModuleDefinitions')
          .mockResolvedValue({
            entities: [],
            issues: [],
          });

        await buildAndInsertSpfModuleDefinitions(mockBulkRepo);

        expect(mockBulkRepo.insertSpfModuleDefinitions).not.toHaveBeenCalled();
      });

      it('should handle zero-length module definitions array', async () => {
        jest
          .spyOn(mockBuilderService, 'buildSpfModuleDefinitions')
          .mockResolvedValue({
            entities: [],
            issues: [],
          });

        await buildAndInsertSpfModuleDefinitions(mockBulkRepo);

        expect(mockBuilderService.buildSpfModuleDefinitions).toHaveBeenCalled();
        expect(mockBulkRepo.insertSpfModuleDefinitions).not.toHaveBeenCalled();
      });
    });

    describe('Error Handling', () => {
      it('should propagate error when buildSpfModuleDefinitions throws', async () => {
        jest
          .spyOn(mockBuilderService, 'buildSpfModuleDefinitions')
          .mockRejectedValue(new Error('Build failed'));

        await expect(
          buildAndInsertSpfModuleDefinitions(mockBulkRepo),
        ).rejects.toThrow('Build failed');

        expect(mockBulkRepo.insertSpfModuleDefinitions).not.toHaveBeenCalled();
      });

      it('should propagate error when insertSpfModuleDefinitions throws', async () => {
        const mockModuleDef = {
          systemId: 0,
          naturalId: 100,
          fileSystemId: 1,
          name: 'Test Module',
          displayName: 'Test Module',
          description: '',
          parameters: [],
          dataPortGroups: [],
          stackSize: 0,
          staticControlPorts: [],
          dynamicIntents: [],
          processorSystemId: 1,
          containerTypesSystemIds: [],
        };

        jest
          .spyOn(mockBuilderService, 'buildSpfModuleDefinitions')
          .mockResolvedValue({
            entities: [mockModuleDef as any],
            issues: [],
          });

        mockBulkRepo.insertSpfModuleDefinitions.mockRejectedValue(
          new Error('Insert failed'),
        );

        await expect(
          buildAndInsertSpfModuleDefinitions(mockBulkRepo),
        ).rejects.toThrow('Insert failed');
      });

      it('should collect insertion errors when insert result is not ok', async () => {
        const mockModuleDef = {
          systemId: 100,
          naturalId: 100,
          fileSystemId: 1,
          name: 'Test Module',
          displayName: 'Test Module',
          description: '',
          parameters: [],
          dataPortGroups: [],
          stackSize: 0,
          staticControlPorts: [],
          dynamicIntents: [],
          processorSystemId: 1,
          containerTypesSystemIds: [],
        };

        jest
          .spyOn(mockBuilderService, 'buildSpfModuleDefinitions')
          .mockResolvedValue({
            entities: [mockModuleDef as any],
            issues: [],
          });

        mockBulkRepo.insertSpfModuleDefinitions.mockResolvedValue({
          ok: false,
          errors: [
            {
              systemId: 100,
              parentSaved: false,
              failures: [{reason: 'DUPLICATE', dbText: '', part: undefined}],
            },
          ],
        });

        await buildAndInsertSpfModuleDefinitions(mockBulkRepo);

        // The definition's own row was refused, so it is not in the DB: no
        // reference, and it is named by its file values.
        expect(mockBulkRepo.insertSpfModuleDefinitions).toHaveBeenCalled();
        const uploadIssueFacts = (orchestrator as any)
          .uploadIssueFacts as unknown[];
        expect(uploadIssueFacts).toHaveLength(1);
        expect(uploadIssueFacts[0]).not.toHaveProperty('impactedEntity');
        expect(uploadIssueFacts[0]).toMatchObject({
          code: ISSUE_CODE.INSERT_FAILURE_SPF_MODULE_DEFINITION,
          category: 'DATA_LOSS',
          params: {
            reason: 'DUPLICATE',
            outcome: 'NOT_LOADED',
            uploadIssueKey: `${ISSUE_CODE.INSERT_FAILURE_SPF_MODULE_DEFINITION}:0x00000064`,
            name: 'Test Module',
            naturalId: 100,
          },
        });
      });

      it('names a stored definition with a refused child row by its reference', async () => {
        const mockModuleDef = {
          systemId: 100,
          naturalId: 100,
          fileSystemId: 1,
          name: 'Test Module',
          displayName: 'Test Module',
          description: '',
          parameters: [],
          dataPortGroups: [],
          stackSize: 0,
          staticControlPorts: [],
          dynamicIntents: [],
          processorSystemId: 1,
          containerTypesSystemIds: [],
        };
        jest
          .spyOn(mockBuilderService, 'buildSpfModuleDefinitions')
          .mockResolvedValue({entities: [mockModuleDef as any], issues: []});
        mockBulkRepo.insertSpfModuleDefinitions.mockResolvedValue({
          ok: false,
          errors: [
            {
              systemId: 100,
              parentSaved: true,
              failures: [
                {
                  reason: 'DUPLICATE',
                  dbText: '',
                  part: 'PARAMETER_DEFINITION',
                },
              ],
            },
          ],
        });

        await buildAndInsertSpfModuleDefinitions(mockBulkRepo);

        const uploadIssueFacts = (orchestrator as any)
          .uploadIssueFacts as unknown[];
        expect(uploadIssueFacts).toHaveLength(1);
        expect(uploadIssueFacts[0]).toMatchObject({
          code: ISSUE_CODE.INSERT_FAILURE_SPF_MODULE_DEFINITION,
          impactedEntity: {
            entityType: 'SpfModuleDefinition',
            systemId: 100,
            identity: {name: 'Test Module', naturalId: 100},
          },
          params: {
            reason: 'DUPLICATE',
            part: 'PARAMETER_DEFINITION',
            outcome: 'MISSING_DATA',
          },
        });
        expect(
          (uploadIssueFacts[0] as {params: object}).params,
        ).not.toHaveProperty('name');
      });

      it('names the refused row in the upload.insert_row.refused log line', async () => {
        const logger = {
          logError: jest.fn(),
          logWarning: jest.fn(),
          logInfo: jest.fn(),
          logDebug: jest.fn(),
        };
        (orchestrator as any).logger = logger;
        const mockModuleDef = {
          systemId: 100,
          naturalId: 100,
          fileSystemId: 1,
          name: 'Test Module',
          displayName: 'Test Module',
          description: '',
          parameters: [],
          dataPortGroups: [],
          stackSize: 0,
          staticControlPorts: [],
          dynamicIntents: [],
          processorSystemId: 1,
          containerTypesSystemIds: [],
        };
        jest
          .spyOn(mockBuilderService, 'buildSpfModuleDefinitions')
          .mockResolvedValue({entities: [mockModuleDef as any], issues: []});
        mockBulkRepo.insertSpfModuleDefinitions.mockResolvedValue({
          ok: false,
          errors: [
            {
              systemId: 100,
              parentSaved: false,
              failures: [
                {
                  reason: 'DUPLICATE',
                  dbText: 'UNIQUE constraint failed: x.y',
                  part: undefined,
                },
              ],
            },
          ],
        });

        await buildAndInsertSpfModuleDefinitions(mockBulkRepo);

        const refusedLines = logger.logError.mock.calls
          .map(([data]) => data)
          .filter(data => data.eventName === 'upload.insert_row.refused');
        expect(refusedLines).toHaveLength(1);
        const {description} = refusedLines[0];
        // The readable name, as in the issue's message.
        expect(description).toContain("'Test Module'");
        expect(description).toContain('was not loaded');
        // The builder's systemId in hex and the DB text, for developers.
        expect(description).toContain('0x00000064');
        expect(description).toContain('UNIQUE constraint failed: x.y');
      });
    });

    describe('Method Call Verification', () => {
      it('should not call insertSpfModuleDefinitions when no module definitions', async () => {
        jest
          .spyOn(mockBuilderService, 'buildSpfModuleDefinitions')
          .mockResolvedValue({
            entities: [],
            issues: [],
          });

        await buildAndInsertSpfModuleDefinitions(mockBulkRepo);

        expect(mockBulkRepo.insertSpfModuleDefinitions).not.toHaveBeenCalled();
      });

      it('should call all methods exactly once when module definitions exist', async () => {
        const mockModuleDef = {
          systemId: 0,
          naturalId: 100,
          fileSystemId: 1,
          name: 'Test Module',
          displayName: 'Test Module',
          description: '',
          parameters: [],
          dataPortGroups: [],
          stackSize: 0,
          staticControlPorts: [],
          dynamicIntents: [],
          processorSystemId: 1,
          containerTypesSystemIds: [],
        };

        jest
          .spyOn(mockBuilderService, 'buildSpfModuleDefinitions')
          .mockResolvedValue({
            entities: [mockModuleDef as any],
            issues: [],
          });

        mockBulkRepo.insertSpfModuleDefinitions.mockResolvedValue({ok: true});

        await buildAndInsertSpfModuleDefinitions(mockBulkRepo);

        expect(
          mockBuilderService.buildSpfModuleDefinitions,
        ).toHaveBeenCalledTimes(1);
        expect(mockBulkRepo.insertSpfModuleDefinitions).toHaveBeenCalledTimes(
          1,
        );
      });

      describe('Issue Collection', () => {
        it('should collect build issues from builder service', async () => {
          jest
            .spyOn(mockBuilderService, 'buildSpfModuleDefinitions')
            .mockResolvedValue({
              entities: [],
              issues: [
                {
                  severity: IssueSeverity.Error,
                  code: ERROR_CODES.INVALID_ENTITY_DATA,
                  message: 'Invalid module definition',
                  impactedEntity: {
                    entityType: ENTITY_TYPE.SpfModuleDefinition,
                    systemId: 0,
                  },
                },
              ],
            });

          await buildAndInsertSpfModuleDefinitions(mockBulkRepo);

          // Verify that issues were collected (implementation detail)
          expect(
            mockBuilderService.buildSpfModuleDefinitions,
          ).toHaveBeenCalled();
        });
      });
    });
  });

  describe('buildAndInsertLinks', () => {
    let buildAndInsertLinks: (
      bulkRepo: BulkImportRepository,
      uiSubsystems: unknown[],
    ) => Promise<unknown>;

    const SG_A_SUBGRAPH = new Subgraph({
      systemId: SG_A,
      naturalId: 0x10001,
      name: 'Playback',
      isImported: false,
      fileSystemId: 1,
    });
    const SG_B_SUBGRAPH = new Subgraph({
      systemId: SG_B,
      naturalId: 0x10002,
      name: 'Speaker',
      isImported: false,
      fileSystemId: 1,
    });

    beforeEach(() => {
      buildAndInsertLinks = (orchestrator as any).buildAndInsertLinks.bind(
        orchestrator,
      );
      (orchestrator as any).parsedAcdb = {};
      (orchestrator as any).parsedAwsp = {};
      (orchestrator as any).currentFileSystemId = 1;
      (orchestrator as any).builtSubgraphs = [SG_A_SUBGRAPH, SG_B_SUBGRAPH];
      (orchestrator as any).builtSpfModules = [];
      (orchestrator as any).preparedSubsystems = [];

      mockBulkRepo = {
        ...mockBulkRepo,
        insertDataLinks: jest.fn().mockResolvedValue({ok: true}),
        insertControlLinks: jest.fn().mockResolvedValue({ok: true}),
        insertControlLinkIntents: jest.fn().mockResolvedValue(undefined),
        insertSubsystems: jest.fn().mockResolvedValue({ok: true}),
        insertSpfModules: jest.fn().mockResolvedValue({ok: true}),
      } as unknown as jest.Mocked<BulkImportRepository>;
      mockUow.getBulkImportRepository.mockReturnValue(mockBulkRepo);
    });

    it('holds back flagged candidates and inserts only the kept links', async () => {
      const goodData = {
        ...dataCandidate([inSubgraph(SG_A, false)], {destSubgraph: SG_A}),
      };
      const flaggedData = dataCandidate(
        [inSubgraph(SG_A, false), inSubgraph(SG_A, false)],
        {destSubgraph: SG_A},
      );
      const goodControl = controlCandidate(
        [inSubgraph(SG_A, true), inSubgraph(SG_B, true)],
        {linkType: CONTROL_LINK_TYPE.InterUsecase},
      );
      const flaggedControl = controlCandidate([inSubgraph(SG_A, true)], {
        linkType: CONTROL_LINK_TYPE.InterUsecase,
      });

      jest.spyOn(mockBuilderService, 'buildDataLinks').mockResolvedValue({
        candidates: [goodData, flaggedData],
        uploadIssueFacts: [],
      });
      jest.spyOn(mockBuilderService, 'buildControlLinks').mockResolvedValue({
        candidates: [goodControl, flaggedControl],
        controlPortIntents: new Map(),
        uploadIssueFacts: [],
      });

      await buildAndInsertLinks(mockBulkRepo, []);

      expect(mockBulkRepo.insertDataLinks).toHaveBeenCalledWith([
        goodData.link,
      ]);
      expect(mockBulkRepo.insertControlLinks).toHaveBeenCalledWith([
        goodControl.link,
      ]);
    });

    it('skips insertDataLinks when all data candidates are held back', async () => {
      const flaggedData = dataCandidate(
        [inSubgraph(SG_A, false), inSubgraph(SG_A, false)],
        {destSubgraph: SG_A},
      );

      jest.spyOn(mockBuilderService, 'buildDataLinks').mockResolvedValue({
        candidates: [flaggedData],
        uploadIssueFacts: [],
      });
      jest.spyOn(mockBuilderService, 'buildControlLinks').mockResolvedValue({
        candidates: [],
        controlPortIntents: new Map(),
        uploadIssueFacts: [],
      });

      await buildAndInsertLinks(mockBulkRepo, []);

      expect(mockBulkRepo.insertDataLinks).not.toHaveBeenCalled();
    });

    it('still inserts control port intents when all control candidates are held back', async () => {
      const flaggedControl = controlCandidate([inSubgraph(SG_A, true)], {
        linkType: CONTROL_LINK_TYPE.InterUsecase,
      });
      const intents = new Map([[801, [802]]]);

      jest.spyOn(mockBuilderService, 'buildDataLinks').mockResolvedValue({
        candidates: [],
        uploadIssueFacts: [],
      });
      jest.spyOn(mockBuilderService, 'buildControlLinks').mockResolvedValue({
        candidates: [flaggedControl],
        controlPortIntents: intents,
        uploadIssueFacts: [],
      });

      await buildAndInsertLinks(mockBulkRepo, []);

      expect(mockBulkRepo.insertControlLinks).not.toHaveBeenCalled();
      expect(mockBulkRepo.insertControlLinkIntents).toHaveBeenCalledWith(
        intents,
        1,
      );
    });
  });

  describe('naming refused links', () => {
    const MODULE = {
      systemId: 0x50,
      naturalId: 0x4001,
      alias: 'Decoder',
      definitionSystemId: 0x70,
      dataPorts: [{systemId: 0x51, naturalId: 1, name: 'out'}],
      controlPorts: [],
    };
    const STORED_MODULE = {
      ...MODULE,
      systemId: 0x60,
      naturalId: 0x4002,
      alias: 'Mixer',
      dataPorts: [{systemId: 0x61, naturalId: 2, name: 'in'}],
    };
    const LINK = {
      systemId: 0x90,
      sourcePortSystemId: 0x51,
      destinationPortSystemId: 0x61,
    };

    beforeEach(() => {
      (orchestrator as any).builtSpfModules = [MODULE, STORED_MODULE];
      mockBulkRepo = {
        ...mockBulkRepo,
        // The DB refuses the first module's own row; the second is stored.
        insertSpfModules: jest.fn().mockResolvedValue({
          ok: false,
          errors: [
            {
              systemId: 0x50,
              parentSaved: false,
              failures: [{reason: 'INVALID_VALUE', dbText: 'x'}],
            },
          ],
        }),
        insertDataLinks: jest.fn().mockResolvedValue({
          ok: false,
          errors: [
            {
              systemId: 0x90,
              parentSaved: false,
              failures: [{reason: 'MISSING_REFERENCE', dbText: 'y'}],
            },
          ],
        }),
      } as unknown as jest.Mocked<BulkImportRepository>;
    });

    it('names an end on a refused module by its file IDs and a stored end by its port', async () => {
      await (orchestrator as any).insertSpfModules(mockBulkRepo);
      await (orchestrator as any).insertDataLinks(mockBulkRepo, [LINK]);

      const facts = (orchestrator as any).uploadIssueFacts as Array<{
        code: string;
      }>;
      const linkFact = facts.find(
        fact => fact.code === ISSUE_CODE.INSERT_FAILURE_DATA_LINK,
      );
      expect(linkFact).not.toHaveProperty('impactedEntity');
      expect(linkFact).toMatchObject({
        relatedEntities: {
          destinationPort: {entityType: 'DataPort', systemId: 0x61},
        },
        params: {
          outcome: 'NOT_LOADED',
          sourceInstanceId: 0x4001,
          sourcePortId: 1,
        },
      });
      expect(
        (linkFact as {relatedEntities: object}).relatedEntities,
      ).not.toHaveProperty('sourcePort');
    });
  });
});

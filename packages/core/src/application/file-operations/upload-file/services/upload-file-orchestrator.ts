/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {UnitOfWork} from '../../../ports/persistence/unit-of-work.js';
import type {BulkImportRepository} from '../../../ports/persistence/repositories/bulk-import/bulk-import.repository.js';
import type {Subgraph} from '../../../../domain/entities/usecase-data/subgraph/subgraph.js';
import type {SpfModule} from '../../../../domain/entities/usecase-data/module/spf-module.js';
import type {UseCase} from '../../../../domain/entities/usecase-data/usecase/usecase.js';
import type {BulkInsertResult} from '../../../ports/persistence/repositories/bulk-import/bulk-insert-result-types.js';
import {EntityBuilderService} from './entity-builder-service.js';
import {ForeignKeyMapper} from './foreign-key-mapper.js';
import {AcdbFileOrchestrator} from './acdb-file-orchestrator.js';
import {AwspFileOrchestrator} from './awsp-file-orchestrator.js';
import {ParsedAcdb} from '../models/parsed-acdb.js';
import {excludeKeylessUsecases} from './keyless-usecase-filter.js';
import {excludeUndefinedTags} from './undefined-tag-filter.js';
import {reportHwAccelSubgraphInfoLoss} from './hw-accel-subgraph-info-check.js';
import {reportNonVoiceVcpmConfigTags} from './non-voice-vcpm-config-check.js';
import {reportUnusedSubgraphContainers} from './unused-subgraph-container-check.js';
import {ParsedAwsp} from '../models/parsed-awsp.js';
import type {WorkerPoolPort} from '../../../ports/worker/worker-pool.port.js';
import type {Logger} from '../../../../shared/types/logger.interface.js';
import type {PathRef} from '../../shared/utils/file-ref.js';
import type {FileSystemPort} from '../../../ports/file-system/file-system.port.js';
import type {ProfilerPort} from '../../../ports/profiling/profiler.port.js';
import type {IdGenerationPort} from '../../../ports/id-generation/id-generation.port.js';
import type {NaturalIdGenerationPort} from '../../../ports/id-generation/natural-id-generation.port.js';
import {
  PROFILER_OPERATIONS,
  MEMORY_SNAPSHOTS,
  type PerformanceMetrics,
  type MemorySnapshot,
} from '../../../../shared/profiling/profiler-types.js';
import {IssueCollector} from '../types/issue-collection.js';
import {ENTITY_TYPE} from '../../../../shared/entity-type.js';
import type {ValidationIssue} from '../../../../domain/validation/issue.js';
import {newInsertFailureIssue} from '../../../../domain/validation/insert-failures/insert-failure.factory.js';
import type {
  InsertedEntityType,
  InsertFailureType,
} from '../../../../domain/validation/insert-failures/insert-failure-codes.js';
import {HeaderChunk} from '../../shared/acdb-chunks/header-chunk.js';
import {PARSED_CHUNK_TYPES} from '../../shared/constants/chunk-types.js';
import type {PersistentParamIdsChunk} from './acdb-chunk-parsers/persistent-param-ids-chunk-parser.js';
import type {DataLink} from '../../../../domain/entities/usecase-data/links/data-link.js';
import type {ControlLink} from '../../../../domain/entities/usecase-data/links/control-link.js';
import type {Subsystem} from '../../../../domain/entities/usecase-data/subsystem/subsystem.js';
import type {UiSubsystem} from '../../shared/awsp-serializers/v1/ui-metadata/index.js';
import {UiSwitchesResolver} from './ui-switches-resolver.js';
import {type LegacyIssue} from '../../../../shared/issues/index.js';
import type {KeyDefinition} from '../../../../domain/entities/definitions/key-value/key-definition.js';
import type {SpfModuleDefinition} from '../../../../domain/entities/definitions/spf-module/spf-module-definition.js';
import {buildCkvPolicyUploadIssues} from './ckv-policy-upload-issues.js';
import {buildUsecaseUploadIssues} from './usecase-upload-issues.js';

/**
 * Large block size for ID reservation to cover all entities in a file upload.
 * This reduces database round-trips during entity creation.
 */
const ID_BLOCK_SIZE = 1_000_000;

/**
 * ACDB header metadata extracted from the parsed file
 */
export interface AcdbHeaderData {
  headerVersion: number;
  acdbVersionMajor: number;
  acdbVersionMinor: number;
  acdbVersionRevision: number;
  acdbVersionCplInfo: number;
  codecInfos: string;
  modifiedDate: number;
  oemInfo: string;
  /** ACDB file header fileType (the uint32 after the 'ACDB' magic). */
  fileType: number;
  /** AWSP envelope header, carried so save writes back what the source had. */
  awspVersionMajor: number;
  awspVersionMinor: number;
  awspAcdbFilePath: string;
  awspEacFilePath: string;
  /**
   * AWSP definitions.json top-level keys that are not definition blocks
   * (version, platform, ...) as a JSON object, carried verbatim.
   */
  awspDefinitionsMetadata: string;
  /** PPTC persistent parameter ids as a JSON number array, in file order. */
  persistentParamIds: string;
}

/**
 * Result returned by UploadFileOrchestrator.orchestrate().
 * Contains DATA_LOSS issues collected during bulk-insert.
 * Domain validation issues (from ValidationEngine) are NOT included here —
 * they are generated separately by the upload handler using fromEntities().
 */
export interface UploadOrchestratorResult {
  success: boolean;
  issues: readonly LegacyIssue[];
  /**
   * DATA_LOSS issues collected during bulk-insert.
   * Each entry represents an entity that failed to insert into the DB.
   * Empty array when all inserts succeeded.
   */
  dataLossIssues: ValidationIssue[];
  /** ACDB and AWSP header metadata extracted from the parsed files. */
  headerData: AcdbHeaderData;
  /** Switches JSON with systemId-keyed references, ready to store on the file record. */
  uiSwitchesJson?: string;
  /** Raw srsMetadata JSON for pass-through storage on the file record. */
  uiSrsMetadataJson?: string;
}

export class UploadFileOrchestrator {
  private issueCollector: IssueCollector = new IssueCollector();
  private builderService: EntityBuilderService;
  private acdbParser: AcdbFileOrchestrator;
  private awspParser: AwspFileOrchestrator;
  private foreignKeyMapper: ForeignKeyMapper;

  // Storage for parsed data to enable build-insert-build pattern
  private parsedAcdb: ParsedAcdb | null = null;
  private parsedAwsp: ParsedAwsp | null = null;
  private currentFileSystemId: number = 0;

  // UI-metadata extras resolved after entity insertions
  private uiSwitchesJson: string | undefined = undefined;
  private uiSrsMetadataJson: string | undefined = undefined;

  // Entity arrays accumulated during build phases, used for reviewed-at collection
  private builtSubgraphs: Subgraph[] = [];
  private builtSpfModules: SpfModule[] = [];
  /** Kept to name entities in ARC-MOD-006 upload warnings. */
  private builtKeyDefinitions: KeyDefinition[] = [];
  private builtSpfModuleDefinitions: SpfModuleDefinition[] = [];
  private preparedSubsystems: Subsystem[] = [];
  private builtUsecases: UseCase[] = [];

  /**
   * DATA_LOSS issues collected during bulk-insert.
   * Entity builders push to this array when an insertion fails.
   * Exposed via orchestrate() result after all phases complete.
   */
  private readonly dataLossIssues: ValidationIssue[] = [];

  /* -------------------------------------*/

  constructor(
    private fileSystem: FileSystemPort,
    private uow: UnitOfWork,
    private idGenerator: IdGenerationPort,
    private naturalIdGenerator: NaturalIdGenerationPort,
    private readonly workerPool?: WorkerPoolPort,
    private logger?: Logger,
    private profiler?: ProfilerPort,
  ) {
    // Initialize services
    this.foreignKeyMapper = new ForeignKeyMapper();
    this.builderService = new EntityBuilderService(
      this.idGenerator,
      this.naturalIdGenerator,
      this.foreignKeyMapper,
      this.workerPool,
      logger,
    );

    this.acdbParser = new AcdbFileOrchestrator(
      this.fileSystem,
      //workerPool,
      logger,
    );
    this.awspParser = new AwspFileOrchestrator(
      this.fileSystem,
      this.workerPool,
      logger,
    );
  }

  /**
   * Log performance metrics from profiler operations
   */
  private logPerformanceMetrics(metrics: PerformanceMetrics | undefined): void {
    if (!metrics) return;

    const memoryDelta =
      metrics.endMemory.heapUsed - metrics.startMemory.heapUsed;
    const memoryDeltaMB = (memoryDelta / 1024 / 1024).toFixed(2);

    this.logger?.logInfo({
      eventName: 'performance-monitoring',
      description: `Performance: ${metrics.operation} completed in ${metrics.duration.toFixed(2)}ms (memory delta: ${memoryDeltaMB}MB)`,
      component: 'UploadFileOrchestrator',
      tag: 'profiling-metrics',
    });
  }

  /**
   * Log entity building performance metrics with throughput calculation
   */
  private logEntityBuildMetrics(
    metrics: PerformanceMetrics | undefined,
    entityCount: number,
  ): void {
    if (!metrics) return;

    const memoryDelta =
      metrics.endMemory.heapUsed - metrics.startMemory.heapUsed;
    const memoryDeltaMB = (memoryDelta / 1024 / 1024).toFixed(2);
    const throughput =
      entityCount > 0
        ? (entityCount / (metrics.duration / 1000)).toFixed(1)
        : '0';

    this.logger?.logInfo({
      eventName: 'entity-build-performance',
      description: `Performance: ${metrics.operation} completed in ${metrics.duration.toFixed(2)}ms (entities: ${entityCount}, throughput: ${throughput}/sec, memory delta: ${memoryDeltaMB}MB)`,
      component: 'UploadFileOrchestrator',
      tag: 'profiling-metrics',
    });
  }

  /**
   * Log entity insertion performance metrics with success rates
   */
  private logEntityInsertMetrics(
    metrics: PerformanceMetrics | undefined,
    entityCount: number,
  ): void {
    if (!metrics) return;

    const memoryDelta =
      metrics.endMemory.heapUsed - metrics.startMemory.heapUsed;
    const memoryDeltaMB = (memoryDelta / 1024 / 1024).toFixed(2);
    const throughput =
      entityCount > 0
        ? (entityCount / (metrics.duration / 1000)).toFixed(1)
        : '0';

    this.logger?.logInfo({
      eventName: 'entity-insert-performance',
      description: `Performance: ${metrics.operation} completed in ${metrics.duration.toFixed(2)}ms (entities: ${entityCount}, throughput: ${throughput}/sec, memory delta: ${memoryDeltaMB}MB)`,
      component: 'UploadFileOrchestrator',
      tag: 'profiling-metrics',
    });
  }

  /**
   * Log memory snapshots from profiler
   */
  private logMemorySnapshot(snapshot: MemorySnapshot | undefined): void {
    if (!snapshot) return;

    const heapUsedMB = (snapshot.memory.heapUsed / 1024 / 1024).toFixed(2);
    const heapTotalMB = (snapshot.memory.heapTotal / 1024 / 1024).toFixed(2);

    this.logger?.logInfo({
      eventName: 'memory-monitoring',
      description: `Memory snapshot at ${snapshot.point}: ${heapUsedMB}MB used / ${heapTotalMB}MB total heap`,
      component: 'UploadFileOrchestrator',
      tag: 'profiling-snapshots',
    });
  }

  async orchestrate(
    acdbPath: PathRef,
    awspPath: PathRef,
    fileId: number,
  ): Promise<UploadOrchestratorResult> {
    this.issueCollector.clear();
    this.foreignKeyMapper.clear();
    this.currentFileSystemId = fileId;
    this.profiler?.start(PROFILER_OPERATIONS.FILE_ORCHESTRATION);
    this.logMemorySnapshot(
      this.profiler?.snapshot(MEMORY_SNAPSHOTS.BEFORE_PARSING),
    );

    try {
      // Parse files into chunks and store for build-insert-build pattern
      this.profiler?.start(PROFILER_OPERATIONS.ACDB_PARSING);
      this.parsedAcdb = await this.acdbParser.parseACDB(acdbPath);
      // Data the parsers found but the DB can't hold; then a use case without
      // keys can't be stored either: drop it and the subgraphs only it uses,
      // and report each as data loss.
      const keylessIssues = excludeKeylessUsecases(this.parsedAcdb);
      this.dataLossIssues.push(
        ...this.parsedAcdb.dataLossIssues,
        ...keylessIssues,
      );
      // A container an SG lists but none of its modules use: the DB links
      // containers to SGs only through modules, so that reference is lost.
      // TODO: reported as a WARNING (not blocking data loss) for now; move
      // back to dataLossIssues once this is made FATAL again.
      this.issueCollector.addIssues(
        reportUnusedSubgraphContainers(this.parsedAcdb),
      );
      this.logPerformanceMetrics(
        this.profiler?.end(PROFILER_OPERATIONS.ACDB_PARSING),
      );

      this.profiler?.start(PROFILER_OPERATIONS.AWSP_PARSING);
      this.parsedAwsp = await this.awspParser.parseAWSP(awspPath);
      // Tag data for a tag the AWSP doesn't define can't be stored; drop it
      // and report it as data loss.
      this.dataLossIssues.push(
        ...excludeUndefinedTags(
          this.parsedAcdb,
          this.parsedAwsp.getTagDefinitions() ?? [],
        ),
      );
      // HASI is not stored: save derives it from the module definitions.
      // Report what of the file's HASI the derivation does not reproduce.
      // TODO: reported as a WARNING (not blocking data loss) for now; move
      // back to dataLossIssues once this is made FATAL again.
      this.issueCollector.addIssues(
        reportHwAccelSubgraphInfoLoss(
          this.parsedAcdb,
          this.parsedAwsp.getSpfModuleDefinitions() ?? [],
        ),
      );
      // VCPM config entries with a non-voice tag are not stored (WARNING for
      // now, same TODO as above).
      this.issueCollector.addIssues(
        reportNonVoiceVcpmConfigTags(
          this.parsedAcdb,
          this.parsedAwsp.getTagDefinitions() ?? [],
        ),
      );
      this.logPerformanceMetrics(
        this.profiler?.end(PROFILER_OPERATIONS.AWSP_PARSING),
      );

      // Store file ID for use in build phases
      this.currentFileSystemId = fileId;

      this.logMemorySnapshot(
        this.profiler?.snapshot(MEMORY_SNAPSHOTS.AFTER_PARSING),
      );

      // Implement build-insert-build pattern
      this.logMemorySnapshot(
        this.profiler?.snapshot(MEMORY_SNAPSHOTS.BEFORE_PERSISTENCE),
      );

      await this.persistEntitiesInHierarchicalOrder();

      this.logMemorySnapshot(
        this.profiler?.snapshot(MEMORY_SNAPSHOTS.AFTER_PERSISTENCE),
      );
    } catch (error) {
      // Log the error using the proper LogData structure
      this.logger?.logError({
        eventName: 'file-orchestration',
        description: 'File orchestration failed during processing',
        component: 'UploadFileOrchestrator',
        tag: 'file-processing',
        error: error instanceof Error ? error : new Error(String(error)),
      });

      // Re-throw the error to maintain existing error handling behavior
      throw error;
    } finally {
      this.logMemorySnapshot(
        this.profiler?.snapshot(MEMORY_SNAPSHOTS.AFTER_CLEANUP),
      );
      this.logPerformanceMetrics(
        this.profiler?.end(PROFILER_OPERATIONS.FILE_ORCHESTRATION),
      );
    }

    return {
      success: !(
        this.dataLossIssues.length > 0 || this.issueCollector.hasIssues()
      ),
      issues: this.issueCollector.getIssues(),
      dataLossIssues: [...this.dataLossIssues],
      headerData: this.extractHeaderData(),
      uiSwitchesJson: this.uiSwitchesJson,
      uiSrsMetadataJson: this.uiSrsMetadataJson,
    };
  }

  /**
   * Phase 7b: Resolve UI-metadata extras after all entity insertions.
   * Switches references are translated from instanceNaturalId to systemId.
   * srsMetadata is stored as raw JSON pass-through.
   */
  private resolveUiMetadataExtras(): void {
    const uiMetadata = this.parsedAwsp?.getUiMetadata();
    if (!uiMetadata) return;

    if (uiMetadata.switches && uiMetadata.switches.length > 0) {
      const resolver = new UiSwitchesResolver(this.logger);
      this.uiSwitchesJson = resolver.resolve(
        uiMetadata.switches,
        this.foreignKeyMapper,
      );
    }

    if (uiMetadata.srsMetadata) {
      this.uiSrsMetadataJson = JSON.stringify(uiMetadata.srsMetadata.toJSON());
    }
  }

  /**
   * Extract ACDB header metadata from parsed file
   */
  private extractHeaderData(): AcdbHeaderData {
    if (!this.parsedAcdb || !this.parsedAwsp) {
      throw new Error(
        'Upload: header data requested before both files were parsed.',
      );
    }

    const headerChunk = this.parsedAcdb.getChunk<HeaderChunk>(
      PARSED_CHUNK_TYPES.HEADER,
    );
    if (!headerChunk) {
      throw new Error('Upload: the ACDB file has no header chunk.');
    }
    const persistentParamIds =
      this.parsedAcdb.getChunk<PersistentParamIdsChunk>(
        PARSED_CHUNK_TYPES.PERSISTENT_PARAM_IDS,
      );
    if (!persistentParamIds) {
      throw new Error(
        'Upload: the ACDB file has no PPTC/GPRO (persistent parameter id) chunks.',
      );
    }
    const awspHeader = this.parsedAwsp.getHeader();

    // Serialize codec infos to JSON string
    const codecInfosJson = JSON.stringify(headerChunk.codecInfos);

    return {
      headerVersion: headerChunk.headerVersion,
      acdbVersionMajor: headerChunk.version.major,
      acdbVersionMinor: headerChunk.version.minor,
      acdbVersionRevision: headerChunk.version.revision,
      acdbVersionCplInfo: headerChunk.version.cplInfo,
      codecInfos: codecInfosJson,
      modifiedDate: headerChunk.modifiedDate,
      oemInfo: headerChunk.oemInfo,
      fileType: this.parsedAcdb.fileType,
      awspVersionMajor: awspHeader.version.major,
      awspVersionMinor: awspHeader.version.minor,
      awspAcdbFilePath: awspHeader.acdbFilePath,
      awspEacFilePath: awspHeader.eacFilePath,
      awspDefinitionsMetadata: JSON.stringify(
        this.parsedAwsp.getDefinitionsMetadata(),
      ),
      persistentParamIds: JSON.stringify(persistentParamIds.paramIds),
    };
  }

  /**
   * Implement build-insert-build pattern for hierarchical entity processing
   */
  private async persistEntitiesInHierarchicalOrder(): Promise<void> {
    if (!this.parsedAcdb || !this.parsedAwsp) {
      throw new Error('Parsed data not available for building entities');
    }

    this.profiler?.start(PROFILER_OPERATIONS.DATABASE_TRANSACTION);

    try {
      // Reserve a large block of IDs upfront to cover all entities
      await this.idGenerator.reserveBlock(
        this.currentFileSystemId,
        ID_BLOCK_SIZE,
      );

      this.logger?.logInfo({
        eventName: 'id_block_reserved',
        description: `Reserved ${ID_BLOCK_SIZE} IDs for file ${this.currentFileSystemId}`,
        component: 'UploadFileOrchestrator',
        tag: 'id-generation',
      });

      const bulkRepo = this.uow.getBulkImportRepository();

      // Phase 1a: Build and Insert Key Definitions (no dependencies)
      await this.buildAndInsertKeyDefinitions(bulkRepo);

      // Phase 1a2: Insert Tag Definitions (no dependencies)
      await this.insertTagDefinitions(bulkRepo);

      // Phase 1b: Build and Insert Processor Definitions (no dependencies)
      await this.buildAndInsertProcessorDefinitions(bulkRepo);

      // Phase 1c: Build and Insert Container Type Definitions (no dependencies)
      await this.buildAndInsertContainerTypeDefinitions(bulkRepo);

      // Phase 1d: Build and Insert SPF Module Definitions (depends on 1b, 1c)
      await this.buildAndInsertSpfModuleDefinitions(bulkRepo);

      // Phase 1d1: Build and Insert Module Manager Data (depends on 1b, 1d)
      await this.buildAndInsertModuleManagerData(bulkRepo);

      // Phase 1d2: Build and Insert Driver Module Definitions (no dependencies)
      await this.buildAndInsertDriverModuleDefinitions(bulkRepo);

      // Phase 1d3: Build and Insert VCPM Module Definitions (no dependencies)
      await this.buildAndInsertVcpmModuleDefinitions(bulkRepo);

      // Phase 1e: Build and Insert Subgraph Property Definitions (no dependencies)
      await this.buildAndInsertSubgraphPropertyDefinitions(bulkRepo);

      // Phase 1f: Build and Insert Container Property Definitions (no dependencies)
      await this.buildAndInsertContainerPropertyDefinitions(bulkRepo);

      // Phase 1g: Build and Insert Driver Property Definitions (no dependencies)
      await this.buildAndInsertDriverPropertyDefinitions(bulkRepo);

      // Phase 2: Build and Insert Subgraphs (no dependencies)
      await this.buildAndInsertSubgraphs(bulkRepo);

      // Phase 3: Build and Insert Containers (no dependencies)
      await this.buildAndInsertContainers(bulkRepo);

      const uiSubsystems = this.parsedAwsp?.getUiMetadata()?.subsystems ?? [];
      await this.buildSubsystems(uiSubsystems);

      // Phase 4: Build SPF Modules with Calibration Data and resolve their
      // subsystem parents before the existing insertion logic runs.
      await this.buildAndInsertSpfModules(bulkRepo, this.preparedSubsystems);

      // Phase 4b: Build and Insert Driver Modules with DKV Calibration Data
      await this.buildAndInsertDriverModules(bulkRepo);

      // Phase 5: Build links, compute subsystem boundary ports, insert all three
      const dataLinks = await this.buildDataLinks();
      const {controlLinks, controlPortIntents} = await this.buildControlLinks();
      const {
        subsystems,
        dataLinks: finalDataLinks,
        controlLinks: finalControlLinks,
        issues: subsystemIssues,
      } = uiSubsystems.length > 0
        ? await this.builderService.completeSubsystems(
            uiSubsystems,
            this.preparedSubsystems,
            dataLinks,
            controlLinks,
            this.currentFileSystemId,
          )
        : {subsystems: [], dataLinks, controlLinks, issues: []};

      this.issueCollector.addIssues(subsystemIssues);

      await this.insertSubsystems(bulkRepo, subsystems);
      await this.insertSpfModules(bulkRepo);
      await this.insertDataLinks(bulkRepo, finalDataLinks);
      await this.insertControlLinks(
        bulkRepo,
        finalControlLinks,
        controlPortIntents,
      );

      // Phase 7: Build and Insert Usecases (depend on all value definitions;
      // a type missing from ui-metadata is derived from the data links)
      await this.buildAndInsertUsecases(bulkRepo, finalDataLinks);

      // Phase 7c: Build and insert entity reviewed-at side-table rows
      await this.buildAndInsertReviewedAtRows(bulkRepo);

      // Phase 7b: Resolve and store UI-metadata extras (switches, srsMetadata)
      // Runs after all module/link insertions so ForeignKeyMapper is fully populated.
      this.resolveUiMetadataExtras();

      // Phase 8: Insert Configuration (no dependencies — just needs fileId)
      await this.insertConfiguration(bulkRepo);
    } catch (error) {
      // Log persistence errors
      this.logger?.logError({
        eventName: 'entity-persistence',
        description: 'Entity persistence failed during database transaction',
        component: 'UploadFileOrchestrator',
        tag: 'database-transaction',
        error: error instanceof Error ? error : new Error(String(error)),
      });

      // Re-throw the error to maintain existing error handling behavior
      throw error;
    } finally {
      // Persist the actual last used ID to reclaim unused IDs from the reserved block
      try {
        await this.idGenerator.persistLastUsedId(this.currentFileSystemId);

        this.logger?.logInfo({
          eventName: 'id_last_used_persisted',
          description: `Persisted last used ID for file ${this.currentFileSystemId}`,
          component: 'UploadFileOrchestrator',
          tag: 'id-generation',
        });
      } catch (persistError) {
        this.logger?.logError({
          eventName: 'id_persist_failed',
          description: 'Failed to persist last used ID',
          component: 'UploadFileOrchestrator',
          tag: 'id-generation',
          error:
            persistError instanceof Error
              ? persistError
              : new Error(String(persistError)),
        });
      }

      this.logPerformanceMetrics(
        this.profiler?.end(PROFILER_OPERATIONS.DATABASE_TRANSACTION),
      );
    }
  }

  /**
   * Phase 1a: Build and Insert Key Definitions
   */
  private async buildAndInsertKeyDefinitions(
    bulkRepo: BulkImportRepository,
  ): Promise<void> {
    // Build key definitions with system IDs assigned
    const result = await this.builderService.buildKeyDefinitions(
      this.parsedAwsp!,
      this.currentFileSystemId,
    );
    this.builtKeyDefinitions = result.entities;

    // Collect build issues
    this.issueCollector.addIssues(result.issues);

    if (result.entities.length > 0) {
      // Insert key definitions
      const insertResult = await bulkRepo.insertKeyDefinitions(result.entities);

      // Collect insertion errors from the insert result
      this.collectInsertionErrors(insertResult, ENTITY_TYPE.KeyDefinition);

      // Log based on actual insertion result
      if (insertResult.ok) {
        this.logger?.logInfo({
          eventName: 'key_definitions_persisted',
          description: `Successfully inserted ${result.entities.length} key definitions (build: ${result.issues.length} issues)`,
          component: 'UploadFileOrchestrator',
          tag: 'database-persistence',
        });
      } else {
        this.logger?.logError({
          eventName: 'key_definitions_insertion_failed',
          description: `Failed to insert some key definitions: ${insertResult.errors.length} insertion failures out of ${result.entities.length} entities (build: ${result.issues.length} issues)`,
          component: 'UploadFileOrchestrator',
          tag: 'database-persistence',
          error: new Error(
            '\t' +
              insertResult.errors
                .map(e => `${e.message}\n\t\tDetails: ${e.details}`)
                .join('\n\t'),
          ),
        });
      }
    }
  }

  private collectInsertionErrors(
    insertResult: BulkInsertResult,
    entityType: InsertedEntityType,
  ): void {
    if (insertResult.ok) return;

    const failureType = this.resolveInsertFailureType(entityType);
    for (const err of insertResult.errors) {
      this.dataLossIssues.push(
        newInsertFailureIssue(failureType, err.systemId, err.details),
      );
    }

    this.logger?.logError({
      eventName: 'insertion_errors_collected',
      description: `Insertion errors for ${entityType}: ${insertResult.errors.length} failures`,
      component: 'UploadFileOrchestrator',
      tag: 'database-persistence',
      error: new Error(
        `${insertResult.errors.length} ${entityType} insertion failures recorded. See the bulk insert failure logs for details.`,
      ),
    });
  }

  private resolveInsertFailureType(
    entityType: InsertedEntityType,
  ): InsertFailureType {
    switch (entityType) {
      case ENTITY_TYPE.SpfModule:
        return 'SpfModuleInsertFailed';
      case ENTITY_TYPE.DataLink:
        return 'DataLinkInsertFailed';
      case ENTITY_TYPE.KeyDefinition:
        return 'KeyDefinitionInsertFailed';
      case ENTITY_TYPE.TagDefinition:
        return 'TagDefinitionInsertFailed';
      case ENTITY_TYPE.ProcessorDefinition:
        return 'ProcessorDefinitionInsertFailed';
      case ENTITY_TYPE.ContainerType:
        return 'ContainerTypeInsertFailed';
      case ENTITY_TYPE.SpfModuleDefinition:
        return 'SpfModuleDefinitionInsertFailed';
      case ENTITY_TYPE.DriverModuleDefinition:
        return 'DriverModuleDefinitionInsertFailed';
      case ENTITY_TYPE.VcpmModuleDefinition:
        return 'VcpmModuleDefinitionInsertFailed';
      case ENTITY_TYPE.SubgraphPropertyDefinition:
        return 'SubgraphPropertyDefinitionInsertFailed';
      case ENTITY_TYPE.ContainerPropertyDefinition:
        return 'ContainerPropertyDefinitionInsertFailed';
      case ENTITY_TYPE.DriverPropertyDefinition:
        return 'DriverPropertyDefinitionInsertFailed';
      case ENTITY_TYPE.ModuleManagerData:
        return 'ModuleManagerDataInsertFailed';
      case ENTITY_TYPE.Subgraph:
        return 'SubgraphInsertFailed';
      case ENTITY_TYPE.Container:
        return 'ContainerInsertFailed';
      case ENTITY_TYPE.Subsystem:
        return 'SubsystemInsertFailed';
      case ENTITY_TYPE.DriverModule:
        return 'DriverModuleInsertFailed';
      case ENTITY_TYPE.ControlLink:
        return 'ControlLinkInsertFailed';
      case ENTITY_TYPE.UseCase:
        return 'UseCaseInsertFailed';
    }
  }

  /**
   * Phase 1a2: Build and Insert Tag Definitions
   */
  private async insertTagDefinitions(
    bulkRepo: BulkImportRepository,
  ): Promise<void> {
    // Build tag definitions with system IDs assigned
    const result = await this.builderService.buildTagDefinitions(
      this.parsedAwsp!,
      this.currentFileSystemId,
    );

    // Collect build issues
    this.issueCollector.addIssues(result.issues);

    // Create stub definitions for tag IDs referenced in ACDB TMLU but absent from AWSP
    //const stubs = await this.buildStubTagDefinitionsFromAcdb(
    //  this.currentFileSystemId,
    //);

    const allEntities = [...result.entities];

    if (allEntities.length > 0) {
      // Insert tag definitions
      const insertResult = await bulkRepo.insertTagDefinitions(allEntities);

      // Collect insertion errors from the insert result
      this.collectInsertionErrors(insertResult, ENTITY_TYPE.TagDefinition);

      // Log based on actual insertion result
      if (insertResult.ok) {
        this.logger?.logInfo({
          eventName: 'tag_definitions_persisted',
          description: `Successfully inserted ${allEntities.length} tag definitions (build: ${result.issues.length} issues)`,
          component: 'UploadFileOrchestrator',
          tag: 'database-persistence',
        });
      } else {
        this.logger?.logError({
          eventName: 'tag_definitions_insertion_failed',
          description: `Failed to insert some tag definitions: ${insertResult.errors.length} insertion failures out of ${allEntities.length} entities (build: ${result.issues.length} issues)`,
          component: 'UploadFileOrchestrator',
          tag: 'database-persistence',
          error: new Error(
            '\t' +
              insertResult.errors
                .map(e => `${e.message}\n\t\tDetails: ${e.details}`)
                .join('\n\t'),
          ),
        });
      }
    }
  }

  /* Build minimal stub TagDefinition rows for tag IDs in ACDB TMLU not found in AWSP.
  private async buildStubTagDefinitionsFromAcdb(
    fileSystemId: number,
  ): Promise<TagDefinition[]> {
    const tmluChunk = this.parsedAcdb?.getChunk<TaggedModuleMapChunk>(
      PARSED_CHUNK_TYPES.TAGGED_MODULE_MAP,
    );
    if (!tmluChunk) return [];

    const stubs: TagDefinition[] = [];
    const seen = new Set<number>();

    for (const entry of tmluChunk.taggedModuleEntries) {
      if (seen.has(entry.tagId)) continue;
      seen.add(entry.tagId);

      if (
        this.foreignKeyMapper.getTagDefinitionSystemId(
          asNaturalId(entry.tagId),
        ) !== undefined
      )
        continue;

      const systemId = await this.idGenerator.getNextId(fileSystemId);
      const stub = new TagDefinition({
        systemId,
        naturalId: entry.tagId,
        name: '',
        keysAllowed: [],
        isVoice: false,
        fileSystemId,
      });
      this.foreignKeyMapper.addTagDefinitionMapping(
        asNaturalId(entry.tagId),
        asSystemId(systemId),
      );
      stubs.push(stub);
    }
    return stubs;
  }*/

  /**
   * Phase 1b: Build and Insert Processor Definitions
   */
  private async buildAndInsertProcessorDefinitions(
    bulkRepo: BulkImportRepository,
  ): Promise<void> {
    // Build processor definitions with system IDs assigned
    const result = await this.builderService.buildProcessorDefinitions(
      this.parsedAwsp!,
      this.currentFileSystemId,
    );

    // Collect build issues
    this.issueCollector.addIssues(result.issues);

    if (result.entities.length > 0) {
      // Insert processor definitions
      const insertResult = await bulkRepo.insertProcessorDefinitions(
        result.entities,
      );

      // Collect insertion errors from the insert result
      this.collectInsertionErrors(
        insertResult,
        ENTITY_TYPE.ProcessorDefinition,
      );

      // Log based on actual insertion result
      if (insertResult.ok) {
        this.logger?.logInfo({
          eventName: 'processor_definitions_persisted',
          description: `Successfully inserted ${result.entities.length} processor definitions (build: ${result.issues.length} issues)`,
          component: 'UploadFileOrchestrator',
          tag: 'database-persistence',
        });
      } else {
        this.logger?.logError({
          eventName: 'processor_definitions_insertion_failed',
          description: `Failed to insert some processor definitions: ${insertResult.errors.length} insertion failures out of ${result.entities.length} entities (build: ${result.issues.length} issues)`,
          component: 'UploadFileOrchestrator',
          tag: 'database-persistence',
          error: new Error(
            '\t' +
              insertResult.errors
                .map(e => `${e.message}\n\t\tDetails: ${e.details}`)
                .join('\n\t'),
          ),
        });
      }
    }
  }

  /**
   * Phase 1c: Build and Insert Container Type Definitions
   */
  private async buildAndInsertContainerTypeDefinitions(
    bulkRepo: BulkImportRepository,
  ): Promise<void> {
    // Build container type definitions with system IDs assigned
    const result = await this.builderService.buildContainerTypeDefinitions(
      this.parsedAwsp!,
      this.currentFileSystemId,
    );

    // Collect build issues
    this.issueCollector.addIssues(result.issues);

    if (result.entities.length > 0) {
      // Insert container type definitions
      const insertResult = await bulkRepo.insertContainerTypeDefinitions(
        result.entities,
      );

      // Collect insertion errors from the insert result
      this.collectInsertionErrors(insertResult, ENTITY_TYPE.ContainerType);

      // Log based on actual insertion result
      if (insertResult.ok) {
        this.logger?.logInfo({
          eventName: 'container_type_definitions_persisted',
          description: `Successfully inserted ${result.entities.length} container type definitions (build: ${result.issues.length} issues)`,
          component: 'UploadFileOrchestrator',
          tag: 'database-persistence',
        });
      } else {
        this.logger?.logError({
          eventName: 'container_type_definitions_insertion_failed',
          description: `Failed to insert some container type definitions: ${insertResult.errors.length} insertion failures out of ${result.entities.length} entities (build: ${result.issues.length} issues)`,
          component: 'UploadFileOrchestrator',
          tag: 'database-persistence',
          error: new Error(
            '\t' +
              insertResult.errors
                .map(e => `${e.message}\n\t\tDetails: ${e.details}`)
                .join('\n\t'),
          ),
        });
      }
    }
  }

  /**
   * Phase 1d: Build and Insert SPF Module Definitions
   */
  private async buildAndInsertSpfModuleDefinitions(
    bulkRepo: BulkImportRepository,
  ): Promise<void> {
    // Get count of SPF module definitions to pre-allocate system IDs
    const awspModuleDefinitions =
      this.parsedAwsp!.getSpfModuleDefinitions() || [];

    if (awspModuleDefinitions.length === 0) {
      return;
    }

    // Build SPF module definitions with system IDs assigned (includes boot-up flag from ACDB)
    const result = await this.builderService.buildSpfModuleDefinitions(
      this.parsedAwsp!,
      this.parsedAcdb!,
      this.currentFileSystemId,
    );
    this.builtSpfModuleDefinitions = result.entities;

    // Collect build issues
    this.issueCollector.addIssues(result.issues);

    if (result.entities.length > 0) {
      // Insert SPF module definitions
      const insertResult = await bulkRepo.insertSpfModuleDefinitions(
        result.entities,
      );

      // Collect insertion errors from the insert result
      this.collectInsertionErrors(
        insertResult,
        ENTITY_TYPE.SpfModuleDefinition,
      );

      // Log based on actual insertion result
      if (insertResult.ok) {
        this.logger?.logInfo({
          eventName: 'spf_module_definitions_persisted',
          description: `Successfully inserted ${result.entities.length} SPF module definitions (build: ${result.issues.length} issues)`,
          component: 'UploadFileOrchestrator',
          tag: 'database-persistence',
        });
      } else {
        this.logger?.logError({
          eventName: 'spf_module_definitions_insertion_failed',
          description: `Failed to insert some SPF module definitions: ${insertResult.errors.length} insertion failures out of ${result.entities.length} entities (build: ${result.issues.length} issues)`,
          component: 'UploadFileOrchestrator',
          tag: 'database-persistence',
          error: new Error(
            '\t' +
              insertResult.errors
                .map(e => `${e.message}\n\t\tDetails: ${e.details}`)
                .join('\n\t'),
          ),
        });
      }
    }
  }

  /**
   * Phase 1d1: Build and Insert Module Manager Data
   */
  private async buildAndInsertModuleManagerData(
    bulkRepo: BulkImportRepository,
  ): Promise<void> {
    // Build module manager data with system IDs assigned
    const moduleManagerData = await this.builderService.buildModuleManagerData(
      this.parsedAcdb!,
      this.currentFileSystemId,
    );

    if (moduleManagerData.length > 0) {
      // Insert module manager data
      const insertResult =
        await bulkRepo.insertModuleManagerData(moduleManagerData);

      // Collect insertion errors from the insert result
      this.collectInsertionErrors(insertResult, ENTITY_TYPE.ModuleManagerData);

      // Log based on actual insertion result
      if (insertResult.ok) {
        this.logger?.logInfo({
          eventName: 'module_manager_data_persisted',
          description: `Successfully inserted ${moduleManagerData.length} module manager data entries`,
          component: 'UploadFileOrchestrator',
          tag: 'database-persistence',
        });
      } else {
        this.logger?.logError({
          eventName: 'module_manager_data_insertion_failed',
          description: `Failed to insert some module manager data: ${insertResult.errors.length} insertion failures out of ${moduleManagerData.length} entities`,
          component: 'UploadFileOrchestrator',
          tag: 'database-persistence',
          error: new Error(
            '\t' +
              insertResult.errors
                .map(e => `${e.message}\n\t\tDetails: ${e.details}`)
                .join('\n\t'),
          ),
        });
      }
    }
  }

  /**
   * Phase 1d2: Build and Insert Driver Module Definitions
   */
  private async buildAndInsertDriverModuleDefinitions(
    bulkRepo: BulkImportRepository,
  ): Promise<void> {
    // Get count of driver module definitions
    const awspModuleDefinitions =
      this.parsedAwsp!.getDriverModuleDefinitions() || [];

    if (awspModuleDefinitions.length === 0) {
      return;
    }

    // Build driver module definitions with system IDs assigned
    const result = await this.builderService.buildDriverModuleDefinitions(
      this.parsedAwsp!,
      this.currentFileSystemId,
    );

    // Collect build issues
    this.issueCollector.addIssues(result.issues);

    if (result.entities.length > 0) {
      // Insert driver module definitions
      const insertResult = await bulkRepo.insertDriverModuleDefinitions(
        result.entities,
      );

      // Collect insertion errors from the insert result
      this.collectInsertionErrors(
        insertResult,
        ENTITY_TYPE.DriverModuleDefinition,
      );

      // Log based on actual insertion result
      if (insertResult.ok) {
        this.logger?.logInfo({
          eventName: 'driver_module_definitions_persisted',
          description: `Successfully inserted ${result.entities.length} driver module definitions (build: ${result.issues.length} issues)`,
          component: 'UploadFileOrchestrator',
          tag: 'database-persistence',
        });
      } else {
        this.logger?.logError({
          eventName: 'driver_module_definitions_insertion_failed',
          description: `Failed to insert some driver module definitions: ${insertResult.errors.length} insertion failures out of ${result.entities.length} entities (build: ${result.issues.length} issues)`,
          component: 'UploadFileOrchestrator',
          tag: 'database-persistence',
          error: new Error(
            '\t' +
              insertResult.errors
                .map(e => `${e.message}\n\t\tDetails: ${e.details}`)
                .join('\n\t'),
          ),
        });
      }
    }
  }

  /**
   * Phase 1d3: Build and Insert VCPM Module Definitions
   */
  private async buildAndInsertVcpmModuleDefinitions(
    bulkRepo: BulkImportRepository,
  ): Promise<void> {
    const awspVcpmModuleDefinitions =
      this.parsedAwsp!.getVcpmModuleDefinitions() || [];

    if (awspVcpmModuleDefinitions.length === 0) {
      return;
    }

    const result = await this.builderService.buildVcpmModuleDefinitions(
      this.parsedAwsp!,
      this.currentFileSystemId,
    );

    this.issueCollector.addIssues(result.issues);

    if (result.entities.length > 0) {
      const insertResult = await bulkRepo.insertVcpmModuleDefinitions(
        result.entities,
      );

      this.collectInsertionErrors(
        insertResult,
        ENTITY_TYPE.VcpmModuleDefinition,
      );

      if (insertResult.ok) {
        this.logger?.logInfo({
          eventName: 'vcpm_module_definitions_persisted',
          description: `Successfully inserted ${result.entities.length} VCPM module definitions (build: ${result.issues.length} issues)`,
          component: 'UploadFileOrchestrator',
          tag: 'database-persistence',
        });
      } else {
        this.logger?.logError({
          eventName: 'vcpm_module_definitions_insertion_failed',
          description: `Failed to insert some VCPM module definitions: ${insertResult.errors.length} insertion failures out of ${result.entities.length} entities (build: ${result.issues.length} issues)`,
          component: 'UploadFileOrchestrator',
          tag: 'database-persistence',
          error: new Error(
            '\t' +
              insertResult.errors
                .map(e => `${e.message}\n\t\tDetails: ${e.details}`)
                .join('\n\t'),
          ),
        });
      }
    }
  }

  /**
   * Phase 1e: Build and Insert Subgraph Property Definitions
   */
  private async buildAndInsertSubgraphPropertyDefinitions(
    bulkRepo: BulkImportRepository,
  ): Promise<void> {
    // Build subgraph property definitions with system IDs assigned
    const result = await this.builderService.buildSubgraphPropertyDefinitions(
      this.parsedAwsp!,
      this.currentFileSystemId,
    );

    // Collect build issues
    this.issueCollector.addIssues(result.issues);

    if (result.entities.length > 0) {
      // Insert subgraph property definitions
      const insertResult = await bulkRepo.insertSubgraphPropertyDefinitions(
        result.entities,
      );

      // Collect insertion errors from the insert result
      this.collectInsertionErrors(
        insertResult,
        ENTITY_TYPE.SubgraphPropertyDefinition,
      );

      // Log based on actual insertion result
      if (insertResult.ok) {
        this.logger?.logInfo({
          eventName: 'subgraph_property_definitions_persisted',
          description: `Successfully inserted ${result.entities.length} subgraph property definitions (build: ${result.issues.length} issues)`,
          component: 'UploadFileOrchestrator',
          tag: 'database-persistence',
        });
      } else {
        this.logger?.logError({
          eventName: 'subgraph_property_definitions_insertion_failed',
          description: `Failed to insert some subgraph property definitions: ${insertResult.errors.length} insertion failures out of ${result.entities.length} entities (build: ${result.issues.length} issues)`,
          component: 'UploadFileOrchestrator',
          tag: 'database-persistence',
          error: new Error(
            '\t' +
              insertResult.errors
                .map(e => `${e.message}\n\t\tDetails: ${e.details}`)
                .join('\n\t'),
          ),
        });
      }
    }
  }

  /**
   * Phase 1f: Build and Insert Container Property Definitions
   */
  private async buildAndInsertContainerPropertyDefinitions(
    bulkRepo: BulkImportRepository,
  ): Promise<void> {
    // Build container property definitions with system IDs assigned
    const result = await this.builderService.buildContainerPropertyDefinitions(
      this.parsedAwsp!,
      this.currentFileSystemId,
    );

    // Collect build issues
    this.issueCollector.addIssues(result.issues);

    if (result.entities.length > 0) {
      // Insert container property definitions
      const insertResult = await bulkRepo.insertContainerPropertyDefinitions(
        result.entities,
      );

      // Collect insertion errors from the insert result
      this.collectInsertionErrors(
        insertResult,
        ENTITY_TYPE.ContainerPropertyDefinition,
      );

      // Log based on actual insertion result
      if (insertResult.ok) {
        this.logger?.logInfo({
          eventName: 'container_property_definitions_persisted',
          description: `Successfully inserted ${result.entities.length} container property definitions (build: ${result.issues.length} issues)`,
          component: 'UploadFileOrchestrator',
          tag: 'database-persistence',
        });
      } else {
        this.logger?.logError({
          eventName: 'container_property_definitions_insertion_failed',
          description: `Failed to insert some container property definitions: ${insertResult.errors.length} insertion failures out of ${result.entities.length} entities (build: ${result.issues.length} issues)`,
          component: 'UploadFileOrchestrator',
          tag: 'database-persistence',
          error: new Error(
            '\t' +
              insertResult.errors
                .map(e => `${e.message}\n\t\tDetails: ${e.details}`)
                .join('\n\t'),
          ),
        });
      }
    }
  }

  private async buildAndInsertDriverPropertyDefinitions(
    bulkRepo: BulkImportRepository,
  ): Promise<void> {
    const entities = await this.builderService.buildDriverPropertyDefinitions(
      this.parsedAwsp!,
      this.currentFileSystemId,
    );

    if (entities.length > 0) {
      const insertResult =
        await bulkRepo.insertDriverPropertyDefinitions(entities);

      this.collectInsertionErrors(
        insertResult,
        ENTITY_TYPE.DriverPropertyDefinition,
      );

      if (insertResult.ok) {
        this.logger?.logInfo({
          eventName: 'driver_property_definitions_persisted',
          description: `Successfully inserted ${entities.length} driver property definitions`,
          component: 'UploadFileOrchestrator',
          tag: 'database-persistence',
        });
      } else {
        this.logger?.logError({
          eventName: 'driver_property_definitions_insertion_failed',
          description: `Failed to insert some driver property definitions: ${insertResult.errors.length} insertion failures out of ${entities.length} entities`,
          component: 'UploadFileOrchestrator',
          tag: 'database-persistence',
          error: new Error(
            '\t' +
              insertResult.errors
                .map(e => `${e.message}\n\t\tDetails: ${e.details}`)
                .join('\n\t'),
          ),
        });
      }
    }
  }

  /**
   * Phase 2: Build and Insert Subgraphs
   */
  private async buildAndInsertSubgraphs(
    bulkRepo: BulkImportRepository,
  ): Promise<void> {
    // Build subgraphs with system IDs assigned
    const result = await this.builderService.buildSubgraphs(
      this.parsedAcdb!,
      this.currentFileSystemId,
      this.parsedAwsp!,
    );

    // Collect build issues
    this.issueCollector.addIssues(result.issues);

    // Store built entities for reviewed-at collection
    this.builtSubgraphs = result.entities;

    if (result.entities.length > 0) {
      // Insert subgraphs and capture result
      const insertResult = await bulkRepo.insertSubgraphs(result.entities);

      // Collect insertion errors from the insert result
      this.collectInsertionErrors(insertResult, ENTITY_TYPE.Subgraph);

      // Log based on actual insertion result
      if (insertResult.ok) {
        this.logger?.logInfo({
          eventName: 'subgraphs_persisted',
          description: `Successfully inserted ${result.entities.length} subgraphs (build: ${result.issues.length} issues)`,
          component: 'UploadFileOrchestrator',
          tag: 'database-persistence',
        });
      } else {
        this.logger?.logError({
          eventName: 'subgraphs_insertion_failed',
          description: `Failed to insert some subgraphs: ${insertResult.errors.length} insertion failures out of ${result.entities.length} entities (build: ${result.issues.length} issues)`,
          component: 'UploadFileOrchestrator',
          tag: 'database-persistence',
          error: new Error(
            '\t' +
              insertResult.errors
                .map(e => `${e.message}\n\t\tDetails: ${e.details}`)
                .join('\n\t'),
          ),
        });
      }
    }
  }

  /**
   * Phase 3: Build and Insert Containers
   */
  private async buildAndInsertContainers(
    bulkRepo: BulkImportRepository,
  ): Promise<void> {
    // Build containers with system IDs assigned
    const result = await this.builderService.buildContainers(
      this.parsedAcdb!,
      this.currentFileSystemId,
    );

    // Collect build issues
    this.issueCollector.addIssues(result.issues);

    if (result.entities.length > 0) {
      // Insert containers and capture result
      const insertResult = await bulkRepo.insertContainers(result.entities);

      // Collect insertion errors from the insert result
      this.collectInsertionErrors(insertResult, ENTITY_TYPE.Container);

      // Log based on actual insertion result
      if (insertResult.ok) {
        this.logger?.logInfo({
          eventName: 'containers_persisted',
          description: `Successfully inserted ${result.entities.length} containers (build: ${result.issues.length} issues)`,
          component: 'UploadFileOrchestrator',
          tag: 'database-persistence',
        });
      } else {
        this.logger?.logError({
          eventName: 'containers_insertion_failed',
          description: `Failed to insert some containers: ${insertResult.errors.length} insertion failures out of ${result.entities.length} entities (build: ${result.issues.length} issues)`,
          component: 'UploadFileOrchestrator',
          tag: 'database-persistence',
          error: new Error(
            '\t' +
              insertResult.errors
                .map(e => `${e.message}\n\t\tDetails: ${e.details}`)
                .join('\n\t'),
          ),
        });
      }
    }
  }

  /**
   * Phase 4: Build and Insert SPF Modules with Calibration Data
   * This phase handles both KeyVectors and SPF Modules (with attached CKVs)
   */
  private async buildAndInsertSpfModules(
    _bulkRepo: BulkImportRepository,
    preparedSubsystems: Subsystem[],
  ): Promise<void> {
    // Profile building phase
    this.profiler?.start(PROFILER_OPERATIONS.SPF_MODULE_BUILDING);
    const result = await this.builderService.buildSpfModules(
      this.parsedAcdb!,
      this.currentFileSystemId,
      this.parsedAwsp!,
    );
    const buildMetrics = this.profiler?.end(
      PROFILER_OPERATIONS.SPF_MODULE_BUILDING,
    );
    this.logEntityBuildMetrics(buildMetrics, result.entities.length);
    this.logMemorySnapshot(
      this.profiler?.snapshot(MEMORY_SNAPSHOTS.AFTER_SPF_MODULE_BUILD),
    );

    // Collect build issues
    this.issueCollector.addIssues(result.issues);
    // CKVs missing parameters of their module's CKV policy (ARC-MOD-006)
    this.issueCollector.addIssues(
      buildCkvPolicyUploadIssues(
        result.entities,
        this.builtSpfModuleDefinitions,
        this.builtKeyDefinitions,
      ),
    );

    // Store built entities for reviewed-at collection
    this.builtSpfModules = result.entities;
    this.builderService.assignSpfModuleParents(
      this.builtSpfModules,
      preparedSubsystems,
    );
  }

  private async buildSubsystems(uiSubsystems: UiSubsystem[]): Promise<void> {
    this.preparedSubsystems = await this.builderService.buildSubsystems(
      uiSubsystems,
      this.currentFileSystemId,
    );
  }

  private async insertSpfModules(
    bulkRepo: BulkImportRepository,
  ): Promise<void> {
    if (this.builtSpfModules.length > 0) {
      this.profiler?.start(PROFILER_OPERATIONS.SPF_MODULE_INSERT);
      const insertResult = await bulkRepo.insertSpfModules(
        this.builtSpfModules,
      );
      const insertMetrics = this.profiler?.end(
        PROFILER_OPERATIONS.SPF_MODULE_INSERT,
      );
      this.logEntityInsertMetrics(insertMetrics, this.builtSpfModules.length);
      this.logMemorySnapshot(
        this.profiler?.snapshot(MEMORY_SNAPSHOTS.AFTER_SPF_MODULE_INSERT),
      );

      // Collect insertion errors from the insert result
      this.collectInsertionErrors(insertResult, ENTITY_TYPE.SpfModule);

      // Log based on actual insertion result
      if (insertResult.ok) {
        this.logger?.logInfo({
          eventName: 'spf_modules_with_calibration_persisted',
          description: `Successfully inserted ${this.builtSpfModules.length} SPF modules`,
          component: 'UploadFileOrchestrator',
          tag: 'database-persistence',
        });
      } else {
        const failureSample = insertResult.errors
          .slice(0, 5)
          .map(error => error.message)
          .join('; ');
        this.logger?.logError({
          eventName: 'spf_modules_insertion_failed',
          description: `Failed to insert some SPF modules: ${insertResult.errors.length} insertion failures out of ${this.builtSpfModules.length} entities`,
          component: 'UploadFileOrchestrator',
          tag: 'database-persistence',
          error: new Error(
            `Failure sample (first ${Math.min(insertResult.errors.length, 5)}): ${failureSample}`,
          ),
        });
      }
    }
  }

  /**
   * Phase 4b: Build and Insert Driver Modules with DKV Calibration Data
   */
  private async buildAndInsertDriverModules(
    bulkRepo: BulkImportRepository,
  ): Promise<void> {
    // Build driver modules with system IDs assigned and calibration data attached
    const result = await this.builderService.buildDriverModules(
      this.parsedAcdb!,
      this.currentFileSystemId,
    );

    // Collect build issues
    this.issueCollector.addIssues(result.issues);

    if (result.entities.length > 0) {
      // Insert driver modules (with DKV data already attached)
      const insertResult = await bulkRepo.insertDriverModules(result.entities);

      // Collect insertion errors from the insert result
      this.collectInsertionErrors(insertResult, ENTITY_TYPE.DriverModule);

      // Log based on actual insertion result
      if (insertResult.ok) {
        this.logger?.logInfo({
          eventName: 'driver_modules_with_calibration_persisted',
          description: `Successfully inserted ${result.entities.length} driver modules with DKV calibration data (build: ${result.issues.length} issues)`,
          component: 'UploadFileOrchestrator',
          tag: 'database-persistence',
        });
      } else {
        this.logger?.logError({
          eventName: 'driver_modules_insertion_failed',
          description: `Failed to insert some driver modules: ${insertResult.errors.length} insertion failures out of ${result.entities.length} entities (build: ${result.issues.length} issues)`,
          component: 'UploadFileOrchestrator',
          tag: 'database-persistence',
          error: new Error(
            '\t' +
              insertResult.errors
                .map(e => `${e.message}\n\t\tDetails: ${e.details}`)
                .join('\n\t'),
          ),
        });
      }
    }
  }

  private async buildDataLinks(): Promise<DataLink[]> {
    this.profiler?.start(PROFILER_OPERATIONS.DATA_LINK_BUILDING);
    const dataLinks = await this.builderService.buildDataLinks(
      this.parsedAcdb!,
      this.currentFileSystemId,
      this.parsedAwsp!,
    );
    this.logEntityBuildMetrics(
      this.profiler?.end(PROFILER_OPERATIONS.DATA_LINK_BUILDING),
      dataLinks.length,
    );
    this.logMemorySnapshot(
      this.profiler?.snapshot(MEMORY_SNAPSHOTS.AFTER_DATA_LINK_BUILD),
    );
    return dataLinks;
  }

  private async buildControlLinks(): Promise<{
    controlLinks: ControlLink[];
    controlPortIntents: Map<number, number[]>;
  }> {
    this.profiler?.start(PROFILER_OPERATIONS.CONTROL_LINK_BUILDING);
    const result = await this.builderService.buildControlLinks(
      this.parsedAcdb!,
      this.currentFileSystemId,
    );
    this.logEntityBuildMetrics(
      this.profiler?.end(PROFILER_OPERATIONS.CONTROL_LINK_BUILDING),
      result.controlLinks.length,
    );
    this.logMemorySnapshot(
      this.profiler?.snapshot(MEMORY_SNAPSHOTS.AFTER_CONTROL_LINK_BUILD),
    );
    return result;
  }

  private async insertSubsystems(
    bulkRepo: BulkImportRepository,
    subsystems: Subsystem[],
  ): Promise<void> {
    if (subsystems.length === 0) return;
    const insertResult = await bulkRepo.insertSubsystems(subsystems);
    this.collectInsertionErrors(insertResult, ENTITY_TYPE.Subsystem);
    if (insertResult.ok) {
      this.logger?.logInfo({
        eventName: 'subsystems_persisted',
        description: `Successfully inserted ${subsystems.length} subsystems with boundary ports`,
        component: 'UploadFileOrchestrator',
        tag: 'database-persistence',
      });
    } else {
      this.logger?.logError({
        eventName: 'subsystems_insertion_failed',
        description: `Failed to insert some subsystems: ${insertResult.errors.length} failures`,
        component: 'UploadFileOrchestrator',
        tag: 'database-persistence',
        error: new Error(
          '\t' +
            insertResult.errors
              .map(e => `${e.message}\n\t\tDetails: ${e.details}`)
              .join('\n\t'),
        ),
      });
    }
  }

  private async insertDataLinks(
    bulkRepo: BulkImportRepository,
    dataLinks: DataLink[],
  ): Promise<void> {
    if (dataLinks.length === 0) return;
    this.profiler?.start(PROFILER_OPERATIONS.DATA_LINK_INSERT);
    const insertResult = await bulkRepo.insertDataLinks(dataLinks);
    this.logEntityInsertMetrics(
      this.profiler?.end(PROFILER_OPERATIONS.DATA_LINK_INSERT),
      dataLinks.length,
    );
    this.logMemorySnapshot(
      this.profiler?.snapshot(MEMORY_SNAPSHOTS.AFTER_DATA_LINK_INSERT),
    );
    this.collectInsertionErrors(insertResult, ENTITY_TYPE.DataLink);
    if (insertResult.ok) {
      this.logger?.logInfo({
        eventName: 'data_links_persisted',
        description: `Successfully inserted ${dataLinks.length} data links`,
        component: 'UploadFileOrchestrator',
        tag: 'database-persistence',
      });
    } else {
      this.logger?.logError({
        eventName: 'data_links_insertion_failed',
        description: `Failed to insert some data links: ${insertResult.errors.length} insertion failures out of ${dataLinks.length} entities`,
        component: 'UploadFileOrchestrator',
        tag: 'database-persistence',
        error: new Error(
          '\t' +
            insertResult.errors
              .map(e => `${e.message}\n\t\tDetails: ${e.details}`)
              .join('\n\t'),
        ),
      });
    }
  }

  private async insertControlLinks(
    bulkRepo: BulkImportRepository,
    controlLinks: ControlLink[],
    controlPortIntents: Map<number, number[]>,
  ): Promise<void> {
    if (controlLinks.length === 0) return;
    this.profiler?.start(PROFILER_OPERATIONS.CONTROL_LINK_INSERT);
    const insertResult = await bulkRepo.insertControlLinks(controlLinks);
    this.logEntityInsertMetrics(
      this.profiler?.end(PROFILER_OPERATIONS.CONTROL_LINK_INSERT),
      controlLinks.length,
    );
    this.logMemorySnapshot(
      this.profiler?.snapshot(MEMORY_SNAPSHOTS.AFTER_CONTROL_LINK_INSERT),
    );
    this.collectInsertionErrors(insertResult, ENTITY_TYPE.ControlLink);
    if (insertResult.ok) {
      this.logger?.logInfo({
        eventName: 'control_links_persisted',
        description: `Successfully inserted ${controlLinks.length} control links`,
        component: 'UploadFileOrchestrator',
        tag: 'database-persistence',
      });
    } else {
      this.logger?.logError({
        eventName: 'control_links_insertion_failed',
        description: `Failed to insert some control links: ${insertResult.errors.length} insertion failures out of ${controlLinks.length} entities`,
        component: 'UploadFileOrchestrator',
        tag: 'database-persistence',
        error: new Error(
          insertResult.errors
            .map(e => `${e.message}\n\t\tDetails: ${e.details}`)
            .join('\n\t'),
        ),
      });
    }

    if (controlPortIntents.size > 0) {
      await bulkRepo.insertControlLinkIntents(
        controlPortIntents,
        this.currentFileSystemId,
      );
    }
  }

  /**
   * Phase 7: Build and Insert Usecases
   */
  private async buildAndInsertUsecases(
    bulkRepo: BulkImportRepository,
    dataLinks: readonly DataLink[],
  ): Promise<void> {
    // Profile building phase
    this.profiler?.start(PROFILER_OPERATIONS.USECASE_BUILDING);
    const {usecases, usecasesWithDerivedType} =
      await this.builderService.buildUsecases(
        this.parsedAcdb!,
        this.currentFileSystemId,
        this.parsedAwsp!,
        dataLinks,
      );
    // Use cases with no ui-metadata entry: type derived from links (ARC-UC-001)
    this.issueCollector.addIssues(
      buildUsecaseUploadIssues(
        usecasesWithDerivedType,
        this.builtKeyDefinitions,
      ),
    );
    const buildMetrics = this.profiler?.end(
      PROFILER_OPERATIONS.USECASE_BUILDING,
    );
    this.logEntityBuildMetrics(buildMetrics, usecases.length);
    this.logMemorySnapshot(
      this.profiler?.snapshot(MEMORY_SNAPSHOTS.AFTER_USECASE_BUILD),
    );

    // Store built entities for reviewed-at collection
    this.builtUsecases = usecases;

    if (usecases.length > 0) {
      // Profile insertion phase
      this.profiler?.start(PROFILER_OPERATIONS.USECASE_INSERT);
      const insertResult = await bulkRepo.insertUseCases(usecases);
      const insertMetrics = this.profiler?.end(
        PROFILER_OPERATIONS.USECASE_INSERT,
      );
      this.logEntityInsertMetrics(insertMetrics, usecases.length);
      this.logMemorySnapshot(
        this.profiler?.snapshot(MEMORY_SNAPSHOTS.AFTER_USECASE_INSERT),
      );

      // Collect insertion errors from the insert result
      this.collectInsertionErrors(insertResult, ENTITY_TYPE.UseCase);

      // Log based on actual insertion result
      if (insertResult.ok) {
        this.logger?.logInfo({
          eventName: 'usecases_persisted',
          description: `Successfully inserted ${usecases.length} usecases`,
          component: 'UploadFileOrchestrator',
          tag: 'database-persistence',
        });
      } else {
        this.logger?.logError({
          eventName: 'usecases_insertion_failed',
          description: `Failed to insert some usecases: ${insertResult.errors.length} insertion failures out of ${usecases.length} entities`,
          component: 'UploadFileOrchestrator',
          tag: 'database-persistence',
          error: new Error(
            insertResult.errors
              .map(e => `${e.message}\n\t\tDetails: ${e.details}`)
              .join('\n\t'),
          ),
        });
      }
    }
  }

  private async buildAndInsertReviewedAtRows(
    bulkRepo: BulkImportRepository,
  ): Promise<void> {
    const rows = this.builderService.buildEntityReviewedAt(
      this.currentFileSystemId,
      this.parsedAwsp?.getUiMetadata(),
      this.builtSubgraphs,
      this.builtSpfModules,
      this.builtUsecases,
    );
    if (rows.length === 0) return;
    const result = await bulkRepo.insertEntityReviewedAt(rows);
    if (!result.ok) {
      this.logger?.logError({
        eventName: 'reviewed_at_insertion_failed',
        description: `Failed to insert some reviewed-at rows: ${result.errors.length} failures`,
        component: 'UploadFileOrchestrator',
        tag: 'database-persistence',
        error: new Error(
          result.errors
            .map(e => `${e.message}\n\t\tDetails: ${e.details}`)
            .join('\n\t'),
        ),
      });
    }
  }

  /**
   * Phase 8: Insert Configuration
   */
  private async insertConfiguration(
    bulkRepo: BulkImportRepository,
  ): Promise<void> {
    if (!this.parsedAwsp) {
      throw new Error(
        'Parsed AWSP data not available — cannot persist configuration.',
      );
    }
    const configurationData = this.parsedAwsp.getConfiguration();
    if (!configurationData) {
      throw new Error(
        'configuration.json is missing or unparsed — cannot persist configuration. Ensure the AWSP file contains a valid configuration.json.',
      );
    }
    const systemId = await this.idGenerator.getNextId(this.currentFileSystemId);
    await bulkRepo.insertConfiguration(
      this.currentFileSystemId,
      systemId,
      configurationData,
    );
  }
}

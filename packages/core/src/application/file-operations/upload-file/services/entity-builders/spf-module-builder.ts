/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */
import {SpfModule} from '../../../../../domain/entities/usecase-data/module/spf-module.js';
import {DataPort} from '../../../../../domain/entities/usecase-data/node/entities/data-port.js';
import {ControlPort} from '../../../../../domain/entities/usecase-data/node/entities/control-port.js';
import type {
  SpfModuleInfo,
  SpfModuleInstance,
  ModulePropertyConfig,
} from '../../../shared/acdb-chunks/spf-properties/types.js';
import type {ForeignKeyMapper} from '../foreign-key-mapper.js';
import type {Logger} from '../../../../../shared/types/logger.interface.js';
import type {IdGenerationPort} from '../../../../ports/id-generation/id-generation.port.js';
import {
  PORT_IO_TYPE,
  type PortIoType,
} from '../../../../../domain/entities/common/enums/port-io-type.js';
import type {
  AwspSpfModuleDefinition,
  AwspTagDefinition,
} from '../../../shared/awsp-serializers/v1/definitions/index.js';
import {
  MODULE_PORT_STRATEGIES,
  type ModulePortStrategy,
} from '../../../shared/awsp-serializers/v1/configuration/index.js';
import {
  asNaturalId,
  asSystemId,
  type NaturalId,
  type SystemId,
} from '../../../../../shared/types/branded-ids.js';
import type {BuildResult} from '../../types/issue-collection.js';
import type {LegacyIssue} from '../../../../../shared/issues/index.js';
import {IssueSeverity} from '../../../../../shared/issues/index.js';
import {ENTITY_TYPE} from '../../../../../shared/entity-type.js';
import {ERROR_CODES} from '../../../../../shared/errors/error-codes.js';
import type {ParsedAcdb} from '../../models/parsed-acdb.js';
import {CalibrationDataBuilder} from './calibration-data-builder.js';
import {TagDataBuilder} from './tag-data-builder.js';
import type {TagData} from '../../../../../domain/entities/usecase-data/module/entities/spf-module-tag-data.js';
import type {IssueFact} from '../../../../../domain/issues/issue-fact.js';
import {newModuleDefinitionNotFoundIssue} from '../../../../../domain/validation/upload/upload-build-issue.factory.js';
import {BinaryUtils} from '../../../../../shared/utilities/binary-utils.js';

/**
 * Information about active control ports per module instance
 * Collected from all control links in the ACDB file
 */
export interface ActiveControlPortInfo {
  activePortIdsPerModule: Map<number, Set<number>>;
}

/** What `SpfModuleBuilder.buildSpfModules()` returns. */
export interface SpfModuleBuildResult extends BuildResult<SpfModule> {
  /** ARC-MOD-001 facts for module instances whose module definition cannot be found for their processor. */
  uploadIssueFacts: IssueFact[];
}

/**
 * Builder for converting ModuleInstanceInfo data to SpfModule domain entities.
 * Handles creation of modules with ports and foreign key mappings.
 */
export class SpfModuleBuilder {
  constructor(
    private readonly idGenerator: IdGenerationPort,
    private readonly foreignKeyMapper: ForeignKeyMapper,
    private readonly logger?: Logger,
  ) {}

  /**
   * Build SpfModule entities from module instance info with system IDs assigned
   * Main API method similar to SubgraphBuilder.buildSubgraphs()
   */
  async buildSpfModules(
    spfModuleInfos: SpfModuleInfo[],
    fileSystemId: number,
    portStrategy: ModulePortStrategy,
    modulePropertyConfigs: ModulePropertyConfig[] = [],
    spfModuleDefinitions: AwspSpfModuleDefinition[] = [],
    awspTagDefinitions: AwspTagDefinition[],
    containerProcessorMap: Map<number, number>,
    activeControlPortInfo: ActiveControlPortInfo,
    parsedAcdb: ParsedAcdb,
  ): Promise<SpfModuleBuildResult> {
    // Input validation
    if (!spfModuleInfos || spfModuleInfos.length === 0) {
      return {entities: [], issues: [], uploadIssueFacts: []};
    }

    this.logger?.logInfo({
      eventName: 'port_strategy_selected',
      description: `Using port strategy: ${portStrategy}`,
      component: 'SpfModuleBuilder',
      tag: 'spf-module-building',
    });

    // Step 1: Build entities (systemId = 0)
    const result = this.convertSpfModuleInfos(
      spfModuleInfos,
      fileSystemId,
      portStrategy,
      modulePropertyConfigs,
      spfModuleDefinitions,
      containerProcessorMap,
      activeControlPortInfo,
    );

    // Step 2: Assign system IDs to all successfully built entities
    if (result.entities.length > 0) {
      await this.assignSystemIds(
        result.entities,
        fileSystemId,
        this.definitionNamesByInstanceId(spfModuleInfos, spfModuleDefinitions),
      );
    }

    // Step 3: Attach calibration data if ACDB provided
    if (parsedAcdb && result.entities.length > 0) {
      await this.attachCalibrationData(
        result.entities,
        parsedAcdb,
        fileSystemId,
      );
      if (awspTagDefinitions && awspTagDefinitions.length > 0) {
        await this.attachTagData(
          result.entities,
          parsedAcdb,
          fileSystemId,
          awspTagDefinitions,
        );
      }
    }

    this.logger?.logInfo({
      eventName: 'spf_module_building_complete',
      description: `Successfully built ${result.entities.length} SPF modules with system IDs assigned, ${result.issues.length} failed`,
      component: 'SpfModuleBuilder',
      tag: 'spf-module-building',
    });

    return result;
  }

  assignParentIds(
    spfModules: SpfModule[],
    subgraphToSubsystemMap: ReadonlyMap<SystemId, SystemId>,
  ): void {
    for (const module of spfModules) {
      module.setParentSystemId(
        subgraphToSubsystemMap.get(asSystemId(module.subgraphSystemId)) ?? null,
      );
    }
  }

  /**
   * Assign system IDs to SPF modules and their ports.
   * Also stores foreign key mappings immediately after ID generation.
   * Mutates the input objects directly.
   *
   * @param spfModules - SPF modules with systemId = 0 (from builder)
   * @param fileSystemId - File system ID to assign
   * @param definitionNames - Definition name of each module, by instance ID; stored with the module mapping
   */
  private async assignSystemIds(
    spfModules: SpfModule[],
    fileSystemId: number,
    definitionNames: ReadonlyMap<number, string>,
  ): Promise<void> {
    for (const spfModule of spfModules) {
      // Assign system ID to module
      spfModule.systemId = await this.idGenerator.getNextId(fileSystemId);

      // Assign system IDs to data ports
      await this.assignDataPortSystemIds(
        spfModule.dataPorts,
        fileSystemId,
        spfModule.systemId,
      );

      // Assign system IDs to control ports
      await this.assignControlPortSystemIds(
        spfModule.controlPorts,
        fileSystemId,
        spfModule.systemId,
      );

      // Store module mapping immediately, with the identity upload issues use to name it
      this.foreignKeyMapper.addSpfModuleMapping(
        asNaturalId(spfModule.naturalId),
        asSystemId(spfModule.systemId),
        {
          alias: spfModule.alias,
          // A module is only built when its definition is found, so the fallback is not reached
          definitionName: definitionNames.get(spfModule.naturalId) ?? 'unknown',
          naturalId: spfModule.naturalId,
        },
      );

      // Store instance-to-definition mapping for parameter resolution
      this.foreignKeyMapper.addModuleInstanceToDefinitionMapping(
        asSystemId(spfModule.systemId),
        asSystemId(spfModule.definitionSystemId),
      );
    }
  }

  /**
   * Definition name of each module instance, by instance ID, from the AWSP
   * module definitions. An instance whose definition is not in the file has
   * no entry; such an instance is not built.
   */
  private definitionNamesByInstanceId(
    spfModuleInfos: SpfModuleInfo[],
    spfModuleDefinitions: AwspSpfModuleDefinition[],
  ): Map<number, string> {
    const nameByDefinitionId = new Map<number, string>(
      spfModuleDefinitions.map(definition => [definition.id, definition.name]),
    );
    const names = new Map<number, string>();
    for (const moduleInfo of spfModuleInfos) {
      for (const instance of moduleInfo.spfModules) {
        const name = nameByDefinitionId.get(instance.moduleId);
        if (name !== undefined) {
          names.set(instance.instanceId, name);
        }
      }
    }
    return names;
  }

  /**
   * Create a dynamic data port, assign its system ID, attach it to the module,
   * and register it in the foreignKeyMapper. Used when a port referenced by an
   * SCLU data link was not created from the module's portInfo (e.g. because the
   * portInfo maxInputPorts is lower than the port index required by the link).
   */
  async addDynamicDataPort(
    module: SpfModule,
    portNaturalId: number,
    portIoType: PortIoType,
    fileSystemId: number,
  ): Promise<void> {
    const portLabel = portIoType === PORT_IO_TYPE.Input ? 'Input' : 'Output';
    const port = new DataPort({
      systemId: 0,
      naturalId: portNaturalId,
      portIoType,
      isStatic: false,
      name: `${portLabel}_${portNaturalId}`,
    });
    port.systemId = await this.idGenerator.getNextId(fileSystemId);
    module.dataPorts.push(port);
    this.foreignKeyMapper.addDataPortMapping(
      asSystemId(module.systemId),
      asNaturalId(portNaturalId),
      asSystemId(port.systemId),
      portIoType,
      port.name,
    );
  }

  /**
   * Assign system IDs to data ports and store mappings
   * Mutates the port objects directly
   */
  private async assignDataPortSystemIds(
    dataPorts: readonly DataPort[],
    fileSystemId: number,
    moduleSystemId: number,
  ): Promise<void> {
    for (const port of dataPorts) {
      // Assign system ID to port
      port.systemId = await this.idGenerator.getNextId(fileSystemId);

      // Store port mapping
      this.foreignKeyMapper.addDataPortMapping(
        asSystemId(moduleSystemId),
        asNaturalId(port.naturalId),
        asSystemId(port.systemId),
        port.portIoType,
        port.name,
      );
    }
  }

  /**
   * Assign system IDs to control ports and store mappings
   * Mutates the port objects directly
   */
  private async assignControlPortSystemIds(
    controlPorts: readonly ControlPort[],
    fileSystemId: number,
    moduleSystemId: number,
  ): Promise<void> {
    for (const port of controlPorts) {
      // Assign system ID to port
      port.systemId = await this.idGenerator.getNextId(fileSystemId);

      // Set nodeSystemId to module's system ID
      port.nodeSystemId = moduleSystemId;

      // Store port mapping
      this.foreignKeyMapper.addControlPortMapping(
        asSystemId(moduleSystemId),
        asNaturalId(port.naturalId),
        asSystemId(port.systemId),
        // ControlPort.name is optional; the port identity uses null for no name
        port.name ?? null,
      );
    }
  }

  /**
   * Attach calibration data to SPF modules.
   * Builds KvData with KeyVector deduplication and attaches them to their respective modules.
   */
  private async attachCalibrationData(
    spfModules: SpfModule[],
    parsedAcdb: ParsedAcdb,
    fileSystemId: number,
  ): Promise<void> {
    const calibrationBuilder = new CalibrationDataBuilder(
      this.idGenerator,
      this.logger,
    );

    try {
      // Build calibration data grouped by module systemId
      const kvDataByModule =
        await calibrationBuilder.buildCalibrationDataByModule(
          parsedAcdb,
          this.foreignKeyMapper,
          fileSystemId,
        );

      // Attach KvData to their respective modules
      for (const spfModule of spfModules) {
        const moduleKvData = kvDataByModule.get(spfModule.systemId);
        if (moduleKvData) {
          for (const kvData of moduleKvData) {
            spfModule.addModuleCkv(kvData);
          }
        }
      }
    } catch (error) {
      // Log warning but don't fail the entire build
      this.logger?.logWarn({
        eventName: 'calibration_attachment_failed',
        description: `Failed to attach calibration data: ${error instanceof Error ? error.message : 'Unknown error'}`,
        component: 'SpfModuleBuilder',
        tag: 'calibration-attachment',
      });
    }
  }

  /**
   * Attach tag data to SPF modules.
   * Processes both tag formats with priority-based merging:
   * 1. tagKvData (4-chunk format with KV pairs) - always added
   * 2. taggedModuleData (2-chunk format, simple associations) - only if tag doesn't exist
   */
  private async attachTagData(
    spfModules: SpfModule[],
    parsedAcdb: ParsedAcdb,
    fileSystemId: number,
    awspTagDefinitions: AwspTagDefinition[],
  ): Promise<void> {
    try {
      await this.processTagDataAttachment(
        spfModules,
        parsedAcdb,
        fileSystemId,
        awspTagDefinitions,
      );
      this.logTagDataSuccess(spfModules.length);
    } catch (error) {
      this.logTagDataFailure(error);
    }
  }

  /**
   * Process tag data attachment with two-step merging
   */
  private async processTagDataAttachment(
    spfModules: SpfModule[],
    parsedAcdb: ParsedAcdb,
    fileSystemId: number,
    awspTagDefinitions: AwspTagDefinition[],
  ): Promise<void> {
    const tagDataBuilder = new TagDataBuilder(this.idGenerator, this.logger);
    const instanceToDefinitionMap =
      this.buildInstanceToDefinitionMap(spfModules);

    // STEP 1: Process tag data with key-values (MTKT/MTLU/MTDE/MTDO)
    const tagKvData = await tagDataBuilder.buildTagDataByModule(
      parsedAcdb,
      this.foreignKeyMapper,
      fileSystemId,
      awspTagDefinitions,
      instanceToDefinitionMap,
    );
    this.attachTagDataToModules(spfModules, tagKvData, false);

    // STEP 2: Process tagged module associations (TMLU/TMDE - no KV data)
    const taggedModuleData =
      await tagDataBuilder.buildTagDataFromTaggedModuleMap(
        parsedAcdb,
        this.foreignKeyMapper,
        fileSystemId,
      );
    this.attachTagDataToModules(spfModules, taggedModuleData, true);
  }

  /**
   * Log successful tag data attachment
   */
  private logTagDataSuccess(moduleCount: number): void {
    this.logger?.logInfo({
      eventName: 'tag_data_attached',
      description: `Attached tag data to ${moduleCount} SPF modules`,
      component: 'SpfModuleBuilder',
      tag: 'tag-attachment',
    });
  }

  /**
   * Log tag data attachment failure
   */
  private logTagDataFailure(error: unknown): void {
    this.logger?.logWarn({
      eventName: 'tag_attachment_failed',
      description: `Failed to attach tag data: ${error instanceof Error ? error.message : 'Unknown error'}`,
      component: 'SpfModuleBuilder',
      tag: 'tag-attachment',
    });
  }

  /**
   * Build instance-to-definition map from SpfModule array
   */
  private buildInstanceToDefinitionMap(
    spfModules: SpfModule[],
  ): Map<NaturalId, SystemId> {
    const map = new Map<NaturalId, SystemId>();
    for (const spfModule of spfModules) {
      map.set(
        asNaturalId(spfModule.naturalId),
        asSystemId(spfModule.definitionSystemId),
      );
    }
    return map;
  }

  /**
   * Attach tag data to modules with optional duplicate checking
   */
  private attachTagDataToModules(
    spfModules: SpfModule[],
    tagDataByModule: Map<number, TagData[]>,
    checkDuplicates: boolean,
  ): void {
    for (const spfModule of spfModules) {
      const moduleTags = tagDataByModule.get(spfModule.systemId);
      if (moduleTags) {
        for (const tagData of moduleTags) {
          if (
            !checkDuplicates ||
            !spfModule.hasTag(tagData.tagDefinitionSystemId)
          ) {
            spfModule.addTagData(tagData);
          }
        }
      }
    }
  }

  /**
   * Convert SPF module infos sequentially in the main thread
   * Creates objects with systemId = 0 and fileSystemId set (to be assigned later)
   */
  private convertSpfModuleInfos(
    spfModuleInfos: SpfModuleInfo[],
    fileSystemId: number,
    portStrategy: ModulePortStrategy,
    modulePropertyConfigs: ModulePropertyConfig[],
    spfModuleDefinitions: AwspSpfModuleDefinition[],
    containerProcessorMap: Map<number, number>,
    activeControlPortInfo: ActiveControlPortInfo,
  ): SpfModuleBuildResult {
    const spfModules: SpfModule[] = [];
    const issues: LegacyIssue[] = [];
    const uploadIssueFacts: IssueFact[] = [];

    for (const moduleInfo of spfModuleInfos) {
      const result = this.processModuleInfo(
        moduleInfo,
        fileSystemId,
        portStrategy,
        modulePropertyConfigs,
        spfModuleDefinitions,
        containerProcessorMap,
        activeControlPortInfo,
      );
      spfModules.push(...result.modules);
      issues.push(...result.issues);
      uploadIssueFacts.push(...result.uploadIssueFacts);
    }

    return {
      entities: spfModules,
      issues,
      uploadIssueFacts,
    };
  }

  /**
   * Process all module instances within a module info. A module instance
   * whose module definition cannot be found in the AWSP, or not for the
   * processor of its container, adds one ARC-MOD-001 fact and is skipped.
   * Other conversion errors add an ERR_2004 general issue.
   */
  private processModuleInfo(
    moduleInfo: SpfModuleInfo,
    fileSystemId: number,
    portStrategy: ModulePortStrategy,
    modulePropertyConfigs: ModulePropertyConfig[],
    spfModuleDefinitions: AwspSpfModuleDefinition[],
    containerProcessorMap: Map<number, number>,
    activeControlPortInfo: ActiveControlPortInfo,
  ): {
    modules: SpfModule[];
    issues: LegacyIssue[];
    uploadIssueFacts: IssueFact[];
  } {
    const modules: SpfModule[] = [];
    const issues: LegacyIssue[] = [];
    const uploadIssueFacts: IssueFact[] = [];

    for (const moduleInstance of moduleInfo.spfModules) {
      try {
        const modulePropertyConfig = modulePropertyConfigs.find(
          config => config.spfModuleInstanceId === moduleInstance.instanceId,
        );

        const moduleDefinition = spfModuleDefinitions.find(
          def => def.id === moduleInstance.moduleId,
        );

        // ARC-MOD-001: the definition must be in the AWSP and mapped for the
        // container's processor. Definitions are grouped by processor, so
        // without one the definition cannot be looked up; that case keeps the
        // ERR_2004 path below.
        const processorId = containerProcessorMap.get(moduleInfo.containerId);
        if (
          processorId !== undefined &&
          (!moduleDefinition ||
            !this.foreignKeyMapper.getModuleDefinitionSystemId(
              asNaturalId(processorId),
              asNaturalId(moduleInstance.moduleId),
            ))
        ) {
          uploadIssueFacts.push(
            newModuleDefinitionNotFoundIssue(moduleInstance, processorId),
          );
          this.logger?.logWarn({
            eventName: 'spf_module_definition_not_found',
            description: `Module instance ${BinaryUtils.toHexString(moduleInstance.instanceId)} not loaded: module definition ${BinaryUtils.toHexString(moduleInstance.moduleId)} not found for processor ${BinaryUtils.toHexString(processorId)}`,
            component: 'SpfModuleBuilder',
            tag: 'spf-module-building',
          });
          continue;
        }

        if (!moduleDefinition) {
          throw new Error(
            `Module definition not found for ID: ${moduleInstance.moduleId}`,
          );
        }

        if (!modulePropertyConfig) {
          throw new Error(
            `Module property config not found for instance ID: ${moduleInstance.instanceId}`,
          );
        }

        const spfModule = this.convertSpfModuleInstance(
          moduleInstance,
          moduleInfo,
          fileSystemId,
          portStrategy,
          containerProcessorMap,
          moduleDefinition,
          activeControlPortInfo,
          modulePropertyConfig,
        );
        modules.push(spfModule);
      } catch (error) {
        const errorMessage =
          error instanceof Error ? error.message : 'Unknown error';
        const issue = this.convertToEntityBuildIssue(
          errorMessage,
          moduleInstance.instanceId,
        );
        issues.push(issue);
        this.logConversionError(moduleInstance.instanceId, error);
      }
    }

    return {modules, issues, uploadIssueFacts};
  }

  private logConversionError(instanceId: number, error: unknown): void {
    this.logger?.logWarn({
      eventName: 'spf_module_conversion_failed',
      description: `Failed to convert module instance ${instanceId}: ${error instanceof Error ? error.message : 'Unknown error'}`,
      component: 'SpfModuleBuilder',
      tag: 'spf-module-building',
    });
  }

  private convertToEntityBuildIssue(
    errorMessage: string,
    instanceId?: number,
  ): LegacyIssue {
    return {
      code: ERROR_CODES.INVALID_ENTITY_DATA,
      message: errorMessage,
      severity: IssueSeverity.Error,
      impactedEntity: {
        entityType: ENTITY_TYPE.SpfModule,
        systemId: instanceId ?? 0,
      },
    };
  }

  /**
   * Convert single ModuleInstance to SpfModule entity
   */
  private convertSpfModuleInstance(
    moduleInstance: SpfModuleInstance,
    moduleInfo: SpfModuleInfo,
    fileSystemId: number,
    portStrategy: ModulePortStrategy,
    containerProcessorMap: Map<number, number>,
    moduleDefinition: AwspSpfModuleDefinition,
    activeControlPortInfo: ActiveControlPortInfo,
    modulePropertyConfig: ModulePropertyConfig,
  ): SpfModule {
    // Get foreign key mappings
    const subgraphSystemId = this.getSubgraphSystemId(moduleInfo.subgraphId);
    const containerSystemId = this.getContainerSystemId(moduleInfo.containerId);

    // Get processor ID from container-processor map
    const processorId = containerProcessorMap?.get(moduleInfo.containerId);
    if (processorId === undefined) {
      throw new Error(
        `No processor ID found for container ${moduleInfo.containerId}`,
      );
    }

    const definitionSystemId = this.getDefinitionSystemId(
      processorId,
      moduleInstance.moduleId,
    );

    // Module property config is available but not currently used in this conversion
    // It will be utilized when we implement property-based port configuration
    if (modulePropertyConfig) {
      // Intentionally empty - reserved for future property-based configuration
    }

    // Create data ports using module property config, definition, and port strategy
    const dataPorts = this.createDataPortsFromProperties(
      portStrategy,
      modulePropertyConfig,
      moduleDefinition,
    );

    // Create control ports using module definition and active port info
    const controlPorts = this.createControlPortsFromProperties(
      moduleInstance.instanceId,
      moduleDefinition,
      activeControlPortInfo,
    );

    // Create SpfModule entity
    return new SpfModule({
      systemId: 0, // Will be generated during insertion
      naturalId: moduleInstance.instanceId,
      definitionSystemId,
      containerSystemId,
      subgraphSystemId,
      fileSystemId,
      dataPorts,
      controlPorts,
    });
  }

  /**
   * Get subgraph systemId from foreign key mapper
   */
  private getSubgraphSystemId(subgraphId: number): number {
    const systemId = this.foreignKeyMapper.getSubgraphSystemId?.(
      asNaturalId(subgraphId),
    );
    if (!systemId) {
      throw new Error(
        `No subgraph systemId mapping found for subgraphId ${subgraphId}`,
      );
    }
    return systemId;
  }

  /**
   * Get container systemId from foreign key mapper
   */
  private getContainerSystemId(containerId: number): number {
    const systemId = this.foreignKeyMapper.getContainerSystemId?.(
      asNaturalId(containerId),
    );
    if (!systemId) {
      throw new Error(
        `No container systemId mapping found for containerId ${containerId}`,
      );
    }
    return systemId;
  }

  /**
   * Get definition systemId from foreign key mapper
   */
  private getDefinitionSystemId(procId: number, moduleId: number): number {
    const systemId = this.foreignKeyMapper.getModuleDefinitionSystemId?.(
      asNaturalId(procId),
      asNaturalId(moduleId),
    );
    if (!systemId) {
      throw new Error(
        `No module definition systemId mapping found for moduleId ${moduleId}`,
      );
    }
    return systemId;
  }

  /**
   * Calculate port ID based on the port strategy.
   * @param baseIndex - The base index for the port (0-based)
   * @param isInput - Whether this is an input port
   * @param portStrategy - The port strategy to use
   * @returns The calculated port ID
   */
  private calculatePortId(
    baseIndex: number,
    isInput: boolean,
    portStrategy: ModulePortStrategy,
  ): number {
    switch (portStrategy) {
      case MODULE_PORT_STRATEGIES.INPUT_EVEN_OUTPUT_ODD:
        // Input ports: 2, 4, 6, 8... (even numbers)
        // Output ports: 1, 3, 5, 7... (odd numbers)
        return isInput ? baseIndex * 2 + 2 : baseIndex * 2 + 1;

      case MODULE_PORT_STRATEGIES.SEQUENTIAL:
        // Both input and output ports: 1, 2, 3, 4... (sequential)
        return baseIndex + 1;

      default:
        // Default to INPUT_EVEN_OUTPUT_ODD if unknown strategy
        return isInput ? baseIndex * 2 + 2 : baseIndex * 2 + 1;
    }
  }

  /**
   * Helper method to create static data ports from port definitions.
   * @param ports - Array of static port definitions
   * @param portIoType - The IO type (Input or Output)
   * @returns Array of DataPort entities
   */
  private createStaticPorts(
    ports: Array<{id: number; name?: string}>,
    portIoType: PortIoType,
  ): DataPort[] {
    return ports.map(
      staticPort =>
        new DataPort({
          systemId: 0,
          naturalId: staticPort.id,
          portIoType,
          isStatic: true,
          name:
            staticPort.name ||
            `${portIoType === PORT_IO_TYPE.Input ? 'Input' : 'Output'}_${staticPort.id}`,
        }),
    );
  }

  /**
   * Helper method to create dynamic data ports with strategy-based port IDs.
   * @param count - Number of dynamic ports to create
   * @param startIndex - Starting index for port ID calculation
   * @param isInput - Whether these are input ports
   * @param portStrategy - The port strategy to use for ID calculation
   * @returns Array of DataPort entities
   */
  private createDynamicPorts(
    count: number,
    startIndex: number,
    isInput: boolean,
    portStrategy: ModulePortStrategy,
  ): DataPort[] {
    const ports: DataPort[] = [];
    const portIoType = isInput ? PORT_IO_TYPE.Input : PORT_IO_TYPE.Output;
    const portTypeLabel = isInput ? 'Input' : 'Output';

    for (let i = 0; i < count; i++) {
      const baseIndex = startIndex + i;
      const portId = this.calculatePortId(baseIndex, isInput, portStrategy);
      ports.push(
        new DataPort({
          systemId: 0,
          naturalId: portId,
          portIoType,
          isStatic: false,
          name: `${portTypeLabel}_${portId}`,
        }),
      );
    }

    return ports;
  }

  /**
   * Create data ports from module properties and definition.
   * Static ports are created from the module definition, dynamic ports from the property config.
   * Port IDs are calculated based on the port strategy.
   */
  private createDataPortsFromProperties(
    portStrategy: ModulePortStrategy,
    modulePropertyConfig?: ModulePropertyConfig,
    moduleDefinition?: AwspSpfModuleDefinition,
  ): DataPort[] {
    if (!modulePropertyConfig) {
      return [];
    }

    const portInfo = modulePropertyConfig.getPortInfo();

    if (!portInfo) {
      return [];
    }

    // Get static ports from module definition, capped to portInfo limits.
    // portInfo.maxInputPorts is the actual active port count from the ACDB — the
    // module definition may define more static ports than an instance uses.
    const allStaticInputPorts = moduleDefinition?.inputPort?.ports ?? [];
    const allStaticOutputPorts = moduleDefinition?.outputPort?.ports ?? [];
    const staticInputPorts = allStaticInputPorts.slice(
      0,
      portInfo.maxInputPorts,
    );
    const staticOutputPorts = allStaticOutputPorts.slice(
      0,
      portInfo.maxOutputPorts,
    );

    // Calculate dynamic port counts (always >= 0 after capping)
    const dynamicInputPortCount =
      portInfo.maxInputPorts - staticInputPorts.length;
    const dynamicOutputPortCount =
      portInfo.maxOutputPorts - staticOutputPorts.length;

    // Create all ports using helper methods
    return [
      ...this.createStaticPorts(staticInputPorts, PORT_IO_TYPE.Input),
      ...this.createDynamicPorts(
        dynamicInputPortCount,
        staticInputPorts.length,
        true,
        portStrategy,
      ),
      ...this.createStaticPorts(staticOutputPorts, PORT_IO_TYPE.Output),
      ...this.createDynamicPorts(
        dynamicOutputPortCount,
        staticOutputPorts.length,
        false,
        portStrategy,
      ),
    ];
  }

  /**
   * Create control ports from module properties and definition.
   * Creates the union of:
   * 1. Static ports from module definition
   * 2. Active ports from control links
   * Deduplicates automatically using a Set to track created port IDs.
   */
  private createControlPortsFromProperties(
    instanceId: number,
    moduleDefinition?: AwspSpfModuleDefinition,
    activeControlPortInfo?: ActiveControlPortInfo,
  ): ControlPort[] {
    if (!moduleDefinition?.controlPort) {
      return [];
    }

    const controlPort = moduleDefinition.controlPort;
    const createdPortIds = new Set<number>();
    const controlPorts: ControlPort[] = [];

    // STEP 1: Create static control ports from definition
    this.addStaticControlPorts(controlPort, controlPorts, createdPortIds);

    // STEP 2: Add ports from active control links (union operation)
    this.addActiveControlPorts(
      instanceId,
      controlPort,
      activeControlPortInfo,
      controlPorts,
      createdPortIds,
    );

    return controlPorts;
  }

  /**
   * Add static control ports from module definition
   */
  private addStaticControlPorts(
    controlPort: AwspSpfModuleDefinition['controlPort'],
    controlPorts: ControlPort[],
    createdPortIds: Set<number>,
  ): void {
    if (!controlPort?.staticPorts) {
      return;
    }

    for (const staticPort of controlPort.staticPorts) {
      const intentSystemIds =
        staticPort.intents?.map(intent => intent.id) ?? [];

      controlPorts.push(
        new ControlPort({
          systemId: 0,
          naturalId: staticPort.id,
          isStatic: true,
          nodeSystemId: 0,
          name: staticPort.name || `ControlPort_${staticPort.id}`,
          intentSystemIds,
        }),
      );
      createdPortIds.add(staticPort.id);
    }
  }

  /**
   * Add active control ports from control links
   */
  private addActiveControlPorts(
    instanceId: number,
    controlPort: AwspSpfModuleDefinition['controlPort'],
    activeControlPortInfo: ActiveControlPortInfo | undefined,
    controlPorts: ControlPort[],
    createdPortIds: Set<number>,
  ): void {
    if (!activeControlPortInfo) {
      return;
    }

    const activePortIds =
      activeControlPortInfo.activePortIdsPerModule.get(instanceId);

    if (!activePortIds || activePortIds.size === 0) {
      return;
    }

    const dynamicIntentSystemIds = controlPort?.dynamicIntents
      ? controlPort.dynamicIntents.map(intent => intent.id)
      : [];

    for (const portId of activePortIds) {
      // Skip if already created from static ports (union deduplication)
      if (createdPortIds.has(portId)) {
        continue;
      }

      controlPorts.push(
        new ControlPort({
          systemId: 0,
          naturalId: portId,
          isStatic: false,
          nodeSystemId: 0,
          name: `ControlPort_0x${portId.toString(16)}`,
          intentSystemIds: dynamicIntentSystemIds,
        }),
      );
      createdPortIds.add(portId);
    }
  }
}

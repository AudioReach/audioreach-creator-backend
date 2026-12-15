/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {
  PORT_IO_TYPE,
  type PortIoType,
} from '../../../../domain/entities/common/enums/port-io-type.js';
import type {
  EntityIdentityMap,
  EntityRef,
  LinkEndpoint,
} from '../../../../domain/identity/entity-identity.js';
import {ENTITY_TYPE} from '../../../../shared/entity-type.js';
import type {
  NaturalId,
  SystemId,
} from '../../../../shared/types/branded-ids.js';

/**
 * Mapper for managing foreign key mappings returned from bulk insertion operations.
 * Maintains mappings between natural keys (keyId, valueId) and generated systemIds.
 * Values are dependent on their parent keys: Map<keyId, Map<valueId, systemId>>
 */
export class ForeignKeyMapper {
  private keyDefinitionMappings = new Map<NaturalId, SystemId>();
  private valueDefinitionMappings = new Map<
    SystemId,
    Map<NaturalId, SystemId>
  >();
  private subgraphMappings = new Map<NaturalId, SystemId>();
  private containerMappings = new Map<NaturalId, SystemId>();
  private moduleDefinitionMappings = new Map<
    NaturalId,
    Map<NaturalId, SystemId>
  >();
  private paramDefinitionMappingsByModuleId = new Map<
    SystemId,
    Map<NaturalId, SystemId>
  >();
  private driverModuleDefinitionMappings = new Map<NaturalId, SystemId>();
  private driverParamDefinitionMappingsByModuleId = new Map<
    SystemId,
    Map<NaturalId, SystemId>
  >();
  private vcpmModuleDefinitionMappings = new Map<NaturalId, SystemId>();
  private vcpmParamDefinitionMappingsByModuleId = new Map<
    SystemId,
    Map<NaturalId, SystemId>
  >();
  private driverModuleMappings = new Map<NaturalId, SystemId>();
  private processorDefinitionMappings = new Map<NaturalId, SystemId>();
  private propertyDefinitionMap = new Map<NaturalId, SystemId>();
  private containerTypeMappings = new Map<NaturalId, SystemId>();
  private spfModuleMappings = new Map<NaturalId, SystemId>();
  /** Identity (alias, definition name, instance ID) of each mapped module instance, for issue refs (design §5.8). */
  private spfModuleIdentities = new Map<
    NaturalId,
    EntityIdentityMap['SpfModule']
  >();
  private subsystemMappings = new Map<NaturalId, SystemId>();
  private moduleInstanceSubgraphMappings = new Map<NaturalId, SystemId>();
  private moduleInstanceToDefinitionMappings = new Map<SystemId, SystemId>();
  private moduleInputPortMappings = new Map<
    SystemId,
    Map<NaturalId, SystemId>
  >();
  private moduleOutputPortMappings = new Map<
    SystemId,
    Map<NaturalId, SystemId>
  >();
  private moduleControlPortMappings = new Map<
    SystemId,
    Map<NaturalId, SystemId>
  >();
  /** Name of each mapped data or control port, by port systemId, for issue refs (design §5.8). */
  private portNames = new Map<SystemId, string | null>();
  private dataLinkMappings = new Map<string, SystemId>();
  private controlLinkMappings = new Map<string, SystemId>();
  private tagDefinitionMappings = new Map<NaturalId, SystemId>();

  constructor() {}

  /**
   * Add a single key definition mapping
   */
  addKeyDefinitionMapping(keyId: NaturalId, systemId: SystemId): void {
    if (this.keyDefinitionMappings.has(keyId)) {
      throw new Error(
        `Key definition ${keyId} already mapped to systemId ${this.keyDefinitionMappings.get(keyId)}`,
      );
    }
    this.keyDefinitionMappings.set(keyId, systemId);
  }

  /**
   * Add a single value definition mapping
   */
  addValueDefinitionMapping(
    keyId: NaturalId,
    valueId: NaturalId,
    systemId: SystemId,
  ): void {
    const keySystemId = this.getKeySystemId(keyId);
    if (!keySystemId) {
      throw new Error(`Cannot add value mapping: key ${keyId} not found`);
    }

    let valueMap = this.valueDefinitionMappings.get(keySystemId);
    if (!valueMap) {
      valueMap = new Map<NaturalId, SystemId>();
      this.valueDefinitionMappings.set(keySystemId, valueMap);
    }

    if (valueMap.has(valueId)) {
      throw new Error(
        `Value ${valueId} already mapped for key ${keyId} (keySystemId: ${keySystemId})`,
      );
    }

    valueMap.set(valueId, systemId);
  }

  /*
   // Store key definition mappings from bulk insertion result

  setKeyDefinitionMappings(result: BulkKeyDefinitionInsertResult): void {
    let keyMappingsCount = 0;
    let valueMappingsCount = 0;

    // Process key definition mappings
    for (const keyResult of result.results) {
      if (keyResult.success && keyResult.keyDefinitionIdMapping) {
        const keyId = keyResult.keyDefinitionIdMapping.naturalId;
        const keySystemId = keyResult.keyDefinitionIdMapping.systemId;

        this.keyDefinitionMappings.set(keyId, keySystemId);
        keyMappingsCount++;

        // Process value definition mappings for this key
        if (keyResult.childMappings?.valueDefinitions) {
          const valueMap = new Map<number, number>();

          for (const valueMapping of keyResult.childMappings.valueDefinitions) {
            valueMap.set(valueMapping.naturalId, valueMapping.systemId);
            valueMappingsCount++;
          }

          // Store value mappings under the key's systemId
          this.valueDefinitionMappings.set(keySystemId, valueMap);
        }
      }
    }

    this.logger?.logInfo({
      msg: `Stored foreign key mappings: ${keyMappingsCount} keys, ${valueMappingsCount} values`,
      component: 'ForeignKeyMapper',
      tag: 'foreign-key-mapping',
    });
  }*/

  /**
   * Get systemId for a given keyId
   */
  getKeySystemId(keyId: NaturalId): SystemId | undefined {
    return this.keyDefinitionMappings.get(keyId);
  }

  /**
   * Get systemId for a given valueId within the context of a keyId
   */
  getValueSystemId(keyId: NaturalId, valueId: NaturalId): SystemId | undefined {
    const keySystemId = this.getKeySystemId(keyId);
    if (!keySystemId) {
      return undefined;
    }

    const valueMap = this.valueDefinitionMappings.get(keySystemId);
    return valueMap?.get(valueId);
  }

  /**
   * Check if a keyId has a mapping
   */
  hasKeyMapping(keyId: NaturalId): boolean {
    return this.keyDefinitionMappings.has(keyId);
  }

  /**
   * Check if a valueId has a mapping within the context of a keyId
   */
  hasValueMapping(keyId: NaturalId, valueId: NaturalId): boolean {
    const keySystemId = this.getKeySystemId(keyId);
    if (!keySystemId) {
      return false;
    }

    const valueMap = this.valueDefinitionMappings.get(keySystemId);
    return valueMap?.has(valueId) ?? false;
  }

  /**
   * Get all key mappings
   */
  getAllKeyMappings(): Map<NaturalId, SystemId> {
    return new Map(this.keyDefinitionMappings);
  }

  /**
   * Get all value mappings for a specific key
   */
  getValueMappingsForKey(
    keyId: NaturalId,
  ): Map<NaturalId, SystemId> | undefined {
    const keySystemId = this.getKeySystemId(keyId);
    if (!keySystemId) {
      return undefined;
    }

    const valueMap = this.valueDefinitionMappings.get(keySystemId);
    return valueMap ? new Map(valueMap) : undefined;
  }

  /**
   * Add a single subgraph mapping
   */
  addSubgraphMapping(subgraphNaturalId: NaturalId, systemId: SystemId): void {
    if (this.subgraphMappings.has(subgraphNaturalId)) {
      throw new Error(
        `Subgraph ${subgraphNaturalId} already mapped to systemId ${this.subgraphMappings.get(subgraphNaturalId)}`,
      );
    }
    this.subgraphMappings.set(subgraphNaturalId, systemId);
  }

  /**
   * Get systemId for a given subgraphNaturalId
   */
  getSubgraphSystemId(subgraphNaturalId: NaturalId): SystemId | undefined {
    return this.subgraphMappings.get(subgraphNaturalId);
  }

  /**
   * Add a single container mapping
   */
  addContainerMapping(containerNaturalId: NaturalId, systemId: SystemId): void {
    if (this.containerMappings.has(containerNaturalId)) {
      throw new Error(
        `Container ${containerNaturalId} already mapped to systemId ${this.containerMappings.get(containerNaturalId)}`,
      );
    }
    this.containerMappings.set(containerNaturalId, systemId);
  }

  /**
   * Get systemId for a given containerNaturalId
   */
  getContainerSystemId(containerNaturalId: NaturalId): SystemId | undefined {
    return this.containerMappings.get(containerNaturalId);
  }

  /**
   * Add a single processor definition mapping
   */
  addProcessorDefinitionMapping(
    processorDefinitionNaturalId: NaturalId,
    systemId: SystemId,
  ): void {
    if (this.processorDefinitionMappings.has(processorDefinitionNaturalId)) {
      throw new Error(
        `Processor definition ${processorDefinitionNaturalId} already mapped to systemId ${this.processorDefinitionMappings.get(processorDefinitionNaturalId)}`,
      );
    }
    this.processorDefinitionMappings.set(
      processorDefinitionNaturalId,
      systemId,
    );
  }

  /**
   * Get systemId for a given processorDefinitionNaturalId
   */
  getProcessorDefinitionSystemId(
    processorDefinitionNaturalId: NaturalId,
  ): SystemId | undefined {
    return this.processorDefinitionMappings.get(processorDefinitionNaturalId);
  }

  /**
   * Add a single container type mapping
   */
  addContainerTypeMapping(
    containerTypeValue: NaturalId,
    systemId: SystemId,
  ): void {
    if (this.containerTypeMappings.has(containerTypeValue)) {
      throw new Error(
        `Container type ${containerTypeValue} already mapped to systemId ${this.containerTypeMappings.get(containerTypeValue)}`,
      );
    }
    this.containerTypeMappings.set(containerTypeValue, systemId);
  }

  /**
   * Get systemId for a given container type value
   */
  getContainerTypeSystemId(
    containerTypeValue: NaturalId,
  ): SystemId | undefined {
    return this.containerTypeMappings.get(containerTypeValue);
  }

  /**
   * Add a mapping for a subgraph property definition
   */
  addSubgraphPropertyDefinitionMapping(
    naturalId: NaturalId,
    systemId: SystemId,
  ): void {
    if (this.propertyDefinitionMap.has(naturalId)) {
      throw new Error(
        `Subgraph property definition ${naturalId} already mapped to systemId ${this.propertyDefinitionMap.get(naturalId)}`,
      );
    }
    this.propertyDefinitionMap.set(naturalId, systemId);
  }

  /**
   * Get systemId for a given subgraph property definition ID
   */
  getSubgraphPropertyDefinitionSystemId(
    propertyNaturalId: NaturalId,
  ): SystemId | undefined {
    return this.propertyDefinitionMap.get(propertyNaturalId);
  }

  /**
   * Add a mapping for a container property definition
   */
  addContainerPropertyDefinitionMapping(
    naturalId: NaturalId,
    systemId: SystemId,
  ): void {
    // Container property definitions use the same map as subgraph properties
    // since they share the same property_id space
    if (this.propertyDefinitionMap.has(naturalId)) {
      throw new Error(
        `Container property definition ${naturalId} already mapped to systemId ${this.propertyDefinitionMap.get(naturalId)}`,
      );
    }
    this.propertyDefinitionMap.set(naturalId, systemId);
  }

  /**
   * Get systemId for a given container property definition ID
   */
  getContainerPropertyDefinitionSystemId(
    propertyNaturalId: NaturalId,
  ): SystemId | undefined {
    return this.propertyDefinitionMap.get(propertyNaturalId);
  }

  /**
   * Add a module definition mapping for a single processor.
   * Each (processorId, moduleDefId) pair maps to a unique systemId.
   */
  addModuleDefinitionMapping(
    processorId: NaturalId,
    moduleDefId: NaturalId,
    systemId: SystemId,
  ): void {
    if (!this.moduleDefinitionMappings.has(processorId)) {
      this.moduleDefinitionMappings.set(processorId, new Map());
    }

    const processorMap = this.moduleDefinitionMappings.get(processorId)!;

    if (processorMap.has(moduleDefId)) {
      throw new Error(
        `Module definition ${moduleDefId} already mapped for processor ${processorId}`,
      );
    }

    processorMap.set(moduleDefId, systemId);
  }

  /**
   * Get systemId for a module definition within a processor context
   */
  getModuleDefinitionSystemId(
    processorId: NaturalId,
    moduleDefId: NaturalId,
  ): SystemId | undefined {
    const processorMap = this.moduleDefinitionMappings.get(processorId);
    return processorMap?.get(moduleDefId);
  }

  /**
   * Get all module definitions for a specific processor
   */
  getModuleDefinitionsForProcessor(
    processorId: NaturalId,
  ): Map<NaturalId, SystemId> | undefined {
    const processorMap = this.moduleDefinitionMappings.get(processorId);
    return processorMap ? new Map(processorMap) : undefined;
  }

  /**
   * Check if a module definition exists for a processor
   */
  hasModuleDefinitionMapping(
    processorId: NaturalId,
    moduleDefId: NaturalId,
  ): boolean {
    return (
      this.moduleDefinitionMappings.get(processorId)?.has(moduleDefId) ?? false
    );
  }

  /**
   * Add param definition mapping for a module
   */
  addParamDefinitionMapping(
    moduleDefinitionId: SystemId,
    paramNaturalId: NaturalId,
    systemId: SystemId,
  ): void {
    if (!this.paramDefinitionMappingsByModuleId.has(moduleDefinitionId)) {
      this.paramDefinitionMappingsByModuleId.set(moduleDefinitionId, new Map());
    }

    const moduleParams =
      this.paramDefinitionMappingsByModuleId.get(moduleDefinitionId)!;

    if (moduleParams.has(paramNaturalId)) {
      throw new Error(
        `Param ${paramNaturalId} already mapped for module ${moduleDefinitionId}`,
      );
    }

    moduleParams.set(paramNaturalId, systemId);
  }

  /**
   * Get param definition systemId
   */
  getParamDefinitionSystemId(
    moduleDefinitionId: SystemId,
    paramNaturalId: NaturalId,
  ): SystemId | undefined {
    return this.paramDefinitionMappingsByModuleId
      .get(moduleDefinitionId)
      ?.get(paramNaturalId);
  }

  /**
   * Get all param systemIds for a module
   */
  getModuleParamSystemIds(moduleDefinitionId: SystemId): SystemId[] {
    const moduleParams =
      this.paramDefinitionMappingsByModuleId.get(moduleDefinitionId);
    return moduleParams ? [...moduleParams.values()] : [];
  }

  /**
   * Add a single driver module definition mapping
   */
  addDriverModuleDefinitionMapping(
    moduleDefinitionNaturalId: NaturalId,
    systemId: SystemId,
  ): void {
    if (this.driverModuleDefinitionMappings.has(moduleDefinitionNaturalId)) {
      throw new Error(
        `Driver module definition ${moduleDefinitionNaturalId} already mapped to systemId ${this.driverModuleDefinitionMappings.get(moduleDefinitionNaturalId)}`,
      );
    }
    this.driverModuleDefinitionMappings.set(
      moduleDefinitionNaturalId,
      systemId,
    );
  }

  /**
   * Get systemId for a given driver module definition ID
   */
  getDriverModuleDefinitionSystemId(
    moduleDefinitionNaturalId: NaturalId,
  ): SystemId | undefined {
    return this.driverModuleDefinitionMappings.get(moduleDefinitionNaturalId);
  }

  /**
   * Add param definition mapping for a driver module
   */
  addDriverParamDefinitionMapping(
    driverModuleDefinitionId: SystemId,
    paramNaturalId: NaturalId,
    systemId: SystemId,
  ): void {
    if (
      !this.driverParamDefinitionMappingsByModuleId.has(
        driverModuleDefinitionId,
      )
    ) {
      this.driverParamDefinitionMappingsByModuleId.set(
        driverModuleDefinitionId,
        new Map(),
      );
    }

    const moduleParams = this.driverParamDefinitionMappingsByModuleId.get(
      driverModuleDefinitionId,
    )!;

    if (moduleParams.has(paramNaturalId)) {
      throw new Error(
        `Driver param ${paramNaturalId} already mapped for module ${driverModuleDefinitionId}`,
      );
    }

    moduleParams.set(paramNaturalId, systemId);
  }

  /**
   * Get driver param definition systemId
   */
  getDriverParamDefinitionSystemId(
    driverModuleDefinitionId: SystemId,
    paramNaturalId: NaturalId,
  ): SystemId | undefined {
    return this.driverParamDefinitionMappingsByModuleId
      .get(driverModuleDefinitionId)
      ?.get(paramNaturalId);
  }

  /**
   * Add a VCPM module definition mapping
   */
  addVcpmModuleDefinitionMapping(
    moduleDefinitionNaturalId: NaturalId,
    systemId: SystemId,
  ): void {
    if (this.vcpmModuleDefinitionMappings.has(moduleDefinitionNaturalId)) {
      throw new Error(
        `VCPM module definition ${moduleDefinitionNaturalId} already mapped to systemId ${this.vcpmModuleDefinitionMappings.get(moduleDefinitionNaturalId)}`,
      );
    }
    this.vcpmModuleDefinitionMappings.set(moduleDefinitionNaturalId, systemId);
  }

  /**
   * Get systemId for a given VCPM module definition ID
   */
  getVcpmModuleDefinitionSystemId(
    moduleDefinitionNaturalId: NaturalId,
  ): SystemId | undefined {
    return this.vcpmModuleDefinitionMappings.get(moduleDefinitionNaturalId);
  }

  /**
   * Add param definition mapping for a VCPM module
   */
  addVcpmParamDefinitionMapping(
    vcpmModuleDefinitionId: SystemId,
    paramNaturalId: NaturalId,
    systemId: SystemId,
  ): void {
    if (
      !this.vcpmParamDefinitionMappingsByModuleId.has(vcpmModuleDefinitionId)
    ) {
      this.vcpmParamDefinitionMappingsByModuleId.set(
        vcpmModuleDefinitionId,
        new Map(),
      );
    }

    const moduleParams = this.vcpmParamDefinitionMappingsByModuleId.get(
      vcpmModuleDefinitionId,
    )!;

    if (moduleParams.has(paramNaturalId)) {
      throw new Error(
        `VCPM param ${paramNaturalId} already mapped for module ${vcpmModuleDefinitionId}`,
      );
    }

    moduleParams.set(paramNaturalId, systemId);
  }

  /**
   * Get VCPM param definition systemId
   */
  getVcpmParamDefinitionSystemId(
    vcpmModuleDefinitionId: SystemId,
    paramNaturalId: NaturalId,
  ): SystemId | undefined {
    return this.vcpmParamDefinitionMappingsByModuleId
      .get(vcpmModuleDefinitionId)
      ?.get(paramNaturalId);
  }

  /**
   * Add a single driver module mapping
   */
  addDriverModuleMapping(
    moduleDefinitionNaturalId: NaturalId,
    systemId: SystemId,
  ): void {
    if (this.driverModuleMappings.has(moduleDefinitionNaturalId)) {
      throw new Error(
        `Driver module ${moduleDefinitionNaturalId} already mapped to systemId ${this.driverModuleMappings.get(moduleDefinitionNaturalId)}`,
      );
    }
    this.driverModuleMappings.set(moduleDefinitionNaturalId, systemId);
  }

  /**
   * Get systemId for a given driver module (by moduleDefinitionNaturalId)
   */
  getDriverModuleSystemId(
    moduleDefinitionNaturalId: NaturalId,
  ): SystemId | undefined {
    return this.driverModuleMappings.get(moduleDefinitionNaturalId);
  }

  /**
   * Add a single SPF module mapping, with the module's identity. The identity
   * lets upload issues name the module without reading the DB (design §5.8).
   */
  addSpfModuleMapping(
    instanceNaturalId: NaturalId,
    systemId: SystemId,
    identity: EntityIdentityMap['SpfModule'],
  ): void {
    if (this.spfModuleMappings.has(instanceNaturalId)) {
      throw new Error(
        `SPF module ${instanceNaturalId} already mapped to systemId ${this.spfModuleMappings.get(instanceNaturalId)}`,
      );
    }
    this.spfModuleMappings.set(instanceNaturalId, systemId);
    this.spfModuleIdentities.set(instanceNaturalId, identity);
  }

  /**
   * Get systemId for a given module instanceNaturalId
   */
  getSpfModuleSystemId(instanceNaturalId: NaturalId): SystemId | undefined {
    return this.spfModuleMappings.get(instanceNaturalId);
  }

  /**
   * Get the ref of a module instance, with its identity set, or undefined if
   * the instance is not mapped. Used by the link builders to name a module in
   * an upload issue (design §9.1 Step 1, §9.3).
   */
  getSpfModuleRef(
    instanceNaturalId: NaturalId,
  ): EntityRef<'SpfModule'> | undefined {
    const systemId = this.spfModuleMappings.get(instanceNaturalId);
    const identity = this.spfModuleIdentities.get(instanceNaturalId);
    if (systemId === undefined || identity === undefined) {
      return undefined;
    }
    return {entityType: ENTITY_TYPE.SpfModule, systemId, identity};
  }

  addSubsystemMapping(subsystemNaturalId: NaturalId, systemId: SystemId): void {
    if (this.subsystemMappings.has(subsystemNaturalId)) {
      throw new Error(
        `Subsystem ${subsystemNaturalId} already mapped to systemId ${this.subsystemMappings.get(subsystemNaturalId)}`,
      );
    }
    this.subsystemMappings.set(subsystemNaturalId, systemId);
  }

  getSubsystemSystemId(subsystemNaturalId: NaturalId): SystemId | undefined {
    return this.subsystemMappings.get(subsystemNaturalId);
  }

  getModuleInstanceSubgraphEntries(): ReadonlyMap<NaturalId, SystemId> {
    return this.moduleInstanceSubgraphMappings;
  }

  addModuleInstanceSubgraphMapping(
    instanceNaturalId: NaturalId,
    subgraphSystemId: SystemId,
  ): void {
    this.moduleInstanceSubgraphMappings.set(
      instanceNaturalId,
      subgraphSystemId,
    );
  }

  getSubgraphSystemIdForModuleInstance(
    instanceNaturalId: NaturalId,
  ): SystemId | undefined {
    return this.moduleInstanceSubgraphMappings.get(instanceNaturalId);
  }

  /**
   * Add mapping from module instance system ID to module definition system ID
   */
  addModuleInstanceToDefinitionMapping(
    moduleInstanceSystemId: SystemId,
    moduleDefinitionSystemId: SystemId,
  ): void {
    if (this.moduleInstanceToDefinitionMappings.has(moduleInstanceSystemId)) {
      throw new Error(
        `Module instance ${moduleInstanceSystemId} already mapped to definition ${this.moduleInstanceToDefinitionMappings.get(moduleInstanceSystemId)}`,
      );
    }
    this.moduleInstanceToDefinitionMappings.set(
      moduleInstanceSystemId,
      moduleDefinitionSystemId,
    );
  }

  /**
   * Get module definition system ID from module instance system ID
   */
  getModuleDefinitionSystemIdFromInstance(
    moduleInstanceSystemId: SystemId,
  ): SystemId | undefined {
    return this.moduleInstanceToDefinitionMappings.get(moduleInstanceSystemId);
  }

  /**
   * Add a data port mapping for a module, with the port's name. The name lets
   * upload issues name the port without reading the DB (design §5.8).
   */
  addDataPortMapping(
    moduleSystemId: SystemId,
    portNaturalId: NaturalId,
    portSystemId: SystemId,
    portIoType: PortIoType,
    portName: string | null,
  ): void {
    if (portIoType === PORT_IO_TYPE.Input) {
      if (!this.moduleInputPortMappings.has(moduleSystemId)) {
        this.moduleInputPortMappings.set(moduleSystemId, new Map());
      }
      const portMap = this.moduleInputPortMappings.get(moduleSystemId)!;
      if (portMap.has(portNaturalId)) {
        throw new Error(
          `Input port ${portNaturalId} already mapped for module ${moduleSystemId}`,
        );
      }
      portMap.set(portNaturalId, portSystemId);
    } else {
      if (!this.moduleOutputPortMappings.has(moduleSystemId)) {
        this.moduleOutputPortMappings.set(moduleSystemId, new Map());
      }
      const portMap = this.moduleOutputPortMappings.get(moduleSystemId)!;
      if (portMap.has(portNaturalId)) {
        throw new Error(
          `Output port ${portNaturalId} already mapped for module ${moduleSystemId}`,
        );
      }
      portMap.set(portNaturalId, portSystemId);
    }
    this.portNames.set(portSystemId, portName);
  }

  /**
   * Add a control port mapping for a module, with the port's name. The name
   * lets upload issues name the port without reading the DB (design §5.8).
   */
  addControlPortMapping(
    moduleSystemId: SystemId,
    portNaturalId: NaturalId,
    portSystemId: SystemId,
    portName: string | null,
  ): void {
    if (!this.moduleControlPortMappings.has(moduleSystemId)) {
      this.moduleControlPortMappings.set(moduleSystemId, new Map());
    }
    const portMap = this.moduleControlPortMappings.get(moduleSystemId)!;
    if (portMap.has(portNaturalId)) {
      throw new Error(
        `Control port ${portNaturalId} already mapped for module ${moduleSystemId}`,
      );
    }
    portMap.set(portNaturalId, portSystemId);
    this.portNames.set(portSystemId, portName);
  }

  /**
   * Get all input port system IDs for a given module system ID
   */
  getModuleInputPortSystemIds(
    moduleSystemId: SystemId,
  ): Map<NaturalId, SystemId> | undefined {
    const portMap = this.moduleInputPortMappings.get(moduleSystemId);
    return portMap ? new Map(portMap) : undefined;
  }

  /**
   * Get all output port system IDs for a given module system ID
   */
  getModuleOutputPortSystemIds(
    moduleSystemId: SystemId,
  ): Map<NaturalId, SystemId> | undefined {
    const portMap = this.moduleOutputPortMappings.get(moduleSystemId);
    return portMap ? new Map(portMap) : undefined;
  }

  /**
   * Get system ID for a specific input port of a module
   */
  getInputPortSystemId(
    moduleSystemId: SystemId,
    portNaturalId: NaturalId,
  ): SystemId | undefined {
    const portMap = this.moduleInputPortMappings.get(moduleSystemId);
    return portMap?.get(portNaturalId);
  }

  /**
   * Get system ID for a specific output port of a module
   */
  getOutputPortSystemId(
    moduleSystemId: SystemId,
    portNaturalId: NaturalId,
  ): SystemId | undefined {
    const portMap = this.moduleOutputPortMappings.get(moduleSystemId);
    return portMap?.get(portNaturalId);
  }

  /**
   * Get all control port system IDs for a given module system ID
   */
  getModuleControlPortSystemIds(
    moduleSystemId: SystemId,
  ): Map<NaturalId, SystemId> | undefined {
    const portMap = this.moduleControlPortMappings.get(moduleSystemId);
    return portMap ? new Map(portMap) : undefined;
  }

  /**
   * Get system ID for a specific control port of a module
   */
  getControlPortSystemId(
    moduleSystemId: SystemId,
    portNaturalId: NaturalId,
  ): SystemId | undefined {
    const portMap = this.moduleControlPortMappings.get(moduleSystemId);
    return portMap?.get(portNaturalId);
  }

  /**
   * Get the ref of a module instance's output port, the source end of a data
   * link (design §9.1 Step 2). Its identity names the port with its module.
   * Undefined if the module instance or the port is not mapped.
   */
  getSourceDataPortRef(
    instanceNaturalId: NaturalId,
    portNaturalId: NaturalId,
  ): EntityRef<'DataPort'> | undefined {
    const found = this.findPort(
      instanceNaturalId,
      portNaturalId,
      this.moduleOutputPortMappings,
    );
    return found
      ? {
          entityType: ENTITY_TYPE.DataPort,
          systemId: found.portSystemId,
          identity: this.endpointOf(found, portNaturalId),
        }
      : undefined;
  }

  /**
   * Get the ref of a module instance's input port, the destination end of a
   * data link (design §9.1 Step 2). Its identity names the port with its
   * module. Undefined if the module instance or the port is not mapped.
   */
  getDestinationDataPortRef(
    instanceNaturalId: NaturalId,
    portNaturalId: NaturalId,
  ): EntityRef<'DataPort'> | undefined {
    const found = this.findPort(
      instanceNaturalId,
      portNaturalId,
      this.moduleInputPortMappings,
    );
    return found
      ? {
          entityType: ENTITY_TYPE.DataPort,
          systemId: found.portSystemId,
          identity: this.endpointOf(found, portNaturalId),
        }
      : undefined;
  }

  /**
   * Get the ref of a module instance's control port, one end of a control
   * link (design §9.3). Its identity names the port with its module.
   * Undefined if the module instance or the port is not mapped.
   */
  getControlPortRef(
    instanceNaturalId: NaturalId,
    portNaturalId: NaturalId,
  ): EntityRef<'ControlPort'> | undefined {
    const found = this.findPort(
      instanceNaturalId,
      portNaturalId,
      this.moduleControlPortMappings,
    );
    return found
      ? {
          entityType: ENTITY_TYPE.ControlPort,
          systemId: found.portSystemId,
          identity: this.endpointOf(found, portNaturalId),
        }
      : undefined;
  }

  /** The module ref and port systemId of one port, or undefined if either is not mapped. */
  private findPort(
    instanceNaturalId: NaturalId,
    portNaturalId: NaturalId,
    portMappings: Map<SystemId, Map<NaturalId, SystemId>>,
  ): {node: EntityRef<'SpfModule'>; portSystemId: SystemId} | undefined {
    const moduleSystemId = this.spfModuleMappings.get(instanceNaturalId);
    const node = this.getSpfModuleRef(instanceNaturalId);
    if (moduleSystemId === undefined || node === undefined) {
      return undefined;
    }
    const portSystemId = portMappings.get(moduleSystemId)?.get(portNaturalId);
    return portSystemId === undefined ? undefined : {node, portSystemId};
  }

  /** The `LinkEndpoint` identity of a found port: its module and its name and natural ID. */
  private endpointOf(
    found: {node: EntityRef<'SpfModule'>; portSystemId: SystemId},
    portNaturalId: NaturalId,
  ): LinkEndpoint {
    return {
      node: found.node,
      port: {
        name: this.portNames.get(found.portSystemId) ?? null,
        naturalId: portNaturalId,
      },
    };
  }

  /**
   * Add a data link mapping keyed by natural IDs
   */
  addDataLinkMapping(
    sourceInstanceNaturalId: number,
    sourcePortNaturalId: number,
    destinationInstanceNaturalId: number,
    destinationPortNaturalId: number,
    systemId: SystemId,
  ): void {
    this.dataLinkMappings.set(
      this.buildDataLinkKey(
        sourceInstanceNaturalId,
        sourcePortNaturalId,
        destinationInstanceNaturalId,
        destinationPortNaturalId,
      ),
      systemId,
    );
  }

  /**
   * Get systemId for a data link identified by its natural IDs
   */
  getDataLinkSystemId(
    sourceInstanceNaturalId: number,
    sourcePortNaturalId: number,
    destinationInstanceNaturalId: number,
    destinationPortNaturalId: number,
  ): SystemId | undefined {
    return this.dataLinkMappings.get(
      this.buildDataLinkKey(
        sourceInstanceNaturalId,
        sourcePortNaturalId,
        destinationInstanceNaturalId,
        destinationPortNaturalId,
      ),
    );
  }

  private buildDataLinkKey(
    sourceInstanceNaturalId: number,
    sourcePortNaturalId: number,
    destinationInstanceNaturalId: number,
    destinationPortNaturalId: number,
  ): string {
    return `${sourceInstanceNaturalId}:${sourcePortNaturalId}->${destinationInstanceNaturalId}:${destinationPortNaturalId}`;
  }

  /**
   * Get systemId for a given control link natural key
   */
  getControlLinkSystemId(naturalKey: string): SystemId | undefined {
    return this.controlLinkMappings.get(naturalKey);
  }

  /**
   * Add a single tag definition mapping
   */
  addTagDefinitionMapping(tagNaturalId: NaturalId, systemId: SystemId): void {
    if (this.tagDefinitionMappings.has(tagNaturalId)) {
      throw new Error(
        `Tag definition ${tagNaturalId} already mapped to systemId ${this.tagDefinitionMappings.get(tagNaturalId)}`,
      );
    }
    this.tagDefinitionMappings.set(tagNaturalId, systemId);
  }

  /**
   * Get systemId for a given tagNaturalId
   */
  getTagDefinitionSystemId(tagNaturalId: NaturalId): SystemId | undefined {
    return this.tagDefinitionMappings.get(tagNaturalId);
  }

  /**
   * Clear all mappings
   */
  clear(): void {
    this.keyDefinitionMappings.clear();
    this.valueDefinitionMappings.clear();
    this.subgraphMappings.clear();
    this.containerMappings.clear();
    this.moduleDefinitionMappings.clear();
    this.paramDefinitionMappingsByModuleId.clear();
    this.processorDefinitionMappings.clear();
    this.containerTypeMappings.clear();
    this.propertyDefinitionMap.clear();
    this.spfModuleMappings.clear();
    this.spfModuleIdentities.clear();
    this.moduleInstanceSubgraphMappings.clear();
    this.moduleInstanceToDefinitionMappings.clear();
    this.moduleInputPortMappings.clear();
    this.moduleOutputPortMappings.clear();
    this.moduleControlPortMappings.clear();
    this.portNames.clear();
    this.dataLinkMappings.clear();
    this.controlLinkMappings.clear();
    this.tagDefinitionMappings.clear();
  }

  /**
   * Get statistics about stored mappings
   */
  getStats(): {
    keyMappings: number;
    valueMappings: number;
    subgraphMappings: number;
    containerMappings: number;
    propertyDefinitionMappings: number;
    moduleDefinitionMappings: number;
    paramDefinitionMappingsByModuleNaturalId: number;
    processorDefinitionMappings: number;
    containerTypeMappings: number;
    spfModuleMappings: number;
    moduleInstanceToDefinitionMappings: number;
    moduleInputPortMappings: number;
    moduleOutputPortMappings: number;
    moduleControlPortMappings: number;
    dataLinkMappings: number;
    controlLinkMappings: number;
    tagDefinitionMappings: number;
  } {
    // Count total module definitions across all processors
    let totalModuleDefinitions = 0;
    for (const processorMap of this.moduleDefinitionMappings.values()) {
      totalModuleDefinitions += processorMap.size;
    }

    return {
      keyMappings: this.keyDefinitionMappings.size,
      valueMappings: this.valueDefinitionMappings.size,
      subgraphMappings: this.subgraphMappings.size,
      containerMappings: this.containerMappings.size,
      propertyDefinitionMappings: this.propertyDefinitionMap.size,
      moduleDefinitionMappings: totalModuleDefinitions,
      paramDefinitionMappingsByModuleNaturalId:
        this.paramDefinitionMappingsByModuleId.size,
      processorDefinitionMappings: this.processorDefinitionMappings.size,
      containerTypeMappings: this.containerTypeMappings.size,
      spfModuleMappings: this.spfModuleMappings.size,
      moduleInstanceToDefinitionMappings:
        this.moduleInstanceToDefinitionMappings.size,
      moduleInputPortMappings: this.moduleInputPortMappings.size,
      moduleOutputPortMappings: this.moduleOutputPortMappings.size,
      moduleControlPortMappings: this.moduleControlPortMappings.size,
      dataLinkMappings: this.dataLinkMappings.size,
      controlLinkMappings: this.controlLinkMappings.size,
      tagDefinitionMappings: this.tagDefinitionMappings.size,
    };
  }
}

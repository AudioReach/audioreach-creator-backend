/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {DataPortGroupDefinition} from './value-objects/data-port-group-definition.js';
import {DynamicIntentDefinition} from './value-objects/dynamic-intent-definition.js';
import {StaticControlPortDefinition} from './value-objects/static-control-port-definition.js';
import {
  ModuleDefinition,
  type ModuleDefinitionInit,
} from '../common/entities/module-definition.js';
import {assertNonNull, invariant} from '../../../../shared/assertions/index.js';
import {BinaryUtils} from '../../../../shared/utilities/binary-utils.js';
import type {MdfModuleType} from '../common/types/mdf-module-type.js';
import type {MajorModuleType} from '../common/types/major-module-type.js';
import type {ModuleBuildType} from '../common/types/build-type.js';

export interface SpfModuleDefinitionInit extends ModuleDefinitionInit {
  modSearchKeys?: string;
  stackSize?: number;
  isOffloadable?: boolean;
  deprecated?: boolean;
  vocoderModuleType?: string;
  directionType?: string;
  mdfModuleType?: MdfModuleType;
  majorModuleType?: MajorModuleType;
  buildType?: ModuleBuildType;
  islandFriendly?: boolean;
  rtmLogCode?: number;
  hasNeuralNetParam?: boolean;
  dataPortGroups: DataPortGroupDefinition[];
  staticControlPorts: StaticControlPortDefinition[];
  dynamicIntents?: DynamicIntentDefinition[];
  processorSystemId: number;
  containerTypesSystemIds: number[];
  metaData?: string;
  isLoadedAtBootup?: boolean;
}

export class SpfModuleDefinition extends ModuleDefinition {
  metadata?: string;
  modSearchKeys?: string;
  stackSize?: number;
  isOffloadable?: boolean;
  deprecated?: boolean;
  vocoderModuleType?: string;
  directionType?: string;
  mdfModuleType?: MdfModuleType;
  majorModuleType?: MajorModuleType;
  buildType?: ModuleBuildType;
  islandFriendly?: boolean;
  rtmLogCode?: number;
  hasNeuralNetParam?: boolean;
  readonly dataPortGroups: DataPortGroupDefinition[] = [];
  readonly staticControlPorts: StaticControlPortDefinition[] = [];
  readonly dynamicIntents: DynamicIntentDefinition[] = [];
  processorSystemId: number;
  readonly containerTypesSystemIds: Set<number> = new Set<number>();
  readonly isLoadedAtBootup: boolean;

  private readonly dynamicIntentIds = new Set<string>();
  private readonly staticPortIds = new Set<string>();

  constructor(initParam: SpfModuleDefinitionInit) {
    super(initParam);
    this.dataPortGroups = initParam.dataPortGroups;
    this.metadata = initParam.metaData;
    this.modSearchKeys = initParam.modSearchKeys;
    this.stackSize = initParam.stackSize;
    this.isOffloadable = initParam.isOffloadable;
    this.deprecated = initParam.deprecated;
    this.vocoderModuleType = initParam.vocoderModuleType;
    this.directionType = initParam.directionType;
    this.mdfModuleType = initParam.mdfModuleType;
    this.majorModuleType = initParam.majorModuleType;
    this.buildType = initParam.buildType;
    this.islandFriendly = initParam.islandFriendly;
    this.rtmLogCode = initParam.rtmLogCode;
    this.hasNeuralNetParam = initParam.hasNeuralNetParam;
    this.processorSystemId = initParam.processorSystemId;
    for (const port of initParam.staticControlPorts) {
      this.AddStaticControlPort(port);
    }
    for (const intent of initParam.dynamicIntents ?? []) {
      this.AddDynamicIntentDefinition(intent);
    }
    for (const id of initParam.containerTypesSystemIds) {
      this.AddContainerType(id);
    }
    this.isLoadedAtBootup = initParam.isLoadedAtBootup ?? false;
  }

  private AddDynamicIntentDefinition(
    dynamicIntentDefinition: DynamicIntentDefinition,
  ) {
    assertNonNull(
      dynamicIntentDefinition,
      `dynamicIntentDefinition is null for module ${BinaryUtils.toHexString(this.naturalId)}`,
    );
    assertNonNull(
      dynamicIntentDefinition.naturalId,
      `intentId is required for dynamic intent in module ${BinaryUtils.toHexString(this.naturalId)}`,
    );

    const idKey = `id:${dynamicIntentDefinition.naturalId}`;
    invariant(
      !this.dynamicIntentIds.has(idKey),
      `Intent Id: ${BinaryUtils.toHexString(dynamicIntentDefinition.naturalId)} already exists for SPF Module Definition: ${BinaryUtils.toHexString(this.naturalId)}`,
    );
    this.dynamicIntentIds.add(idKey);

    // Names are optional in the source; only defined names must be unique.
    if (dynamicIntentDefinition.name !== undefined) {
      const nameKey = `name:${dynamicIntentDefinition.name}`;
      invariant(
        !this.dynamicIntentIds.has(nameKey),
        `Intent Name: ${dynamicIntentDefinition.name} already exists for SPF Module Definition: ${BinaryUtils.toHexString(this.naturalId)}`,
      );
      this.dynamicIntentIds.add(nameKey);
    }
    this.dynamicIntents.push(dynamicIntentDefinition);
  }

  private AddStaticControlPort(staticPort: StaticControlPortDefinition) {
    assertNonNull(staticPort, 'staticPort is null');
    assertNonNull(
      staticPort.naturalId,
      `portId is required for static control port in module ${BinaryUtils.toHexString(this.naturalId)}`,
    );

    const idKey = `id:${staticPort.naturalId}`;
    invariant(
      !this.staticPortIds.has(idKey),
      `Port Id: ${BinaryUtils.toHexString(staticPort.naturalId)} already exists for SPF Module Definition: ${BinaryUtils.toHexString(this.naturalId)}`,
    );
    this.staticPortIds.add(idKey);

    // Names are optional in the source; only defined names must be unique.
    if (staticPort.portName !== undefined) {
      const nameKey = `name:${staticPort.portName}`;
      invariant(
        !this.staticPortIds.has(nameKey),
        `Port Name: ${staticPort.portName} already exists for SPF Module Definition: ${BinaryUtils.toHexString(this.naturalId)}`,
      );
      this.staticPortIds.add(nameKey);
    }

    this.staticControlPorts.push(staticPort);
  }

  private AddContainerType(containerTypeReferenceIds: number) {
    assertNonNull(
      containerTypeReferenceIds,
      `containerTypeReferenceIds is null for SPF Module Definition: ${BinaryUtils.toHexString(this.naturalId)}`,
    );

    invariant(
      !this.containerTypesSystemIds.has(containerTypeReferenceIds),
      `Container Type Reference Id: ${BinaryUtils.toHexString(containerTypeReferenceIds)} already exists for SPF Module Definition: ${BinaryUtils.toHexString(this.naturalId)}`,
    );

    this.containerTypesSystemIds.add(containerTypeReferenceIds);
  }
}

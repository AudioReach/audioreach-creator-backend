/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {BinaryUtils} from '../../../../../shared/utilities/binary-utils.js';
import {SubgraphConfigProperty} from './subgraph-config-property.js';
import {ContainerConfigProperty} from './container-config-property.js';
import {ModuleListProperty} from './module-list-property.js';
import {ModulePortProperty} from './module-port-property.js';
import {DataLinksProperty} from './data-links-property.js';
import {ControlLinksProperty} from './control-links-property.js';
import {VcpmConfigProperty} from './vcpm-config-property.js';
import {
  PARAM_ID_CONTAINER_CONFIG,
  PARAM_ID_MODULES_LIST,
  PARAM_ID_MODULE_PROP,
  PARAM_ID_MODULE_DATA_LINK,
  PARAM_ID_MODULE_CTRL_LINK,
  PARAM_ID_VOICE_SG_CONFIG,
} from '../../../../../domain/entities/definitions/spf-ids.js';
import {PARAM_ID_SUB_GRAPH_CONFIG} from '../../../../../domain/entities/definitions/subgraph/subgraph-ids.js';

/**
 * An APM parameter of a subgraph's SPF data that the typed fields do not
 * keep, so upload cannot store it: an unknown parameter ID, or a repeat of a
 * known one (only the last occurrence is kept).
 */
export interface SpfDroppedParameter {
  moduleId: number;
  paramId: number;
  size: number;
  reason: 'unknown' | 'repeated';
}

/** Typed fields decoded by one APM parameter. */
interface ParsedSpfProperty {
  subgraphConfig?: SubgraphConfigProperty;
  containerConfig?: ContainerConfigProperty;
  moduleList?: ModuleListProperty;
  moduleProperties?: ModulePortProperty;
  dataLinks?: DataLinksProperty;
  controlLinks?: ControlLinksProperty;
  vcpmConfig?: VcpmConfigProperty;
}

/**
 * Main SPF Properties class that parses and contains all subgraph property data.
 */
export class SpfProperties {
  /** Subgraph configuration properties */
  readonly subgraphConfig?: SubgraphConfigProperty;

  /** Container configuration properties */
  readonly containerConfig?: ContainerConfigProperty;

  /** Module list properties */
  readonly moduleList?: ModuleListProperty;

  /** Module port properties */
  readonly moduleProperties?: ModulePortProperty;

  /** Data links properties */
  readonly dataLinks?: DataLinksProperty;

  /** Control links properties */
  readonly controlLinks?: ControlLinksProperty;

  /** VCPM configuration properties */
  readonly vcpmConfig?: VcpmConfigProperty;

  /** APM parameters the typed fields above do not keep, in file order. */
  readonly droppedParameters: readonly SpfDroppedParameter[];

  private constructor(
    droppedParameters: readonly SpfDroppedParameter[],
    subgraphConfig?: SubgraphConfigProperty,
    containerConfig?: ContainerConfigProperty,
    moduleList?: ModuleListProperty,
    moduleProperties?: ModulePortProperty,
    dataLinks?: DataLinksProperty,
    controlLinks?: ControlLinksProperty,
    vcpmConfig?: VcpmConfigProperty,
  ) {
    this.subgraphConfig = subgraphConfig;
    this.containerConfig = containerConfig;
    this.moduleList = moduleList;
    this.moduleProperties = moduleProperties;
    this.dataLinks = dataLinks;
    this.controlLinks = controlLinks;
    this.vcpmConfig = vcpmConfig;
    this.droppedParameters = droppedParameters;
  }

  /**
   * Create SpfProperties from binary payload
   */
  static fromPayload(payload: Uint8Array): SpfProperties {
    const view = new DataView(
      payload.buffer,
      payload.byteOffset,
      payload.byteLength,
    );
    let pos = 0;

    // Typed fields; a repeated parameter ID overwrites the earlier one.
    const typed: ParsedSpfProperty = {};
    const droppedParameters: SpfDroppedParameter[] = [];
    const seenParamIds = new Set<number>();

    // Parse each property section
    while (pos < payload.length) {
      const result = SpfProperties.parseApmParameter(
        view,
        payload,
        pos,
        typed.moduleList,
      );

      Object.assign(typed, result.property);
      const dropped = SpfProperties.droppedReason(result, seenParamIds);
      if (dropped) droppedParameters.push(dropped);
      seenParamIds.add(result.paramId);

      pos = result.newPos;
    }

    return new SpfProperties(
      droppedParameters,
      typed.subgraphConfig,
      typed.containerConfig,
      typed.moduleList,
      typed.moduleProperties,
      typed.dataLinks,
      typed.controlLinks,
      typed.vcpmConfig,
    );
  }

  /**
   * Why a parameter is not kept by the typed fields, if it isn't: its ID has
   * no typed field, or an earlier parameter already used it (the last one
   * wins).
   */
  private static droppedReason(
    param: {known: boolean; moduleId: number; paramId: number; size: number},
    seenParamIds: ReadonlySet<number>,
  ): SpfDroppedParameter | undefined {
    const {moduleId, paramId, size} = param;
    if (!param.known) return {moduleId, paramId, size, reason: 'unknown'};
    if (seenParamIds.has(paramId)) {
      return {moduleId, paramId, size, reason: 'repeated'};
    }
    return undefined;
  }

  /**
   * Parse a single APM parameter from the payload
   */
  private static parseApmParameter(
    view: DataView,
    payload: Uint8Array,
    startPos: number,
    moduleList: ModuleListProperty | undefined,
  ): {
    property: ParsedSpfProperty | undefined;
    known: boolean;
    moduleId: number;
    paramId: number;
    size: number;
    newPos: number;
  } {
    let pos = startPos;

    // Read APM module ID
    SpfProperties.validateLength(
      pos,
      BinaryUtils.SIZEOF_UINT32,
      payload.length,
      'APM module ID',
    );
    const moduleId = BinaryUtils.readUint32(view, pos);
    pos += BinaryUtils.SIZEOF_UINT32;

    // Read APM parameter ID
    SpfProperties.validateLength(
      pos,
      BinaryUtils.SIZEOF_UINT32,
      payload.length,
      'APM parameter ID',
    );
    const apmParamId = BinaryUtils.readUint32(view, pos);
    pos += BinaryUtils.SIZEOF_UINT32;

    // Read payload size
    SpfProperties.validateLength(
      pos,
      BinaryUtils.SIZEOF_UINT32,
      payload.length,
      'payload size',
    );
    const payloadSize = BinaryUtils.readUint32(view, pos);
    pos += BinaryUtils.SIZEOF_UINT32;

    // Read payload data
    SpfProperties.validateLength(
      pos,
      payloadSize,
      payload.length,
      'payload data',
    );
    const payloadData = payload.slice(pos, pos + payloadSize);
    pos += payloadSize;

    // Parse based on parameter ID
    const parsedProperty = SpfProperties.parseByParameterId(
      apmParamId,
      payloadData,
      payloadSize,
      moduleList,
    );

    // Handle 8-byte alignment padding
    const paddingSize = SpfProperties.getPaddingSize(payloadSize);
    pos += paddingSize;

    return {
      property: parsedProperty,
      known: parsedProperty !== undefined,
      moduleId,
      paramId: apmParamId,
      size: payloadSize,
      newPos: pos,
    };
  }

  /**
   * Validate that there are enough bytes remaining in the payload
   */
  private static validateLength(
    pos: number,
    requiredBytes: number,
    totalLength: number,
    fieldName: string,
  ): void {
    if (pos + requiredBytes > totalLength) {
      throw new Error(
        `[SpfProperties] Cannot read ${fieldName} at position ${pos}: required ${requiredBytes} bytes, but only ${totalLength - pos} bytes remaining (total payload length: ${totalLength})`,
      );
    }
  }

  /**
   * Parse property data based on parameter ID. Returns undefined for a
   * parameter ID with no typed field.
   */
  private static parseByParameterId(
    apmParamId: number,
    payloadData: Uint8Array,
    payloadSize: number,
    moduleList: ModuleListProperty | undefined,
  ): ParsedSpfProperty | undefined {
    switch (apmParamId) {
      case PARAM_ID_SUB_GRAPH_CONFIG:
        return {
          subgraphConfig: SubgraphConfigProperty.fromPayload(payloadData),
        };

      case PARAM_ID_CONTAINER_CONFIG:
        return {
          containerConfig: ContainerConfigProperty.fromPayload(payloadData),
        };

      case PARAM_ID_MODULES_LIST:
        return {moduleList: ModuleListProperty.fromPayload(payloadData)};

      case PARAM_ID_MODULE_PROP:
        return {
          moduleProperties: ModulePortProperty.fromPayload(payloadData),
        };

      case PARAM_ID_MODULE_DATA_LINK:
        if (payloadSize > 0) {
          const spfModuleInstanceIds = moduleList
            ? moduleList.spfModuleInfos.flatMap(info =>
                info.spfModules.map(instance => instance.instanceId),
              )
            : [];

          return {
            dataLinks: DataLinksProperty.fromPayload(
              payloadData,
              spfModuleInstanceIds,
            ),
          };
        }
        return {};

      case PARAM_ID_MODULE_CTRL_LINK:
        if (payloadSize > 0) {
          const moduleInstanceIds = moduleList
            ? moduleList.spfModuleInfos.flatMap(info =>
                info.spfModules.map(instance => instance.instanceId),
              )
            : [];

          return {
            controlLinks: ControlLinksProperty.fromPayload(
              payloadData,
              moduleInstanceIds,
            ),
          };
        }
        return {};

      case PARAM_ID_VOICE_SG_CONFIG:
        return {vcpmConfig: VcpmConfigProperty.fromPayload(payloadData)};

      default:
        return undefined;
    }
  }

  /**
   * Calculate padding size for 8-byte alignment
   */
  private static getPaddingSize(size: number): number {
    if (size % 8 === 0) {
      return 0;
    }
    return 8 - (size % 8);
  }

  /**
   * Check if any properties are present
   */
  hasProperties(): boolean {
    return !!(
      this.subgraphConfig ||
      this.containerConfig ||
      this.moduleList ||
      this.moduleProperties ||
      this.dataLinks ||
      this.controlLinks ||
      this.vcpmConfig
    );
  }

  /**
   * Get a summary of available properties
   */
  getPropertySummary(): {
    subgraphConfig: boolean;
    containerConfig: boolean;
    moduleList: boolean;
    moduleProperties: boolean;
    dataLinks: boolean;
    controlLinks: boolean;
    vcpmConfig: boolean;
  } {
    return {
      subgraphConfig: !!this.subgraphConfig,
      containerConfig: !!this.containerConfig,
      moduleList: !!this.moduleList,
      moduleProperties: !!this.moduleProperties,
      dataLinks: !!this.dataLinks,
      controlLinks: !!this.controlLinks,
      vcpmConfig: !!this.vcpmConfig,
    };
  }
}

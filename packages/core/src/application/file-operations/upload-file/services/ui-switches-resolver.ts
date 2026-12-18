/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {
  UiSwitch,
  UiSwitchConnection,
  UiSwitchDataLink,
  PersistedSwitch,
  PersistedSwitchDataLink,
  PersistedSwitchEndpoint,
  PersistedSwitchMetaLink,
  PersistedSwitchModuleRef,
} from '../../shared/awsp-serializers/v1/ui-metadata/index.js';
import type {ForeignKeyMapper} from './foreign-key-mapper.js';
import {asNaturalId} from '../../../../shared/types/branded-ids.js';
import type {Logger} from '../../../../shared/types/logger.interface.js';

const SWITCH_ENDPOINT_TYPE = {Module: 'Module', Switch: 'Switch'} as const;

/**
 * Resolves UiSwitch[] (instanceNaturalId-keyed) to a JSON string with systemId-keyed
 * module references. Switch endpoints of metaLinks keep their switch natural id.
 * Called after all spfModule insertions so ForeignKeyMapper has full
 * instanceNaturalId→systemId coverage. Arrays absent in the source stay absent.
 */
export class UiSwitchesResolver {
  constructor(private readonly logger?: Logger) {}

  resolve(
    switches: UiSwitch[],
    fkMapper: ForeignKeyMapper,
  ): string | undefined {
    if (!switches || switches.length === 0) return undefined;

    const stored: PersistedSwitch[] = switches.map(sw => ({
      naturalId: sw.id,
      parentSubgraphNaturalId: sw.parentSubgraphId,
      parentSubsystemNaturalId: sw.parentSubsystemId,
      type: sw.type,
      inputPort: sw.inputPort?.toJSON(),
      outputPort: sw.outputPort?.toJSON(),
      controlPort: sw.controlPort?.toJSON(),
      modules: sw.modules
        ?.map(m => this.resolveModule(sw, m.instanceId, fkMapper))
        .filter((m): m is PersistedSwitchModuleRef => m !== null),
      dataLinks: sw.dataLinks
        ?.map(dl => this.resolveLink(sw, dl, 'dataLink', fkMapper))
        .filter((dl): dl is PersistedSwitchDataLink => dl !== null),
      controlLinks: sw.controlLinks
        ?.map(cl => this.resolveLink(sw, cl, 'controlLink', fkMapper))
        .filter((cl): cl is PersistedSwitchDataLink => cl !== null),
    }));

    return JSON.stringify(stored);
  }

  private resolveModule(
    sw: UiSwitch,
    instanceId: number,
    fkMapper: ForeignKeyMapper,
  ): PersistedSwitchModuleRef | null {
    const systemId = fkMapper.getSpfModuleSystemId(asNaturalId(instanceId));
    if (systemId === undefined) {
      this.warnDropped(
        'resolveModule',
        `Switch ${sw.id}: module instanceId ${instanceId} has no systemId mapping — dropped`,
      );
      return null;
    }
    return {systemId: systemId as number};
  }

  private resolveLink(
    sw: UiSwitch,
    link: UiSwitchDataLink,
    what: 'dataLink' | 'controlLink',
    fkMapper: ForeignKeyMapper,
  ): PersistedSwitchDataLink | null {
    const srcSysId = fkMapper.getSpfModuleSystemId(asNaturalId(link.sourceId));
    const dstSysId = fkMapper.getSpfModuleSystemId(
      asNaturalId(link.destinationId),
    );
    if (srcSysId === undefined || dstSysId === undefined) {
      this.warnDropped(
        `resolve${what === 'dataLink' ? 'DataLink' : 'ControlLink'}`,
        `Switch ${sw.id}: ${what} ${link.sourceId}→${link.destinationId} has unresolved systemId — dropped`,
      );
      return null;
    }
    return {
      sourceSystemId: srcSysId as number,
      sourcePortNaturalId: link.sourcePortId,
      destSystemId: dstSysId as number,
      destinationPortNaturalId: link.destinationPortId,
      metaLinks: link.metaLinks
        ?.map(ml => this.resolveMetaLink(sw, ml, fkMapper))
        .filter((ml): ml is PersistedSwitchMetaLink => ml !== null),
    };
  }

  private resolveMetaLink(
    sw: UiSwitch,
    ml: UiSwitchConnection,
    fkMapper: ForeignKeyMapper,
  ): PersistedSwitchMetaLink | null {
    const source = this.resolveEndpoint(
      sw,
      ml.sourceId,
      ml.sourceType,
      fkMapper,
    );
    const destination = this.resolveEndpoint(
      sw,
      ml.destinationId,
      ml.destinationType,
      fkMapper,
    );
    if (source === null || destination === null) {
      this.warnDropped(
        'resolveMetaLink',
        `Switch ${sw.id}: metaLink ${ml.sourceId}→${ml.destinationId} has an unresolved module endpoint — dropped`,
      );
      return null;
    }
    return {
      source,
      sourcePortNaturalId: ml.sourcePortId,
      sourceType: ml.sourceType,
      destination,
      destinationPortNaturalId: ml.destinationPortId,
      destinationType: ml.destinationType,
      category: ml.category,
    };
  }

  private resolveEndpoint(
    sw: UiSwitch,
    id: number,
    type: string,
    fkMapper: ForeignKeyMapper,
  ): PersistedSwitchEndpoint | null {
    if (type === SWITCH_ENDPOINT_TYPE.Switch) {
      return {kind: SWITCH_ENDPOINT_TYPE.Switch, naturalId: id};
    }
    if (type !== SWITCH_ENDPOINT_TYPE.Module) {
      throw new Error(
        `Switch ${sw.id}: metaLink endpoint ${id} has unsupported type '${type}' (expected Module or Switch)`,
      );
    }
    const systemId = fkMapper.getSpfModuleSystemId(asNaturalId(id));
    return systemId === undefined
      ? null
      : {kind: SWITCH_ENDPOINT_TYPE.Module, systemId: systemId as number};
  }

  private warnDropped(eventName: string, description: string): void {
    this.logger?.logWarn({
      component: 'UiSwitchesResolver',
      eventName,
      description,
      tag: 'ui-switches',
    });
  }
}

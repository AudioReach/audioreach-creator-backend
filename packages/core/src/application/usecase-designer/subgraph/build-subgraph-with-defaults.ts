/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {Subgraph} from '../../../domain/entities/usecase-data/subgraph/subgraph.js';
import {SubgraphPropertyData} from '../../../domain/entities/usecase-data/subgraph/value-objects/subgraph-property.js';
import type {SubgraphPropertyDefinition} from '../../../domain/entities/definitions/subgraph/subgraph-property-definitions.js';
import {serializeDefaultParameterData} from '../shared/serialize-elements.js';
import type {Logger} from '../../../shared/types/logger.interface.js';
import {SUB_GRAPH_DRIVER_PROP_ID_SG_PROP} from '../../../domain/entities/definitions/subgraph/subgraph-ids.js';

export interface SubgraphInit {
  systemId: number;
  subgraphNaturalId: number;
  name: string;
  fileSystemId: number;
  /** Processor natural ID (proc domain) written into SG_Prop.Routingid. */
  procDomainNaturalId: number;
}

export function buildSubgraphWithDefaults(
  init: SubgraphInit,
  propertyDefinitions: SubgraphPropertyDefinition[],
  logger?: Logger,
): Subgraph {
  const properties = propertyDefinitions.map(propDef => {
    const serialized = serializeDefaultParameterData(propDef);
    if (!serialized.ok) {
      throw new Error(
        `Failed to serialize default data for subgraph property ${propDef.systemId}: ${serialized.error}`,
      );
    }
    for (const w of serialized.warnings) {
      logger?.logWarn({
        eventName: 'subgraph.build.defaultClamped',
        description: `Subgraph property ${propDef.systemId}: ${w}`,
        component: 'buildSubgraphWithDefaults',
        tag: 'subgraph',
      });
    }
    const payload =
      propDef.naturalId === SUB_GRAPH_DRIVER_PROP_ID_SG_PROP
        ? withRoutingId(serialized.value, init.procDomainNaturalId)
        : serialized.value;
    return new SubgraphPropertyData(0, propDef.systemId, payload);
  });

  return new Subgraph({
    systemId: init.systemId,
    naturalId: init.subgraphNaturalId,
    name: init.name,
    isImported: false,
    fileSystemId: init.fileSystemId,
    properties,
  });
}

/**
 * Overrides SG_Prop.Routingid (UInt32 LE at offset 0) with the processor's
 * natural ID, mirroring how containers seed PROC_DOMAIN. Remaining SG_Prop
 * elements keep their serialized defaults.
 */
function withRoutingId(
  defaultPayload: Uint8Array,
  procDomainNaturalId: number,
): Uint8Array {
  const buf = new Uint8Array(Math.max(defaultPayload.length, 4));
  buf.set(defaultPayload);
  new DataView(buf.buffer).setUint32(0, procDomainNaturalId >>> 0, true);
  return buf;
}

/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {VcpmInstance} from './entities/vcpm-module-instance.js';
import {SubgraphPropertyData} from './value-objects/subgraph-property.js';
import {Sgkv} from './entities/sgkv.js';
import {invariant} from '../../../../shared/assertions/index.js';
import {BinaryUtils} from '../../../../shared/utilities/binary-utils.js';

export interface SubgraphInit {
  systemId: number;
  naturalId: number;
  name?: string;
  isImported: boolean;
  fileSystemId: number;
  /** JSON-encoded ui-metadata supportedKeyValues as uploaded; undefined when the source had none. */
  supportedKeyValues?: string;
  sgkvs?: readonly Sgkv[];
  properties?: readonly SubgraphPropertyData[];
}

export class Subgraph {
  private readonly propertyIds = new Set<number>();
  private readonly sgkvKeys = new Set<string>();

  systemId: number;
  readonly naturalId: number;
  name?: string;
  readonly supportedKeyValues?: string;
  readonly isImported: boolean;
  fileSystemId: number;
  vcpmDataInstance: VcpmInstance | null;
  readonly properties: SubgraphPropertyData[] = [];
  readonly sgkvs: Sgkv[] = [];

  constructor(initParams: SubgraphInit) {
    this.systemId = initParams.systemId;
    this.naturalId = initParams.naturalId;
    this.name = initParams.name;
    this.supportedKeyValues = initParams.supportedKeyValues;

    this.isImported = initParams.isImported;
    this.fileSystemId = initParams.fileSystemId;
    this.vcpmDataInstance = null;
    for (const property of initParams.properties ?? []) {
      this.addProperty(property);
    }
    for (const sgkv of initParams.sgkvs ?? []) {
      this.addSgkv(sgkv);
    }
  }

  setVcpmDataInstance(instance: VcpmInstance): void {
    this.vcpmDataInstance = instance;
  }

  private addProperty(propertyData: SubgraphPropertyData): void {
    invariant(
      !this.propertyIds.has(propertyData.propertyDefinitionSystemId),
      `Property with systemId ${BinaryUtils.toHexString(propertyData.propertyDefinitionSystemId)} already exists for Subgraph (naturalId=${BinaryUtils.toHexString(this.naturalId)})`,
    );
    this.propertyIds.add(propertyData.propertyDefinitionSystemId);
    this.properties.push(propertyData);
  }

  private addSgkv(sgkv: Sgkv): void {
    const valuesKey = `vals:${[...sgkv.valueDefinitionSystemIds].sort((a, b) => a - b).join(',')}`;
    // Only deduplicate by systemId once IDs have been assigned (0 = not yet assigned)
    if (sgkv.systemId !== 0) {
      const systemIdKey = `sys:${sgkv.systemId}`;
      invariant(
        !this.sgkvKeys.has(systemIdKey),
        `SGKV with systemId ${sgkv.systemId} already exists for Subgraph (naturalId=${BinaryUtils.toHexString(this.naturalId)})`,
      );
      this.sgkvKeys.add(systemIdKey);
    }
    invariant(
      !this.sgkvKeys.has(valuesKey),
      `SGKV with valueDefinitionSystemIds already exists for Subgraph (naturalId=${BinaryUtils.toHexString(this.naturalId)})`,
    );
    this.sgkvKeys.add(valuesKey);
    this.sgkvs.push(sgkv);
  }
}

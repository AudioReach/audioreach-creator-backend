/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {ParameterDefinitionBase} from '../../ports/persistence/repositories/shared/parameter-definition-base.js';
import {KvData} from '../../../domain/entities/common/entities/kv-data.js';
import {ModuleParameterData} from '../../../domain/entities/common/value-objects/module-parameter-data.js';
import {asSystemId} from '../../../shared/types/branded-ids.js';
import {serializeDefaultParameterData} from './serialize-elements.js';
import type {Logger} from '../../../shared/types/logger.interface.js';

/**
 * Serializes default parameter data and attaches it to a newly created
 * key-value aggregate as parameter payloads.
 */
export function buildDefaultPayloads(
  kvData: KvData,
  paramDefs: readonly Pick<
    ParameterDefinitionBase,
    'systemId' | 'elementsStructure'
  >[],
  logger?: Logger,
): void {
  for (const def of paramDefs) {
    const serialized = serializeDefaultParameterData(def);
    if (!serialized.ok) {
      throw new Error(
        `Failed to serialize default data for parameter ${def.systemId}: ${serialized.error}`,
      );
    }
    for (const warning of serialized.warnings) {
      logger?.logWarn({
        eventName: 'kv.build.defaultClamped',
        description: `Parameter ${def.systemId}: ${warning}`,
        component: 'buildDefaultPayloads',
        tag: 'calibration',
      });
    }
    kvData.addParameterPayload(
      new ModuleParameterData(asSystemId(def.systemId), serialized.value),
    );
  }
}

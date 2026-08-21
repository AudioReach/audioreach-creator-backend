/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {ParameterDefinitionBase} from '../../ports/persistence/repositories/shared/parameter-definition-base.js';
import type {Logger} from '../../../shared/types/logger.interface.js';
import {ModuleParameterData} from '../../../domain/entities/common/value-objects/module-parameter-data.js';
import {asSystemId} from '../../../shared/types/branded-ids.js';
import {
  InvalidInputException,
  InvalidOperationException,
  ResourceNotFoundException,
} from '../../shared/exceptions/index.js';
import {
  mapToElementData,
  serializeParameterData,
} from './serialize-elements.js';

/**
 * Validates writable parameter data, serializes its elements, and returns the
 * payload updates that can be persisted for a VCPM CKV, module CKV, or TKV.
 */
export function buildParameterPayloadUpdates(
  parameterDataUpdates: readonly {systemId: number; elements: unknown[]}[],
  parameterDefinitionSystemIds: readonly number[],
  parameterDefinitions: readonly (Pick<
    ParameterDefinitionBase,
    'systemId' | 'elementsStructure'
  > & {isReadOnly: boolean})[],
  options: {
    logger?: Logger;
  } = {},
): ModuleParameterData[] {
  const existingParameterDefinitionIds = new Set(parameterDefinitionSystemIds);
  const definitionsBySystemId = new Map(
    parameterDefinitions.map(definition => [definition.systemId, definition]),
  );
  const updates: ModuleParameterData[] = [];

  for (const parameterDataUpdate of parameterDataUpdates) {
    if (!existingParameterDefinitionIds.has(parameterDataUpdate.systemId)) {
      throw new ResourceNotFoundException(
        `Parameter payload not found: parameterSystemId=${parameterDataUpdate.systemId}`,
      );
    }

    const parameterDefinition = definitionsBySystemId.get(
      parameterDataUpdate.systemId,
    );
    if (parameterDefinition === undefined) {
      throw new Error(
        `ParameterDefinition missing for parameterSystemId=${parameterDataUpdate.systemId} — DB integrity violation`,
      );
    }
    if (parameterDefinition.isReadOnly) {
      throw new InvalidOperationException(
        `Parameter ${parameterDataUpdate.systemId} is read-only`,
      );
    }

    const serialized = serializeParameterData(
      parameterDefinition,
      mapToElementData(parameterDataUpdate.elements),
      options.logger,
    );
    if (!serialized.ok) {
      const message = `Parameter ${parameterDataUpdate.systemId} serialization failed: ${serialized.error}`;
      throw new InvalidInputException(message);
    }

    updates.push(
      new ModuleParameterData(
        asSystemId(parameterDataUpdate.systemId),
        serialized.value,
      ),
    );
  }

  return updates;
}

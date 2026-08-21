/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */
import type {IdGenerationPort} from '../../../ports/id-generation/id-generation.port.js';
import type {
  ModuleDefinitionRepository,
  ModuleParameterDefinition,
} from '../../../ports/persistence/repositories/module/module-definition.repository.js';
import type {ModuleRepository} from '../../../ports/persistence/repositories/module/module.repository.js';
import {KvData} from '../../../../domain/entities/common/entities/kv-data.js';
import {TOOL_POLICY} from '../../../../domain/entities/definitions/common/types/tool-policy-type.js';
import type {Logger} from '../../../../shared/types/logger.interface.js';
import {buildDefaultPayloads} from '../../shared/build-default-payloads.js';

/**
 * Determines which parameter definitions a new CKV/TKV should be seeded
 * with: all Calibration-policy definitions when no key-value entity exists
 * yet, otherwise the exact parameter set inherited from one existing entity
 * (so every CKV/TKV of the same module/tag stays payload-aligned).
 */
export async function getParamDefinitionsForKv(
  definitionSystemId: number,
  inheritFromSystemId: number | undefined,
  defRepo: ModuleDefinitionRepository,
  getParameterDefinitionSystemIds: (systemId: number) => Promise<number[]>,
  entityLabel: string,
): Promise<ModuleParameterDefinition[]> {
  if (inheritFromSystemId === undefined) {
    const allDefs = await defRepo.getParameterDefinitions(definitionSystemId);
    return allDefs.filter(def => def.toolPolicy === TOOL_POLICY.Calibration);
  }

  const parameterSystemIds =
    await getParameterDefinitionSystemIds(inheritFromSystemId);
  if (parameterSystemIds.length === 0) return [];

  const definitions = await defRepo.getParameterDefinitions(
    definitionSystemId,
    parameterSystemIds,
  );
  const foundIds = new Set(definitions.map(definition => definition.systemId));
  const missingIds = [...new Set(parameterSystemIds)].filter(
    systemId => !foundIds.has(systemId),
  );
  if (missingIds.length > 0) {
    throw new Error(
      `Parameter definitions missing for inherited ${entityLabel} payloads: ${missingIds.join(', ')}`,
    );
  }
  return definitions;
}

/**
 * Creates a zero-CKV (valueDefinitionSystemIds: []) seeded with all
 * Calibration-policy parameters for the module definition. Called when all
 * non-zero CKVs are removed so the module always has at least one CKV.
 */
export async function createZeroCkv(
  definitionSystemId: number,
  fileSystemId: number,
  moduleSystemId: number,
  moduleRepo: ModuleRepository,
  defRepo: ModuleDefinitionRepository,
  idGeneration: IdGenerationPort,
  logger?: Logger,
): Promise<number> {
  const allDefs = await defRepo.getParameterDefinitions(definitionSystemId);
  const calibrationDefs = allDefs.filter(
    d => d.toolPolicy === TOOL_POLICY.Calibration,
  );
  const zeroCkvSystemId = await idGeneration.getNextId(fileSystemId);
  const kvData = new KvData({
    systemId: zeroCkvSystemId,
    valueDefinitionSystemIds: [],
    uiPersistence: null,
  });
  buildDefaultPayloads(kvData, calibrationDefs, logger);
  await moduleRepo.createCkv(kvData, moduleSystemId);
  return zeroCkvSystemId;
}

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
 * A parameter is calibratable when its definition tool policy includes
 * CALIBRATION (REQ-POL-XC-02). `ModuleParameterDefinition.toolPolicy`
 * already prefers CALIBRATION when it is one of the definition's policies.
 */
export function isCalibratable(def: ModuleParameterDefinition): boolean {
  return def.toolPolicy === TOOL_POLICY.Calibration;
}

/** All calibratable parameter definitions of a module definition. */
export async function getCalibratableParamDefinitions(
  definitionSystemId: number,
  defRepo: ModuleDefinitionRepository,
): Promise<ModuleParameterDefinition[]> {
  const allDefs = await defRepo.getParameterDefinitions(definitionSystemId);
  return allDefs.filter(def => isCalibratable(def));
}

/**
 * Parameter definitions of the module's overlaid CKV policy.
 * Throws when a policy parameter has no definition (data corruption).
 */
export async function getCkvPolicyParamDefinitions(
  moduleSystemId: number,
  definitionSystemId: number,
  moduleRepo: ModuleRepository,
  defRepo: ModuleDefinitionRepository,
): Promise<ModuleParameterDefinition[]> {
  const policy = await moduleRepo.getCkvPolicy(moduleSystemId);
  if (policy.length === 0) return [];
  const definitions = await defRepo.getParameterDefinitions(
    definitionSystemId,
    policy,
  );
  const foundIds = new Set(definitions.map(definition => definition.systemId));
  const missingIds = [...new Set(policy)].filter(id => !foundIds.has(id));
  if (missingIds.length > 0) {
    throw new Error(
      `Parameter definitions missing for CKV policy of module ${moduleSystemId}: ${missingIds.join(', ')}`,
    );
  }
  return definitions;
}

/**
 * Determines which parameter definitions a new CKV is seeded with
 * (REQ-POL-CKV-01/02): the module's CKV policy, or — when the policy is
 * empty — every calibratable parameter, which is then staged as the policy.
 * Must be called inside the handler's transaction.
 */
export async function resolveCkvSeedParams(
  moduleSystemId: number,
  definitionSystemId: number,
  moduleRepo: ModuleRepository,
  defRepo: ModuleDefinitionRepository,
): Promise<ModuleParameterDefinition[]> {
  const policyDefs = await getCkvPolicyParamDefinitions(
    moduleSystemId,
    definitionSystemId,
    moduleRepo,
    defRepo,
  );
  if (policyDefs.length > 0) return policyDefs;
  const calibratable = await getCalibratableParamDefinitions(
    definitionSystemId,
    defRepo,
  );
  if (calibratable.length > 0) {
    await moduleRepo.addCkvPolicyParams(
      moduleSystemId,
      calibratable.map(def => def.systemId),
    );
  }
  return calibratable;
}

/**
 * Creates a zero-CKV (valueDefinitionSystemIds: []) seeded with the given
 * parameter definitions — normally the module's CKV policy (REQ-POL-CKV-03).
 * An empty list creates a zero CKV without payloads.
 */
export async function createZeroCkv(
  paramDefs: readonly ModuleParameterDefinition[],
  fileSystemId: number,
  moduleSystemId: number,
  moduleRepo: ModuleRepository,
  idGeneration: IdGenerationPort,
  logger?: Logger,
): Promise<number> {
  const zeroCkvSystemId = await idGeneration.getNextId(fileSystemId);
  const kvData = new KvData({
    systemId: zeroCkvSystemId,
    valueDefinitionSystemIds: [],
    uiPersistence: null,
  });
  buildDefaultPayloads(kvData, paramDefs, logger);
  await moduleRepo.createCkv(kvData, moduleSystemId);
  return zeroCkvSystemId;
}

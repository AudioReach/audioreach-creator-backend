/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {SpfModule} from '../../../../domain/entities/usecase-data/module/spf-module.js';
import type {SpfModuleDefinition} from '../../../../domain/entities/definitions/spf-module/spf-module-definition.js';
import type {KeyDefinition} from '../../../../domain/entities/definitions/key-value/key-definition.js';
import {findCkvPolicyMismatches} from '../../../../domain/entities/usecase-data/module/ckv-policy.js';
import type {
  EntityRef,
  NamedNaturalId,
} from '../../../../domain/identity/entity-identity.js';
import {buildCkvParamsNotCommonFact} from '../../../../domain/validation/rules/module/ckv-params-common.rule.js';
import {ENTITY_TYPE} from '../../../../shared/entity-type.js';
import type {LegacyIssue} from '../../../../shared/issues/index.js';
import {IssueRenderer} from '../../../issues/issue-renderer.js';
import {indexValues, toLegacyIssue} from './upload-issue-rendering.js';

/**
 * Reports every uploaded CKV that lacks parameters of its module's derived
 * CKV policy (ARC-MOD-006, REQ-POL-VAL-01).
 *
 * Call after `SpfModuleBuilder` has set each module's policy. The entities
 * are not in the database yet, so every reference carries its identity from
 * the parsed definitions and the facts are rendered without reads. A
 * reference whose definition is unknown falls back to its systemId.
 */
export function buildCkvPolicyUploadIssues(
  modules: readonly SpfModule[],
  moduleDefinitions: readonly SpfModuleDefinition[],
  keyDefinitions: readonly KeyDefinition[],
): LegacyIssue[] {
  const definitionsById = new Map(moduleDefinitions.map(d => [d.systemId, d]));
  const valuesById = indexValues(keyDefinitions);
  const facts = [];

  for (const module of modules) {
    const policy = module.ckvSupportedParameterSystemIds;
    if (policy.length === 0) continue;
    const mismatches = findCkvPolicyMismatches(
      module.ckvs.map(ckv => ({
        systemId: ckv.systemId,
        parameterSystemIds: ckv.parameterPayloads.map(
          payload => payload.paramDefintionSystemId,
        ),
      })),
      policy,
    );
    if (mismatches.length === 0) continue;

    const definition = definitionsById.get(module.definitionSystemId);
    const moduleRef: EntityRef<'SpfModule'> = definition
      ? {
          entityType: ENTITY_TYPE.SpfModule,
          systemId: module.systemId,
          identity: {
            ...(module.alias ? {alias: module.alias} : {}),
            definitionName: definition.name,
            naturalId: module.naturalId,
          },
        }
      : {entityType: ENTITY_TYPE.SpfModule, systemId: module.systemId};
    const paramsById = new Map<number, NamedNaturalId>(
      (definition?.parameters ?? []).map(p => [
        p.systemId,
        {name: p.name, naturalId: p.naturalId},
      ]),
    );
    const ckvsById = new Map(module.ckvs.map(ckv => [ckv.systemId, ckv]));

    for (const mismatch of mismatches) {
      const ckv = ckvsById.get(mismatch.ckvSystemId);
      const values = (ckv?.valueDefinitionSystemIds ?? []).map(id =>
        valuesById.get(id),
      );
      const ckvRef: EntityRef<'Ckv'> = values.every(value => isDefined(value))
        ? {
            entityType: ENTITY_TYPE.Ckv,
            systemId: mismatch.ckvSystemId,
            identity: {module: moduleRef, values},
          }
        : {entityType: ENTITY_TYPE.Ckv, systemId: mismatch.ckvSystemId};
      facts.push(
        buildCkvParamsNotCommonFact({
          module: moduleRef,
          ckv: ckvRef,
          missingParameters: mismatch.missing.map(id =>
            paramRef(id, paramsById.get(id)),
          ),
        }),
      );
    }
  }

  // The upload IssueCollector still carries LegacyIssue; convert at the boundary.
  return IssueRenderer.renderWithoutReads(facts).map(issue =>
    toLegacyIssue(issue),
  );
}

function paramRef(
  systemId: number,
  identity: NamedNaturalId | undefined,
): EntityRef<'SpfModuleParameterDefinition'> {
  return identity
    ? {
        entityType: ENTITY_TYPE.SpfModuleParameterDefinition,
        systemId,
        identity,
      }
    : {entityType: ENTITY_TYPE.SpfModuleParameterDefinition, systemId};
}

function isDefined<T>(value: T | undefined): value is T {
  return value !== undefined;
}

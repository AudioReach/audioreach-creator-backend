/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {
  IssueSeverity,
  deriveCategoryFromSeverity,
} from '../../../../shared/issues/index.js';
import {ISSUE_CODE} from '../../../../shared/issues/operational-codes.js';
import {ENTITY_TYPE} from '../../../../shared/entity-type.js';
import type {EntityRef} from '../../../identity/entity-identity.js';
import type {IssueFact} from '../../../issues/issue-fact.js';
import {findCkvPolicyMismatches} from '../../../entities/usecase-data/module/ckv-policy.js';
import {FIX_COMMAND_TYPE} from '../../fix-command-types.js';
import type {ValidationRule} from '../../validation-rule.js';
import {VALIDATION_RULE_GROUP} from '../../validation-rule.js';
import type {ModuleValidationContext} from '../../validation-context.js';

type CkvParamsNotCommonFact = IssueFact<
  typeof ISSUE_CODE.MODULE_CKV_PARAMS_NOT_COMMON
>;

/** Inputs of one ARC-MOD-006 fact. */
export interface CkvParamsNotCommonInput {
  readonly module: EntityRef<'SpfModule'>;
  readonly ckv: EntityRef<'Ckv'>;
  /** Policy parameters the CKV lacks. The fix option adds these. */
  readonly missingParameters: readonly EntityRef<'SpfModuleParameterDefinition'>[];
  /** Parameters the CKV carries outside the policy (drift); no fix. */
  readonly extraParameters?: readonly EntityRef<'SpfModuleParameterDefinition'>[];
}

/**
 * Builds one ARC-MOD-006 fact. Shared by the SaveFile rule and the upload
 * builder, which sets `identity` on the references from parsed data.
 */
export function buildCkvParamsNotCommonFact(
  input: CkvParamsNotCommonInput,
): CkvParamsNotCommonFact {
  const severity = IssueSeverity.Warning;
  const {module, ckv, missingParameters, extraParameters} = input;
  return {
    code: ISSUE_CODE.MODULE_CKV_PARAMS_NOT_COMMON,
    severity,
    category: deriveCategoryFromSeverity(severity),
    impactedEntity: module,
    impactedUsecases: [],
    relatedEntities: {
      ckv,
      missingParameters,
      ...(extraParameters && extraParameters.length > 0
        ? {extraParameters}
        : {}),
    },
    fixOptions:
      missingParameters.length > 0
        ? [
            {
              id: 'add-missing-parameters',
              kind: 'ADD_MISSING_PARAMETERS',
              commandType: FIX_COMMAND_TYPE.AddCkvParameters,
              commandPayload: {
                spfModuleSystemId: String(module.systemId),
                parameterSystemIds: missingParameters.map(parameter =>
                  String(parameter.systemId),
                ),
              },
              requiredClientInputs: [],
              relatedEntities: {module},
            },
          ]
        : [],
  };
}

function paramRefs(
  ids: readonly number[],
): EntityRef<'SpfModuleParameterDefinition'>[] {
  return ids.map(systemId => ({
    entityType: ENTITY_TYPE.SpfModuleParameterDefinition,
    systemId,
  }));
}

/**
 * ARC-MOD-006 — CKV parameters not common to the module
 *
 * Every CKV of a module instance (zero CKV included) must carry exactly the
 * module's CKV policy parameters (REQ-POL-VAL-02). One warning per CKV that
 * lacks policy parameters or carries parameters outside the policy. The fix
 * option adds missing parameters to the module's CKV policy; extra parameters
 * have no fix.
 *
 * A module whose policy is empty is skipped: it has no parameter list to
 * compare against (for example a module uploaded with no CKVs).
 *
 * Groups: SAVE_FILE
 */
export class CkvParamsCommonRule implements ValidationRule<ModuleValidationContext> {
  readonly code = ISSUE_CODE.MODULE_CKV_PARAMS_NOT_COMMON;
  readonly defaultSeverity = IssueSeverity.Warning;
  readonly groups = [VALIDATION_RULE_GROUP.SaveFile];
  readonly requiredEntityTypes = [ENTITY_TYPE.SpfModule] as const;

  validate(context: ModuleValidationContext): CkvParamsNotCommonFact[] {
    const facts: CkvParamsNotCommonFact[] = [];

    for (const module of context.modules) {
      const policy = module.ckvSupportedParameterSystemIds;
      if (policy.length === 0) continue;

      const ckvs = module.ckvs.map(ckv => ({
        systemId: ckv.systemId,
        parameterSystemIds:
          context.ckvParameterSystemIds.get(ckv.systemId) ?? [],
      }));
      const moduleRef: EntityRef<'SpfModule'> = {
        entityType: ENTITY_TYPE.SpfModule,
        systemId: module.systemId,
      };
      for (const mismatch of findCkvPolicyMismatches(ckvs, policy)) {
        facts.push(
          buildCkvParamsNotCommonFact({
            module: moduleRef,
            ckv: {entityType: ENTITY_TYPE.Ckv, systemId: mismatch.ckvSystemId},
            missingParameters: paramRefs(mismatch.missing),
            extraParameters: paramRefs(mismatch.extra),
          }),
        );
      }
    }

    return facts;
  }
}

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
import {FIX_COMMAND_TYPE} from '../../fix-command-types.js';
import type {ValidationRule} from '../../validation-rule.js';
import {VALIDATION_RULE_GROUP} from '../../validation-rule.js';
import type {ModuleValidationContext} from '../../validation-context.js';

/**
 * ARC-MOD-005 — Zero-Key CKV Mixed With Non-Zero CKV Entries
 *
 * A module instance must not have a zero-key CKV entry when it also has one
 * or more non-zero CKV entries. A zero-key CKV entry
 * (valueDefinitionSystemIds.length === 0) is only valid when it is the sole
 * CKV entry for that module instance.
 *
 * Returns issue facts (design §5.8); the module is named when the facts are
 * rendered. impactedUsecases is empty until findUsecasesByFile() is built
 * (design §8.1, §5.10).
 *
 * Groups: SAVE_FILE
 */
export class ZeroCkvMixRule implements ValidationRule<ModuleValidationContext> {
  readonly code = ISSUE_CODE.MODULE_ZERO_CKV_MIX;
  readonly defaultSeverity = IssueSeverity.Error;
  readonly groups = [VALIDATION_RULE_GROUP.SaveFile];
  readonly requiredEntityTypes = [ENTITY_TYPE.SpfModule] as const;

  validate(
    context: ModuleValidationContext,
  ): IssueFact<typeof ISSUE_CODE.MODULE_ZERO_CKV_MIX>[] {
    const facts: IssueFact<typeof ISSUE_CODE.MODULE_ZERO_CKV_MIX>[] = [];

    for (const module of context.modules) {
      const zeroCkv = module.ckvs.find(
        ckv => ckv.valueDefinitionSystemIds.length === 0,
      );
      const nonZeroCount = module.ckvs.filter(
        ckv => ckv.valueDefinitionSystemIds.length > 0,
      ).length;
      if (!zeroCkv || nonZeroCount === 0) continue;

      const moduleRef: EntityRef<'SpfModule'> = {
        entityType: ENTITY_TYPE.SpfModule,
        systemId: module.systemId,
      };
      facts.push({
        code: this.code,
        severity: this.defaultSeverity,
        category: deriveCategoryFromSeverity(this.defaultSeverity),
        impactedEntity: moduleRef,
        impactedUsecases: [],
        relatedEntities: {
          zeroKeyCkv: {entityType: ENTITY_TYPE.Ckv, systemId: zeroCkv.systemId},
        },
        params: {nonZeroCount},
        fixOptions: [
          {
            id: 'remove-zero-ckv',
            kind: 'REMOVE_ZERO_CKV',
            commandType: FIX_COMMAND_TYPE.RemoveCkvs,
            commandPayload: {
              spfModuleSystemId: String(module.systemId),
              ckvSystemIds: [String(zeroCkv.systemId)],
            },
            requiredClientInputs: [],
            relatedEntities: {module: moduleRef},
          },
        ],
      });
    }

    return facts;
  }
}

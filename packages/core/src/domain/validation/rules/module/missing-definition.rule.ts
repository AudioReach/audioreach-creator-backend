/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {
  IssueSeverity,
  deriveCategoryFromSeverity,
} from '../../../../shared/issues/index.js';
import {ENTITY_TYPE} from '../../../../shared/entity-type.js';
import type {ValidationIssue} from '../../issue.js';
import {VALIDATION_RULE_GROUP} from '../../validation-rule.js';
import type {ModuleValidationContext} from '../../validation-context.js';
import {BinaryUtils} from '../../../../shared/utilities/binary-utils.js';

/**
 * ARC-MOD-001 — Missing Module Definition (This is stub created for reference)
 *
 * Checks that every SpfModule in the file references a definition that is
 * present in the loaded ACDB (definitions map). A module with a missing
 * definition cannot be configured or saved — this is a BLOCKING error.
 *
 * Not a `ValidationRule` and not run by the engine: ARC-MOD-001 is a type 1
 * upload issue reported by the module builder (design §7.1). It still
 * returns a legacy `ValidationIssue`; the upload orchestrator chapter
 * deletes this stub and its spec.
 */
export class MissingDefinitionRule {
  readonly code = 'ARC-MOD-001';
  readonly defaultSeverity = IssueSeverity.Error;
  readonly groups = [VALIDATION_RULE_GROUP.UploadFile];
  readonly requiredEntityTypes = [
    ENTITY_TYPE.SpfModule,
    ENTITY_TYPE.SpfModuleDefinition,
  ] as const;

  validate(context: ModuleValidationContext): ValidationIssue[] {
    const issues: ValidationIssue[] = [];

    for (const module of context.modules) {
      if (!context.definitions.has(module.definitionSystemId)) {
        const impactedUsecases = (
          context.usecasesByModuleSystemId.get(module.systemId) ?? []
        ).map(uc => uc.systemId);

        issues.push({
          code: this.code,
          name: 'Missing Module Definition',
          message:
            `Module '${module.alias ?? 'unknown'}' ` +
            `(${BinaryUtils.toHexString(module.systemId)}) references ` +
            `definition ${BinaryUtils.toHexString(module.definitionSystemId)} ` +
            `which is not present in the loaded ACDB.`,
          defaultSeverity: this.defaultSeverity,
          severity: this.defaultSeverity, // seed with default; preference-enforcer may escalate
          category: deriveCategoryFromSeverity(this.defaultSeverity),
          fixOptions: [],
          impactedEntity: {
            entityType: ENTITY_TYPE.SpfModule,
            systemId: module.systemId,
            displayName: module.alias,
          },
          impactedUsecases,
        });
      }
    }

    return issues;
  }
}

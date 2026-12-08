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
import type {IssueFact} from '../../../issues/issue-fact.js';
import type {ValidationRule} from '../../validation-rule.js';
import {VALIDATION_RULE_GROUP} from '../../validation-rule.js';
import type {ContainerValidationContext} from '../../validation-context.js';

/**
 * ARC-CON-001 — Missing Required Container Property
 *
 * Every container property definition in the file is required for every
 * container, so a container with no property data row for a definition is
 * reported. A row with a null payload counts as present; whether a payload
 * parses is ARC-CON-002's concern.
 *
 * Returns issue facts (design §5.8). The property definition is set with its
 * identity, so it is named without a read.
 *
 * Groups: SAVE_FILE
 *
 * TODO: add fix options and populate impactedUsecases once the fix command
 * and use case lookup exist (design §8.1).
 */
export class MissingContainerPropertyRule implements ValidationRule<ContainerValidationContext> {
  readonly code = ISSUE_CODE.CONTAINER_MISSING_PROPERTY;
  readonly defaultSeverity = IssueSeverity.Error;
  readonly groups = [VALIDATION_RULE_GROUP.SaveFile];
  readonly requiredEntityTypes = [
    ENTITY_TYPE.Container,
    ENTITY_TYPE.ContainerPropertyDefinition,
  ] as const;

  validate(
    context: ContainerValidationContext,
  ): IssueFact<typeof ISSUE_CODE.CONTAINER_MISSING_PROPERTY>[] {
    const facts: IssueFact<typeof ISSUE_CODE.CONTAINER_MISSING_PROPERTY>[] = [];

    for (const container of context.containers) {
      for (const propDef of context.propDefBySystemId.values()) {
        if (container.properties.has(propDef.systemId)) continue;

        facts.push({
          code: this.code,
          severity: this.defaultSeverity,
          category: deriveCategoryFromSeverity(this.defaultSeverity),
          impactedEntity: {
            entityType: ENTITY_TYPE.Container,
            systemId: container.systemId,
          },
          impactedUsecases: [],
          relatedEntities: {
            property: {
              entityType: ENTITY_TYPE.ContainerPropertyDefinition,
              systemId: propDef.systemId,
              identity: {name: propDef.name, naturalId: propDef.naturalId},
            },
          },
        });
      }
    }

    return facts;
  }
}

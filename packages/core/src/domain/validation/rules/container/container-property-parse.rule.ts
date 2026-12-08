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
 * Tells whether a payload parses against an `elementsStructure`. Supplied by
 * the application layer, because the parser lives there and domain code must
 * not import it.
 */
export type PayloadParses = (
  payload: Uint8Array,
  elementsStructure: string,
) => boolean;

/**
 * ARC-CON-002 — Container Property Payload Parse Failure
 *
 * A container property payload must parse according to the
 * `elementsStructure` of its property definition.
 *
 * Returns issue facts (design §5.8). The property definition is set with its
 * identity, so it is named without a read.
 *
 * Groups: SAVE_FILE
 */
export class ContainerPropertyParseRule implements ValidationRule<ContainerValidationContext> {
  readonly code = ISSUE_CODE.CONTAINER_PROPERTY_PARSE_FAILURE;
  readonly defaultSeverity = IssueSeverity.Error;
  readonly groups = [VALIDATION_RULE_GROUP.SaveFile];
  readonly requiredEntityTypes = [
    ENTITY_TYPE.Container,
    ENTITY_TYPE.ContainerPropertyDefinition,
  ] as const;

  constructor(private readonly payloadParses: PayloadParses) {}

  validate(
    context: ContainerValidationContext,
  ): IssueFact<typeof ISSUE_CODE.CONTAINER_PROPERTY_PARSE_FAILURE>[] {
    const facts: IssueFact<
      typeof ISSUE_CODE.CONTAINER_PROPERTY_PARSE_FAILURE
    >[] = [];

    for (const container of context.containers) {
      for (const [propDefSystemId, propValue] of container.properties) {
        const propDef = context.propDefBySystemId.get(propDefSystemId);
        if (!propDef) continue;

        const payload = propValue.getPayloadCopy();
        if (payload === null) continue;

        if (this.payloadParses(payload, propDef.elementsStructure)) continue;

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

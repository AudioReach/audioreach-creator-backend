/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {KeyDefinition} from '../../../../domain/entities/definitions/key-value/key-definition.js';
import type {NamedKeyValue} from '../../../../domain/identity/entity-identity.js';
import type {LegacyIssue} from '../../../../shared/issues/index.js';
import type {Issue} from '../../../issues/issue.js';

// Helpers for upload issues: the entities are not in the database yet, so
// facts are rendered without reads and converted to the upload's LegacyIssue.

/**
 * Project a rendered issue onto the legacy shape. `relatedEntities`, `params`
 * and fix-option `kind` are dropped; the message still names the entities.
 */
export function toLegacyIssue(issue: Issue): LegacyIssue {
  return {
    code: issue.code,
    message: issue.message,
    severity: issue.severity,
    ...(issue.category !== undefined ? {category: issue.category} : {}),
    ...(issue.impactedEntity
      ? {
          impactedEntity: {
            entityType: issue.impactedEntity.entityType,
            systemId: issue.impactedEntity.systemId,
            displayName: issue.impactedEntity.displayName,
          },
        }
      : {}),
    impactedUsecases: (issue.impactedUsecases ?? []).map(ref => ref.systemId),
    ...(issue.fixOptions && issue.fixOptions.length > 0
      ? {
          fixOptions: issue.fixOptions.map(option => ({
            systemId: option.id,
            description: option.description,
            commandType: option.commandType,
            commandPayload: {...option.commandPayload},
            requiredClientInputs: [...option.requiredClientInputs],
          })),
        }
      : {}),
  };
}

/** Value definition systemId → its named key:value pair. */
export function indexValues(
  keyDefinitions: readonly KeyDefinition[],
): Map<number, NamedKeyValue> {
  const result = new Map<number, NamedKeyValue>();
  for (const key of keyDefinitions) {
    const keyIdentity = {name: key.name, naturalId: key.naturalId};
    for (const value of key.values) {
      result.set(value.systemId, {
        key: keyIdentity,
        value: {name: value.name, naturalId: value.naturalId},
      });
    }
  }
  return result;
}

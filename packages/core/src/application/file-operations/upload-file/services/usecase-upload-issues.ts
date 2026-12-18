/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {KeyDefinition} from '../../../../domain/entities/definitions/key-value/key-definition.js';
import type {UseCase} from '../../../../domain/entities/usecase-data/usecase/usecase.js';
import type {UsecaseType} from '../../../../domain/entities/usecase-data/usecase/usecase-type.js';
import type {EntityRef} from '../../../../domain/identity/entity-identity.js';
import type {IssueFact} from '../../../../domain/issues/issue-fact.js';
import {ENTITY_TYPE} from '../../../../shared/entity-type.js';
import {
  IssueSeverity,
  deriveCategoryFromSeverity,
  type LegacyIssue,
} from '../../../../shared/issues/index.js';
import {ISSUE_CODE} from '../../../../shared/issues/operational-codes.js';
import {IssueRenderer} from '../../../issues/issue-renderer.js';
import {indexValues, toLegacyIssue} from './upload-issue-rendering.js';

type UsecaseTypeNotInUiMetadataFact = IssueFact<
  typeof ISSUE_CODE.USECASE_TYPE_NOT_IN_UI_METADATA
>;

/**
 * Builds one ARC-UC-001 fact: no ui-metadata.json usecase matches the use
 * case, so the import set its type from its data links.
 */
export function buildUsecaseTypeNotInUiMetadataFact(
  usecase: EntityRef<'UseCase'>,
  assignedType: UsecaseType,
): UsecaseTypeNotInUiMetadataFact {
  const severity = IssueSeverity.Error;
  return {
    code: ISSUE_CODE.USECASE_TYPE_NOT_IN_UI_METADATA,
    severity,
    category: deriveCategoryFromSeverity(severity),
    impactedEntity: usecase,
    impactedUsecases: [usecase],
    params: {assignedType},
  };
}

/**
 * Reports every uploaded use case whose type was derived from its data links
 * because ui-metadata.json has no matching usecase (ARC-UC-001). The issue
 * does not block the upload; the user checks the type in the use-case
 * designer.
 *
 * The use cases are not in the database yet, so each reference carries its
 * identity from the parsed key definitions and the facts are rendered without
 * reads. A use case with a value the definitions do not hold falls back to
 * its systemId.
 */
export function buildUsecaseUploadIssues(
  usecasesWithDerivedType: readonly UseCase[],
  keyDefinitions: readonly KeyDefinition[],
): LegacyIssue[] {
  if (usecasesWithDerivedType.length === 0) return [];
  const valuesById = indexValues(keyDefinitions);

  const facts = usecasesWithDerivedType.map(usecase => {
    const gkv = usecase.keyVector.valueSystemIds.map(id => valuesById.get(id));
    const ref: EntityRef<'UseCase'> = gkv.every(value => value !== undefined)
      ? {
          entityType: ENTITY_TYPE.UseCase,
          systemId: usecase.systemId,
          identity: {...(usecase.alias ? {alias: usecase.alias} : {}), gkv},
        }
      : {entityType: ENTITY_TYPE.UseCase, systemId: usecase.systemId};
    return buildUsecaseTypeNotInUiMetadataFact(ref, usecase.type);
  });

  // The upload IssueCollector still carries LegacyIssue; convert at the boundary.
  return IssueRenderer.renderWithoutReads(facts).map(issue =>
    toLegacyIssue(issue),
  );
}

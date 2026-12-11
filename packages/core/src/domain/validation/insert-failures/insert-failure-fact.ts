/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {EntityRef} from '../../identity/entity-identity.js';
import type {IssueFact} from '../../issues/issue-fact.js';
import {IssueCategory, IssueSeverity} from '../../../shared/issues/severity.js';
import type {
  InsertFailurePart,
  InsertFailureReason,
} from './insert-failure-reason.js';
import {FIX_COMMAND_TYPE} from '../fix-command-types.js';
import {
  buildUploadIssueKey,
  insertFailureRecordKey,
} from '../upload/upload-issue-key.js';
import {
  INSERT_FAILURE,
  type InsertedEntityType,
  type InsertFailureCode,
} from './insert-failure-codes.js';

/**
 * How a refused row is named (§5.8 "Naming entities during upload"). The
 * upload holds the row in memory, so every name comes from the file; nothing
 * is read from the DB. Every field is empty when the row was not found.
 */
export interface InsertFailureNaming {
  /** The row as a reference with its identity; only for an entity type that has an identity type. */
  readonly impactedEntity?: EntityRef;
  /** The row's name from the file; only for an entity type without an identity type. */
  readonly name?: string;
  /** The row's natural ID from the file; only for an entity type without an identity type. */
  readonly naturalId?: number;
}

/**
 * The issue fact for one row the DB refused during upload (§5.9.6).
 *
 * The code comes from the entity type. The key is the code plus the row's
 * systemId in hex, and the single RESOLVE fix carries the same key, so
 * applying it removes this one stored issue (§5.9.3, §5.9.7).
 *
 * @param entityType  The refused row's entity type.
 * @param systemId    The systemId the builder gave the refused row.
 * @param reason      Why the DB refused the row; from the first failure in
 *                    `BulkInsertError.failures`. Never includes DB error text.
 * @param part        The child part refused, when a child row was refused
 *                    rather than the aggregate's own row; from `failures[0].part`.
 * @param naming      How the row is named; `{}` when it was not found.
 */
export function insertFailureFact(
  entityType: InsertedEntityType,
  systemId: number,
  reason: InsertFailureReason,
  part: InsertFailurePart | undefined,
  naming: InsertFailureNaming,
): IssueFact<InsertFailureCode> {
  const code = INSERT_FAILURE[entityType];
  const uploadIssueKey = buildUploadIssueKey(
    code,
    insertFailureRecordKey(systemId),
  );
  const {impactedEntity, name, naturalId} = naming;
  return {
    code,
    severity: IssueSeverity.Fatal,
    category: IssueCategory.DataLoss,
    ...(impactedEntity && {impactedEntity}),
    impactedUsecases: [],
    params: {
      reason,
      ...(part !== undefined && {part}),
      uploadIssueKey,
      ...(name !== undefined && {name}),
      ...(naturalId !== undefined && {naturalId}),
    },
    fixOptions: [
      {
        id: 'resolve-upload-issue',
        kind: 'RESOLVE',
        commandType: FIX_COMMAND_TYPE.ResolveUploadIssue,
        commandPayload: {uploadIssueKey},
        requiredClientInputs: [],
      },
    ],
  };
}

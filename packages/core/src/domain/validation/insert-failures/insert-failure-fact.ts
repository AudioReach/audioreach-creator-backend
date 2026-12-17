/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {
  ControlPortRef,
  DataPortRef,
  EntityRef,
} from '../../identity/entity-identity.js';
import type {IssueFact} from '../../issues/issue-fact.js';
import {ISSUE_CODE} from '../../../shared/issues/operational-codes.js';
import {IssueCategory, IssueSeverity} from '../../../shared/issues/severity.js';
import {
  INSERT_FAILURE_OUTCOME,
  type InsertFailureOutcome,
  type InsertFailurePart,
  type InsertFailureReason,
} from './insert-failure-reason.js';
import {FIX_COMMAND_TYPE} from '../fix-command-types.js';
import {
  buildUploadIssueKey,
  insertFailureRecordKey,
} from '../upload/upload-issue-key.js';
import {
  INSERT_FAILURE,
  type InsertFailureCode,
  type InsertedRowEntityType,
  type RowInsertFailureCode,
} from './insert-failure-codes.js';

/** One aggregate of which the DB refused one or more rows. */
export interface InsertFailure {
  /** The systemId the builder gave the aggregate; used only in the issue key. */
  readonly systemId: number;
  /** Why the DB refused the row; from the first failure of the aggregate. Never includes DB error text. */
  readonly reason: InsertFailureReason;
  /** The child part refused, when the first failure is a child row; from the first failure. */
  readonly part?: InsertFailurePart;
  /** Whether the entity is in the DB; from `BulkInsertError.parentSaved`. */
  readonly outcome: InsertFailureOutcome;
}

/**
 * How an entity of which the DB refused a row is named. The upload holds
 * the entity in memory, so every name comes from the file; nothing is read
 * from the DB. Every field is empty when the entity was not found.
 */
export interface InsertFailureNaming {
  /**
   * The entity as a reference, with its identity when it can be built; only
   * for an entity type that has an identity type. Used only when the entity
   * is in the DB.
   */
  readonly reference?: EntityRef;
  /** The entity's name from the file; used when the reference is not. */
  readonly name?: string;
  /** The entity's natural ID from the file; used when the reference is not. */
  readonly naturalId?: number;
}

/** One end of a link of which the DB refused a row. Empty when the end is not known. */
export interface InsertFailureLinkEnd<P extends DataPortRef | ControlPortRef> {
  /** The end's port, named with its module or subsystem; set only when the end is confirmed stored. */
  readonly port?: P;
  /** The module or subsystem instance ID from the file; set when `port` is not set and the end is known. */
  readonly instanceId?: number;
  /** The port ID from the file; set with `instanceId`. */
  readonly portId?: number;
}

/** How a data link of which the DB refused a row is named. */
export interface DataLinkInsertFailureNaming {
  /** The link as a reference; used only when the link is in the DB. */
  readonly reference: EntityRef<'DataLink'>;
  /** The link's source end. */
  readonly source: InsertFailureLinkEnd<DataPortRef>;
  /** The link's destination end. */
  readonly destination: InsertFailureLinkEnd<DataPortRef>;
}

/** How a control link of which the DB refused a row is named. */
export interface ControlLinkInsertFailureNaming {
  /** The link as a reference; used only when the link is in the DB. */
  readonly reference: EntityRef<'ControlLink'>;
  /** The link's first peer. */
  readonly peer1: InsertFailureLinkEnd<ControlPortRef>;
  /** The link's second peer. */
  readonly peer2: InsertFailureLinkEnd<ControlPortRef>;
}

/**
 * The issue fact for one entity, other than a link, of which the DB refused
 * a row during upload.
 *
 * The entity is `impactedEntity` only when it is in the DB and its type has
 * an identity type. Otherwise it is named through `params` with the file's
 * values, because the builder's systemId of an entity that is not in the DB
 * points to no row.
 *
 * @param entityType  The entity type.
 * @param failure     What the DB refused and whether the entity is in the DB.
 * @param naming      How the entity is named; `{}` when it was not found.
 */
export function insertFailureFact(
  entityType: InsertedRowEntityType,
  failure: InsertFailure,
  naming: InsertFailureNaming,
): IssueFact<RowInsertFailureCode> {
  const code = INSERT_FAILURE[entityType];
  const {reference, name, naturalId} = naming;
  const impactedEntity =
    failure.outcome === INSERT_FAILURE_OUTCOME.MISSING_DATA
      ? reference
      : undefined;
  return {
    ...commonFields(code, failure),
    ...(impactedEntity && {impactedEntity}),
    params: {
      ...commonParams(code, failure),
      ...(!impactedEntity && name !== undefined && {name}),
      ...(!impactedEntity && naturalId !== undefined && {naturalId}),
    },
  };
}

/**
 * The issue fact for a data link of which the DB refused a row during
 * upload. The link is named by its two ends; it is `impactedEntity` only
 * when it is in the DB.
 */
export function dataLinkInsertFailureFact(
  failure: InsertFailure,
  naming: DataLinkInsertFailureNaming,
): IssueFact<typeof ISSUE_CODE.INSERT_FAILURE_DATA_LINK> {
  const code = ISSUE_CODE.INSERT_FAILURE_DATA_LINK;
  const {source, destination} = naming;
  return {
    ...commonFields(code, failure),
    ...(failure.outcome === INSERT_FAILURE_OUTCOME.MISSING_DATA && {
      impactedEntity: naming.reference,
    }),
    relatedEntities: {
      ...(source.port && {sourcePort: source.port}),
      ...(destination.port && {destinationPort: destination.port}),
    },
    params: {
      ...commonParams(code, failure),
      ...(source.instanceId !== undefined && {
        sourceInstanceId: source.instanceId,
      }),
      ...(source.portId !== undefined && {sourcePortId: source.portId}),
      ...(destination.instanceId !== undefined && {
        destinationInstanceId: destination.instanceId,
      }),
      ...(destination.portId !== undefined && {
        destinationPortId: destination.portId,
      }),
    },
  };
}

/**
 * The issue fact for a control link of which the DB refused a row during
 * upload. The link is named by its two peers; it is `impactedEntity` only
 * when it is in the DB.
 */
export function controlLinkInsertFailureFact(
  failure: InsertFailure,
  naming: ControlLinkInsertFailureNaming,
): IssueFact<typeof ISSUE_CODE.INSERT_FAILURE_CONTROL_LINK> {
  const code = ISSUE_CODE.INSERT_FAILURE_CONTROL_LINK;
  const {peer1, peer2} = naming;
  return {
    ...commonFields(code, failure),
    ...(failure.outcome === INSERT_FAILURE_OUTCOME.MISSING_DATA && {
      impactedEntity: naming.reference,
    }),
    relatedEntities: {
      ...(peer1.port && {peer1Port: peer1.port}),
      ...(peer2.port && {peer2Port: peer2.port}),
    },
    params: {
      ...commonParams(code, failure),
      ...(peer1.instanceId !== undefined && {
        peer1InstanceId: peer1.instanceId,
      }),
      ...(peer1.portId !== undefined && {peer1PortId: peer1.portId}),
      ...(peer2.instanceId !== undefined && {
        peer2InstanceId: peer2.instanceId,
      }),
      ...(peer2.portId !== undefined && {peer2PortId: peer2.portId}),
    },
  };
}

/**
 * The fields every ARC-INSERT-* fact has. The key is the code plus the
 * builder's systemId in hex, and the single RESOLVE fix carries the same
 * key, so applying it removes this one stored issue.
 */
function commonFields<C extends InsertFailureCode>(
  code: C,
  failure: InsertFailure,
) {
  const uploadIssueKey = issueKey(code, failure);
  return {
    code,
    severity: IssueSeverity.Fatal,
    category: IssueCategory.DataLoss,
    impactedUsecases: [],
    fixOptions: [
      {
        id: 'resolve-upload-issue',
        kind: 'RESOLVE' as const,
        commandType: FIX_COMMAND_TYPE.ResolveUploadIssue,
        commandPayload: {uploadIssueKey},
        requiredClientInputs: [],
        params: {outcome: failure.outcome},
      },
    ],
  };
}

/** The params every ARC-INSERT-* fact has. */
function commonParams(code: InsertFailureCode, failure: InsertFailure) {
  return {
    reason: failure.reason,
    ...(failure.part !== undefined && {part: failure.part}),
    outcome: failure.outcome,
    uploadIssueKey: issueKey(code, failure),
  };
}

function issueKey(code: InsertFailureCode, failure: InsertFailure): string {
  return buildUploadIssueKey(code, insertFailureRecordKey(failure.systemId));
}

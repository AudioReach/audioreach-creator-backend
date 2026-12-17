/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {ReferencedComponents, UsecaseSgkvAssignment} from '@arc/core';
import {CHANGE_OPERATION, SOURCE} from '@arc/core';
import type {EditActionRow} from '../../entity-schema/edit-session/edit-action.schema.js';
import {ENTITY_NAMES} from '../../entity-schema/entity-table-names.js';

/*
 * Readers for the routing fields that a UseCase edit-action payload carries
 * but the UseCase table has no column for. A malformed field reads as absent.
 */

function isSystemIdArray(candidate: unknown): candidate is number[] {
  return (
    Array.isArray(candidate) &&
    candidate.every(
      item => typeof item === 'number' && Number.isSafeInteger(item),
    )
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Recognizes a metadata-only MANUAL root UPDATE, such as a Keep confirmation.
 * `referencedComponents` is pending-edit metadata, not a UseCase table column.
 * Requiring it to be the only payload field excludes real column updates such
 * as `type` or `alias`, allowing commit to consume this row without an empty
 * database UPDATE.
 *
 * This describes only the root row: membership/pair rows may still contain real
 * changes. It checks payload shape, not whether referenced components exist;
 * normal dependency validation checks their existence separately.
 */
export function isUsecaseConfirmation(row: EditActionRow): boolean {
  const payload = row.newValue;
  return (
    row.targetTable === ENTITY_NAMES.UseCase &&
    row.operation === CHANGE_OPERATION.Update &&
    row.source === SOURCE.Manual &&
    row.aggregateId === row.targetSystemId &&
    row.fieldPath === null &&
    isRecord(payload) &&
    Object.keys(payload).length === 1 &&
    parseReferencedComponents(payload) !== null
  );
}

/** Reads `referencedComponents`; `null` when it is absent or malformed. */
export function parseReferencedComponents(
  value: Record<string, unknown>,
): ReferencedComponents | null {
  const payload = value.referencedComponents;
  if (!isRecord(payload)) return null;
  if (
    !isSystemIdArray(payload.sgSystemIds) ||
    !isSystemIdArray(payload.dataLinkSystemIds) ||
    !isSystemIdArray(payload.controlLinkSystemIds)
  ) {
    return null;
  }

  return {
    sgSystemIds: [...payload.sgSystemIds],
    dataLinkSystemIds: [...payload.dataLinkSystemIds],
    controlLinkSystemIds: [...payload.controlLinkSystemIds],
  };
}

/**
 * Reads `sgkvAssignments`; `undefined` when the payload has none. Malformed
 * entries are dropped.
 */
export function parseSgkvAssignments(
  value: Record<string, unknown>,
): UsecaseSgkvAssignment[] | undefined {
  const payload = value.sgkvAssignments;
  if (!Array.isArray(payload)) return undefined;
  return payload.flatMap(entry =>
    isRecord(entry) &&
    typeof entry.subgraphSystemId === 'number' &&
    Number.isSafeInteger(entry.subgraphSystemId) &&
    isSystemIdArray(entry.valueDefinitionSystemIds)
      ? [
          {
            subgraphSystemId: entry.subgraphSystemId,
            valueDefinitionSystemIds: [...entry.valueDefinitionSystemIds],
          },
        ]
      : [],
  );
}

/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {ReferencedComponents, UsecaseSgkvAssignment} from '@arc/core';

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

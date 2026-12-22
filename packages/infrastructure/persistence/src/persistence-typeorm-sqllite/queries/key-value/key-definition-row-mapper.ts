/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {KeyDefinitionReadModel} from '@arc/core';
import type {OverlaidKeyDefinition} from '../../fetchers/definitions/key-value/key-value-definition-fetcher.js';

/**
 * Pure overlaid-row → read model mapper for KeyDefinition, shared by any
 * query service that embeds key definitions (KeyValueDefQueryService,
 * TagDefinitionQueryService). Accepts OverlaidKeyDefinition (from
 * KeyValueDefinitionFetcher) rather than the TypeORM KeyDefinitionRow so it
 * works with the overlay result directly — no DB audit fields needed.
 *
 * Kept as a standalone function — not a method on either service — so callers
 * don't need a service instance dependency just to map a row they've already
 * fetched and overlaid.
 */
export function toKeyDefinitionReadModel(
  row: OverlaidKeyDefinition,
): KeyDefinitionReadModel {
  const hasCHeaderAttributes =
    row.enumMember != null ||
    row.enumName != null ||
    row.calKeyEnumMember != null ||
    row.graphKeyEnumMember != null;

  return {
    systemId: row.systemId,
    naturalId: row.naturalId,
    name: row.name,
    description: row.description ?? undefined,
    isCalibrationKey: row.isCalibrationKey ?? undefined,
    isGraphKey: row.isGraphKey ?? undefined,
    isVoice: row.isVoice ?? undefined,
    isDynamic: row.isDynamic ?? undefined,
    specialityKeyValue: row.specialityKeyValue ?? undefined,
    ...(hasCHeaderAttributes && {
      cHeaderAttributes: {
        enumMember: row.enumMember ?? undefined,
        enumName: row.enumName ?? undefined,
        calKeyEnumMember: row.calKeyEnumMember ?? undefined,
        graphKeyEnumMember: row.graphKeyEnumMember ?? undefined,
      },
    }),
    values: (row.values ?? []).map(v => ({
      systemId: v.systemId,
      naturalId: v.naturalId,
      name: v.name,
      description: v.description ?? undefined,
      enumMember: v.enumMember ?? undefined,
      specialValue: v.specialValue ?? undefined,
    })),
  };
}

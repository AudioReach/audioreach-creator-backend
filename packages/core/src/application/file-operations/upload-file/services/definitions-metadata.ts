/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {JsonObject} from '../../../../shared/types/json-types.js';
import {
  DEFINITION_BLOCK_NAMES,
  FILE_NAMES,
} from '../../shared/constants/definition-block-names.js';

const BLOCK_NAMES = new Set<string>(Object.values(DEFINITION_BLOCK_NAMES));

/** definitions.json split into its definition arrays and everything else. */
export interface SplitDefinitions {
  blocks: Record<string, JsonObject[]>;
  /**
   * Every top-level key that is not a definition block (e.g. `version`,
   * `platform`), kept verbatim so save writes back what the source had.
   */
  metadata: Record<string, unknown>;
}

/**
 * Split definitions.json into the definition blocks and the other top-level
 * keys. `version` ({major, minor}) and `platform` ({id, name}) must be present;
 * other non-block keys are carried as they are.
 */
export function splitDefinitionsJson(
  raw: Record<string, unknown>,
): SplitDefinitions {
  const blocks: Record<string, JsonObject[]> = {};
  const metadata: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (BLOCK_NAMES.has(key)) {
      blocks[key] = value as JsonObject[];
    } else {
      metadata[key] = value;
    }
  }
  requireVersion(metadata.version);
  requirePlatform(metadata.platform);
  return {blocks, metadata};
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function requireVersion(value: unknown): void {
  if (
    !isObject(value) ||
    !Number.isInteger(value.major) ||
    !Number.isInteger(value.minor)
  ) {
    throw new Error(
      `Upload: ${FILE_NAMES.DEFINITIONS_JSON} has no valid version {major, minor}: ${JSON.stringify(value)}`,
    );
  }
}

function requirePlatform(value: unknown): void {
  if (
    !isObject(value) ||
    typeof value.id !== 'string' ||
    typeof value.name !== 'string'
  ) {
    throw new Error(
      `Upload: ${FILE_NAMES.DEFINITIONS_JSON} has no valid platform {id, name}: ${JSON.stringify(value)}`,
    );
  }
}

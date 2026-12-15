/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {BadRequestException} from '@nestjs/common';

/** Parse optional comma-separated port system IDs. */
export function parsePortSystemIds(
  value?: string,
): readonly number[] | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string') {
    throw new BadRequestException(
      'portSystemIds must be a comma-separated list of numeric system IDs',
    );
  }

  // Validate every element so empty entries cannot broaden the query.
  const portSystemIds = value
    .split(',')
    .map(port => parseRequiredSystemId(port, 'portSystemIds'));
  return [...new Set(portSystemIds)];
}

export function parseRequiredSystemId(value: string, name: string): number {
  if (typeof value !== 'string') {
    throw new BadRequestException(`${name} must be a valid numeric system ID`);
  }
  const trimmed = value.trim();
  if (trimmed.length === 0 || !/^\d+$/.test(trimmed)) {
    throw new BadRequestException(`${name} must be a valid numeric system ID`);
  }

  const parsed = Number(trimmed);
  if (!Number.isSafeInteger(parsed)) {
    throw new BadRequestException(`${name} must be a valid numeric system ID`);
  }
  return parsed;
}

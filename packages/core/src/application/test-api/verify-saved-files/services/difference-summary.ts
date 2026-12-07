/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {
  DifferencePattern,
  FileDifference,
} from '../dto/verify-saved-files.dto.js';
import {splitPath} from './file-difference.js';

const MAX_SAMPLES = 3;

/**
 * Replace every key value in a path with `*`, keeping key names:
 * `tag[sg=0xb0000002,tag=0xc000002b]` becomes `tag[sg=*,tag=*]` and
 * `keyCombo[0x00000001,0x00000002]` becomes `keyCombo[*]`. The result is a
 * valid expected-difference path that matches the original path.
 */
export function toPathPattern(path: string): string {
  return splitPath(path)
    .map(segment => {
      const open = segment.indexOf('[');
      if (open === -1 || !segment.endsWith(']')) return segment;
      const key = segment.slice(open + 1, -1);
      return `${segment.slice(0, open)}[${keyPattern(key)}]`;
    })
    .join('.');
}

const KEY_NAME = /^\w+=/;

/**
 * `sg=0x1,tag=0x2` becomes `sg=*,tag=*`; a value may itself contain commas
 * (`keys=0x1,0x2,values=0x3` becomes `keys=*,values=*`). An unnamed key
 * becomes `*`.
 */
function keyPattern(key: string): string {
  const parts = key.split(',');
  if (!KEY_NAME.test(parts[0])) return '*';
  return parts
    .filter(part => KEY_NAME.test(part))
    .map(part => `${part.slice(0, part.indexOf('='))}=*`)
    .join(',');
}

/**
 * Group one file's differences by domain, then by kind and path pattern, so
 * a large number of similar differences reads as a few lines.
 */
export function summarizeDifferences(
  differences: readonly FileDifference[],
  unexpected: readonly FileDifference[],
): Record<string, DifferencePattern[]> {
  const unexpectedSet = new Set(unexpected);
  const summary: Record<string, DifferencePattern[]> = {};
  const byKey = new Map<string, DifferencePattern>();

  for (const difference of differences) {
    const pathPattern = toPathPattern(difference.path);
    const key = `${difference.domain}\n${difference.kind}\n${pathPattern}`;
    let pattern = byKey.get(key);
    if (!pattern) {
      pattern = {
        kind: difference.kind,
        pathPattern,
        count: 0,
        unexpectedCount: 0,
        samples: [],
      };
      byKey.set(key, pattern);
      const domainPatterns = summary[difference.domain] ?? [];
      domainPatterns.push(pattern);
      summary[difference.domain] = domainPatterns;
    }
    pattern.count++;
    if (unexpectedSet.has(difference)) pattern.unexpectedCount++;
    if (pattern.samples.length < MAX_SAMPLES) pattern.samples.push(difference);
  }

  return summary;
}

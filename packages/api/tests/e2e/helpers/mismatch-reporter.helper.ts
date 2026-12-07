/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {
  formatFileDifference,
  type AcdbComparisonResult,
  type AwspComparisonResult,
  type FileDifference,
} from '@arc/core';

export function summarizeDifferencesByDomain(
  file: string,
  differences: readonly FileDifference[],
): {summary: string; groups: string} {
  const byDomain = new Map<string, FileDifference[]>();
  for (const d of differences) {
    const group = byDomain.get(d.domain) ?? [];
    group.push(d);
    byDomain.set(d.domain, group);
  }

  const sorted = [...byDomain.entries()].sort(
    ([, a], [, b]) => b.length - a.length,
  );

  const summary = sorted
    .map(([domain, group]) => `  [${file}] ${domain}: ${group.length}`)
    .join('\n');

  const groups = sorted
    .map(
      ([domain, group]) =>
        `[${file}] ${domain} (${group.length})\n` +
        group.map(d => `  - ${formatFileDifference(file, d)}`).join('\n'),
    )
    .join('\n\n');

  return {summary, groups};
}

export function buildMismatchReport(
  acdbResult: AcdbComparisonResult,
  awspResult: AwspComparisonResult,
): string {
  const total = acdbResult.differences.length + awspResult.differences.length;
  const allNotes = [
    ...acdbResult.unsupportedDomainNotes,
    ...awspResult.unsupportedDomainNotes,
  ];

  const lines: string[] = [
    `ACDB + AWSP comparison report — ${new Date().toISOString()}`,
    `Total differences: ${total} ` +
      `(acdb: ${acdbResult.differences.length}, awsp: ${awspResult.differences.length})`,
  ];

  if (total > 0) {
    const acdb = summarizeDifferencesByDomain('acdb', acdbResult.differences);
    const awsp = summarizeDifferencesByDomain('awsp', awspResult.differences);
    lines.push(
      '',
      'Summary by domain:',
      [acdb.summary, awsp.summary].filter(Boolean).join('\n'),
      '',
      'Details by domain:',
      [acdb.groups, awsp.groups].filter(Boolean).join('\n\n'),
    );
  } else {
    lines.push('', 'No differences found — files are semantically identical.');
  }

  if (allNotes.length > 0) {
    lines.push(
      '',
      'Known gaps (not failures):',
      allNotes.map(n => `  ${n}`).join('\n'),
    );
  }

  return lines.join('\n');
}

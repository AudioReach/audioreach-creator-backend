/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {
  FileDifference,
  FileDifferenceValue,
} from '../dto/verify-saved-files.dto.js';

/**
 * Builders for {@link FileDifference} values, shared by the ACDB and AWSP
 * comparators so every path and value has one canonical form:
 *
 * - A path is segments joined by `.`; a segment is `name` or `name[key]`.
 * - Numeric keys are lowercase hex padded to 8 digits (`0x0000400b`).
 * - Binary payloads are lowercase hex strings (`"0x01000000"`).
 */

/** Lowercase hex, padded to 8 digits: `0x0000400b`. */
export function hex(value: number): string {
  return `0x${value.toString(16).padStart(8, '0')}`;
}

/** A comma-separated list of hex ids: `0x00000001,0x00000002`. */
export function hexList(values: readonly number[]): string {
  return values.map(value => hex(value)).join(',');
}

/** Bytes as a lowercase hex string, or null when there is no payload. */
export function bytesToHex(
  bytes: Uint8Array | null | undefined,
): string | null {
  if (!bytes) return null;
  let text = '0x';
  for (const byte of bytes) text += byte.toString(16).padStart(2, '0');
  return text;
}

/** `name[key]`. */
export function keyed(name: string, key: string): string {
  return `${name}[${key}]`;
}

/** Join path segments with `.`, skipping empty ones. */
export function joinPath(...segments: string[]): string {
  return segments.filter(s => s.length > 0).join('.');
}

/**
 * Split a path into its `.`-separated segments. Dots inside `[...]` keys are
 * kept with their segment.
 */
export function splitPath(path: string): string[] {
  const segments: string[] = [];
  let depth = 0;
  let current = '';
  for (const char of path) {
    if (char === '[') depth++;
    if (char === ']') depth = Math.max(0, depth - 1);
    if (char === '.' && depth === 0) {
      segments.push(current);
      current = '';
      continue;
    }
    current += char;
  }
  segments.push(current);
  return segments;
}

/** Present only in the saved file. */
export function added(
  domain: string,
  path: string,
  saved?: FileDifferenceValue,
): FileDifference {
  return saved === undefined
    ? {domain, path, kind: 'added'}
    : {domain, path, kind: 'added', saved};
}

/** Present only in the original file. */
export function removed(
  domain: string,
  path: string,
  original?: FileDifferenceValue,
): FileDifference {
  return original === undefined
    ? {domain, path, kind: 'removed'}
    : {domain, path, kind: 'removed', original};
}

/** Present in both files with different values. */
export function modified(
  domain: string,
  path: string,
  original: FileDifferenceValue,
  saved: FileDifferenceValue,
): FileDifference {
  return {domain, path, kind: 'modified', original, saved};
}

/**
 * Report an element that may be missing from either file: `added` when only
 * the saved file has it, `removed` when only the original has it, nothing
 * otherwise.
 */
export function presence(
  domain: string,
  path: string,
  inOriginal: boolean,
  inSaved: boolean,
): FileDifference[] {
  if (inOriginal === inSaved) return [];
  return [inOriginal ? removed(domain, path) : added(domain, path)];
}

const MAX_VALUE_TEXT = 80;

function valueText(value: FileDifferenceValue | undefined): string {
  const text = JSON.stringify(value) ?? 'undefined';
  return text.length > MAX_VALUE_TEXT
    ? `${text.slice(0, MAX_VALUE_TEXT)}…`
    : text;
}

/**
 * One line for logs and test failure messages, e.g.
 * `[acdb] subgraphData modified subgraph[0xb0000002]...: 0x01 -> 0x00`.
 */
export function formatFileDifference(
  file: string,
  difference: FileDifference,
): string {
  const {domain, path, kind} = difference;
  const head = `[${file}] ${domain} ${kind} ${path}`;
  const hasOriginal = 'original' in difference;
  const hasSaved = 'saved' in difference;
  if (hasOriginal && hasSaved) {
    return `${head}: ${valueText(difference.original)} -> ${valueText(difference.saved)}`;
  }
  if (hasOriginal) return `${head}: was ${valueText(difference.original)}`;
  if (hasSaved) return `${head}: now ${valueText(difference.saved)}`;
  return head;
}

/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {
  ExpectationMatchCount,
  ExpectedDifference,
  FileDifference,
  FileDifferenceValue,
} from '../dto/verify-saved-files.dto.js';
import {splitPath} from './file-difference.js';

/** Result of matching one file's differences against its expectations. */
export interface ExpectationMatch {
  /** Differences that match no expectation. */
  unexpected: FileDifference[];
  /**
   * Expectations, unchanged, that match no difference, or (with `count`) not
   * exactly `count` differences.
   */
  unmatchedExpectations: ExpectedDifference[];
  /** Every expectation with the number of differences it matched. */
  expectationMatches: ExpectationMatchCount[];
}

/**
 * Match the differences found in one file against the differences a test
 * expects for that file.
 *
 * A difference matches an expectation when the domain and kind are equal,
 * the path matches the expectation's path pattern, and `original`/`saved`
 * are equal to the expectation's values when the expectation has them.
 * Every difference must match some expectation, and every expectation must
 * match at least one difference, or exactly `count` when it has a `count`.
 */
export function matchExpectedDifferences(
  differences: readonly FileDifference[],
  expectations: readonly ExpectedDifference[],
): ExpectationMatch {
  const matchers = expectations.map(expectation => ({
    expectation,
    pathMatches: compilePathPattern(expectation.path),
    matchedCount: 0,
  }));

  const unexpected: FileDifference[] = [];
  for (const difference of differences) {
    let expected = false;
    for (const matcher of matchers) {
      if (
        matcher.pathMatches(difference.path) &&
        expectationMatches(matcher.expectation, difference)
      ) {
        matcher.matchedCount += 1;
        expected = true;
      }
    }
    if (!expected) unexpected.push(difference);
  }

  return {
    unexpected,
    unmatchedExpectations: matchers
      .filter(m =>
        m.expectation.count === undefined
          ? m.matchedCount === 0
          : m.matchedCount !== m.expectation.count,
      )
      .map(m => m.expectation),
    expectationMatches: matchers.map(m => ({
      expectation: m.expectation,
      matchedCount: m.matchedCount,
    })),
  };
}

function expectationMatches(
  expectation: ExpectedDifference,
  difference: FileDifference,
): boolean {
  if (expectation.domain !== difference.domain) return false;
  if (expectation.kind !== difference.kind) return false;
  if (
    expectation.original !== undefined &&
    !jsonValuesEqual(expectation.original, difference.original)
  ) {
    return false;
  }
  if (
    expectation.saved !== undefined &&
    !jsonValuesEqual(expectation.saved, difference.saved)
  ) {
    return false;
  }
  return true;
}

/**
 * Compile a path pattern into a predicate. `**` as a whole segment matches
 * any number of segments (including none); `*` inside a segment matches any
 * characters except `.`, `[` and `]`. Matching is case-insensitive so hex
 * ids may be written in either case.
 */
export function compilePathPattern(pattern: string): (path: string) => boolean {
  const segmentPatterns = splitPath(pattern.toLowerCase()).map(segment =>
    segment === '**' ? null : segment,
  );
  return path =>
    matchSegments(segmentPatterns, 0, splitPath(path.toLowerCase()), 0);
}

/** Match one segment against a pattern where `*` matches any run of characters except `[` and `]`. */
function matchWildcard(
  pattern: string,
  patternIndex: number,
  text: string,
  textIndex: number,
): boolean {
  if (patternIndex === pattern.length) return textIndex === text.length;
  if (pattern[patternIndex] !== '*') {
    return (
      textIndex < text.length &&
      pattern[patternIndex] === text[textIndex] &&
      matchWildcard(pattern, patternIndex + 1, text, textIndex + 1)
    );
  }
  for (let next = textIndex; next <= text.length; next++) {
    if (matchWildcard(pattern, patternIndex + 1, text, next)) return true;
    if (next < text.length && (text[next] === '[' || text[next] === ']')) {
      return false;
    }
  }
  return false;
}

function matchSegments(
  patterns: ReadonlyArray<string | null>,
  patternIndex: number,
  segments: readonly string[],
  segmentIndex: number,
): boolean {
  if (patternIndex === patterns.length) {
    return segmentIndex === segments.length;
  }
  const pattern = patterns[patternIndex];
  if (pattern === null) {
    for (let next = segmentIndex; next <= segments.length; next++) {
      if (matchSegments(patterns, patternIndex + 1, segments, next)) {
        return true;
      }
    }
    return false;
  }
  return (
    segmentIndex < segments.length &&
    matchWildcard(pattern, 0, segments[segmentIndex], 0) &&
    matchSegments(patterns, patternIndex + 1, segments, segmentIndex + 1)
  );
}

const HEX_STRING = /^0x[\da-f]+$/i;

/** Hex strings compare case-insensitively. */
function sameScalar(a: FileDifferenceValue, b: FileDifferenceValue): boolean {
  if (typeof a === 'string' && typeof b === 'string') {
    return HEX_STRING.test(a) && HEX_STRING.test(b)
      ? a.toLowerCase() === b.toLowerCase()
      : a === b;
  }
  return a === b;
}

/** Deep JSON equality; hex strings compare case-insensitively. */
export function jsonValuesEqual(
  a: FileDifferenceValue | undefined,
  b: FileDifferenceValue | undefined,
): boolean {
  if (a === undefined || b === undefined) return a === b;
  const left = a;
  const right = b;
  if (sameScalar(left, right)) return true;
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right)) return false;
    return (
      left.length === right.length &&
      left.every((value, i) => jsonValuesEqual(value, right[i]))
    );
  }
  if (
    typeof left === 'object' &&
    typeof right === 'object' &&
    left !== null &&
    right !== null
  ) {
    const keysLeft = Object.keys(left);
    const keysRight = Object.keys(right);
    return (
      keysLeft.length === keysRight.length &&
      keysLeft.every(
        key => key in right && jsonValuesEqual(left[key], right[key]),
      )
    );
  }
  return false;
}

/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

/** Lexicographic comparison of two number arrays. Shorter arrays sort before longer. */
export function compareNumberArrays(a: number[], b: number[]): number {
  const len = Math.min(a.length, b.length);
  for (let i = 0; i < len; i++) {
    if (a[i] !== b[i]) return a[i] - b[i];
  }
  return a.length - b.length;
}

/** Shorter arrays sort first; equal-length arrays compare lexicographically. */
export function compareKeyCountThenIds(a: number[], b: number[]): number {
  return a.length !== b.length
    ? a.length - b.length
    : compareNumberArrays(a, b);
}

/** The distinct ids, in ascending order. */
export function sortedUnique(ids: Iterable<number>): number[] {
  return [...new Set(ids)].sort((left, right) => left - right);
}

/** The distinct values, in the order they first appear. */
export function unique<T>(values: Iterable<T>): T[] {
  return [...new Set(values)];
}

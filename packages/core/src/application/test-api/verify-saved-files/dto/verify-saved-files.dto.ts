/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {z} from 'zod';

/**
 * Any JSON value. Binary payloads are carried as lowercase hex strings
 * (`"0x0100000002000000"`).
 */
export const FileDifferenceValueSchema = z
  .json()
  .describe(
    'JSON value: hex string for ACDB bytes, scalar or array for ACDB fields, the JSON value for AWSP fields',
  );

export const FileDifferenceKindSchema = z
  .enum(['added', 'removed', 'modified'])
  .describe(
    'added: only in the saved file; removed: only in the original; modified: in both with different values',
  );

/**
 * One file-level difference between an original and a saved project file.
 * Used both for differences found by the backend (concrete `path`) and for
 * the differences a test expects (`path` may contain `*` / `**` wildcards).
 */
export const FileDifferenceSchema = z
  .object({
    domain: z
      .string()
      .describe(
        'Domain of the difference, e.g. subgraphData or awsp:spfModules',
      ),
    path: z
      .string()
      .describe(
        'Path inside the domain, e.g. subgraph[0xb0000002].moduleProperties[instance=0x0000400b].property[0x08001015]. ' +
          'In expectations, `*` matches within one segment and `**` matches any number of segments.',
      ),
    kind: FileDifferenceKindSchema,
    original: FileDifferenceValueSchema.optional().describe(
      'Value in the original file. In expectations, checked only when present.',
    ),
    saved: FileDifferenceValueSchema.optional().describe(
      'Value in the saved file. In expectations, checked only when present.',
    ),
  })
  .meta({id: 'FileDifference'});

/**
 * A difference a test expects. With `count`, the expectation must match
 * exactly that many differences; without it, at least one.
 */
export const ExpectedDifferenceSchema = FileDifferenceSchema.extend({
  count: z
    .number()
    .int()
    .positive()
    .optional()
    .describe(
      'Exact number of differences this expectation must match. Without it, any number of at least one.',
    ),
}).meta({id: 'ExpectedDifference'});

/** The differences a test expects, grouped by file. */
export const ExpectedDifferencesSchema = z.object({
  acdb: z.array(ExpectedDifferenceSchema).optional(),
  awsp: z.array(ExpectedDifferenceSchema).optional(),
});

/** How many differences one expectation matched. */
export const ExpectationMatchCountSchema = z
  .object({
    expectation: ExpectedDifferenceSchema.describe(
      'The expectation, unchanged',
    ),
    matchedCount: z
      .number()
      .int()
      .describe('Differences this expectation matched'),
  })
  .meta({id: 'ExpectationMatchCount'});

/** Differences that share a domain, kind and path shape. */
export const DifferencePatternSchema = z
  .object({
    kind: FileDifferenceKindSchema,
    pathPattern: z
      .string()
      .describe(
        'The path with every key value replaced by `*`; usable as an expected path',
      ),
    count: z.number().int().describe('Differences with this kind and pattern'),
    unexpectedCount: z
      .number()
      .int()
      .describe('How many of those matched no expectation'),
    samples: z
      .array(FileDifferenceSchema)
      .describe('The first differences with this pattern (at most 3)'),
  })
  .meta({id: 'DifferencePattern'});

/** Verification result for one file (.acdb or .awsp). */
export const FileVerificationSchema = z
  .object({
    passed: z
      .boolean()
      .describe('True when `unexpected` and `unmatchedExpectations` are empty'),
    summary: z
      .record(z.string(), z.array(DifferencePatternSchema))
      .describe('Differences grouped by domain, then by kind and path pattern'),
    differences: z
      .array(FileDifferenceSchema)
      .describe('Every difference found in this file'),
    unexpected: z
      .array(FileDifferenceSchema)
      .describe('Differences that match no expectation'),
    unmatchedExpectations: z
      .array(ExpectedDifferenceSchema)
      .describe(
        'Expectations, echoed unchanged, that matched no difference, or not exactly `count` differences',
      ),
    expectationMatches: z
      .array(ExpectationMatchCountSchema)
      .describe(
        'Every expectation with the number of differences it matched, so a broad pattern cannot hide what it absorbed',
      ),
    unsupportedDomainNotes: z
      .array(z.string())
      .describe('Known gaps that do not affect `passed`'),
  })
  .meta({id: 'FileVerification'});

/** Result of verifying a saved .acdb/.awsp pair against the originals. */
export const SavedFilesVerificationSchema = z.object({
  passed: z.boolean().describe('True when both acdb and awsp passed'),
  acdb: FileVerificationSchema,
  awsp: FileVerificationSchema,
});

export type FileDifferenceValue = z.infer<typeof FileDifferenceValueSchema>;
export type FileDifferenceKind = z.infer<typeof FileDifferenceKindSchema>;
export type FileDifference = z.infer<typeof FileDifferenceSchema>;
export type ExpectedDifference = z.infer<typeof ExpectedDifferenceSchema>;
export type ExpectedDifferences = z.infer<typeof ExpectedDifferencesSchema>;
export type ExpectationMatchCount = z.infer<typeof ExpectationMatchCountSchema>;
export type DifferencePattern = z.infer<typeof DifferencePatternSchema>;
export type FileVerification = z.infer<typeof FileVerificationSchema>;
export type SavedFilesVerification = z.infer<
  typeof SavedFilesVerificationSchema
>;

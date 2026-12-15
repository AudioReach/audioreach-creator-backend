/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

/**
 * Fixed words in the `params` of upload link issues (design §9, "Link
 * upload issue facts"). `params` holds only strings and numbers, so a rule
 * writes these words and the template turns them into text.
 */

/**
 * The kind of link a code that covers both kinds is about; written to
 * `params.linkKind`. It says which pair of port references the issue has.
 */
export const LINK_KIND = {
  /** A data link; `relatedEntities` has `sourcePort` and `destinationPort`. */
  Data: 'DATA',
  /** A control link; `relatedEntities` has `peer1Port` and `peer2Port`. */
  Control: 'CONTROL',
} as const;

/** One `LINK_KIND` value. */
export type LinkKind = (typeof LINK_KIND)[keyof typeof LINK_KIND];

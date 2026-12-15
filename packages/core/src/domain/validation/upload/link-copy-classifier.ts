/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {
  LINK_RECORD_ORIGIN,
  type LinkRecordCopy,
  type UploadControlLinkCandidate,
  type UploadDataLinkCandidate,
} from './upload-link-candidate.js';

/**
 * What is wrong with the copies of one link candidate, if anything (design
 * §9, "How the type 2 rules share one decision"). The values are listed in
 * the order `classifyLinkCopies` checks them.
 */
export const LINK_COPY_CLASSIFICATION = {
  /** At least one dangling copy and at least one SG-pair copy (ARC-LINK-003). */
  DanglingAndSgPair: 'DANGLING_AND_SG_PAIR',
  /** Two copies in the same subgraph or the same SG-pair (ARC-LINK-006 / ARC-LINK-007). */
  RepeatedInSamePlace: 'REPEATED_IN_SAME_PLACE',
  /** Every copy is dangling, but not in both the source and the destination subgraph (ARC-LINK-013). */
  DanglingMissingCopy: 'DANGLING_MISSING_COPY',
  /** Nothing is wrong. */
  Ok: 'OK',
} as const;

/** One `LINK_COPY_CLASSIFICATION` value. */
export type LinkCopyClassification =
  (typeof LINK_COPY_CLASSIFICATION)[keyof typeof LINK_COPY_CLASSIFICATION];

/**
 * Classifies a link candidate's copies. Returns the first result that
 * matches, so a candidate gets at most one upload link issue:
 * 1. `DANGLING_AND_SG_PAIR`
 * 2. `REPEATED_IN_SAME_PLACE`
 * 3. `DANGLING_MISSING_COPY`
 * 4. `OK` — anything else, including the normal dangling link (one copy in
 *    each of its two subgraphs).
 */
export function classifyLinkCopies(
  candidate: UploadDataLinkCandidate | UploadControlLinkCandidate,
): LinkCopyClassification {
  const {copies, link} = candidate;

  const hasDangling = copies.some(copy => copy.isInterGraph);
  const hasSgPair = copies.some(
    copy => copy.origin === LINK_RECORD_ORIGIN.SubgraphPair,
  );
  if (hasDangling && hasSgPair) {
    return LINK_COPY_CLASSIFICATION.DanglingAndSgPair;
  }

  const places = copies.map(copy => placeOf(copy));
  if (new Set(places).size < places.length) {
    return LINK_COPY_CLASSIFICATION.RepeatedInSamePlace;
  }

  if (copies.every(copy => copy.isInterGraph)) {
    const subgraphs = new Set(copies.map(copy => copy.subgraphSystemId));
    const inBoth =
      subgraphs.has(link.sourceSubgraphSystemId) &&
      subgraphs.has(link.destSubgraphSystemId);
    if (!inBoth) {
      return LINK_COPY_CLASSIFICATION.DanglingMissingCopy;
    }
  }

  return LINK_COPY_CLASSIFICATION.Ok;
}

/**
 * Where a copy was stored: its subgraph, or its SG-pair (source and
 * destination). Two copies are "in the same place" when this gives the same
 * string. Also used by `findRepeatedPlace()`, so the classifier and the
 * ARC-LINK-006 / 007 rules agree on what a place is.
 */
export function placeOf(copy: LinkRecordCopy): string {
  return copy.origin === LINK_RECORD_ORIGIN.Subgraph
    ? `${copy.origin}:${copy.subgraphSystemId}`
    : `${copy.origin}:${copy.pairSourceSubgraphSystemId}->${copy.pairDestSubgraphSystemId}`;
}

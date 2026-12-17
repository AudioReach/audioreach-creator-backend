/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {
  InsertFailurePart,
  InsertFailureReason,
} from '../../../../../domain/validation/insert-failures/insert-failure-reason.js';

// Declared in the domain (the ARC-INSERT-* issue context reads them);
// re-exported here for the inserters.
export {
  INSERT_FAILURE_PART,
  INSERT_FAILURE_REASON,
  type InsertFailurePart,
  type InsertFailureReason,
} from '../../../../../domain/validation/insert-failures/insert-failure-reason.js';

/** One row of an aggregate that the DB refused. */
export type InsertRowFailure = {
  /** The child part that was refused. Absent when the aggregate's own row was refused. */
  readonly part?: InsertFailurePart;
  /** Why the DB refused the row. */
  readonly reason: InsertFailureReason;
  /** The DB's own error text. Written to the log only, never to an issue. */
  readonly dbText: string;
};

/** An aggregate of which the DB refused one or more rows. */
export type BulkInsertError = {
  /** The systemId the builder gave the aggregate. */
  readonly systemId: number;
  /**
   * True when the aggregate's own rows were stored and only child rows were
   * refused, so the entity is in the DB with some data missing. False when
   * an own row was refused, so the entity is not in the DB.
   */
  readonly parentSaved: boolean;
  /** Every refused row of the aggregate, own-row failures first. Never empty. */
  readonly failures: readonly InsertRowFailure[];
};

export type BulkInsertResult =
  | {readonly ok: true}
  | {readonly ok: false; readonly errors: readonly BulkInsertError[]};

export const okBulkInsert = (): BulkInsertResult => ({ok: true});

export const errBulkInsert = (
  errors: readonly BulkInsertError[],
): BulkInsertResult => ({ok: false, errors});

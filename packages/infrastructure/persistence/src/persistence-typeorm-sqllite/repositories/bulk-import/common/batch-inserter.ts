/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {InsertFailurePart, Logger} from '@arc/core';
import type {EntityBaseRow} from '../../../entity-schema/entity-base.js';
import {
  getSqliteInsertBatchSize,
  getSqliteMaxBindVariables,
} from './sqlite-insert-batch-size.js';
import {
  type EntityManager,
  type EntityTarget,
  type ObjectLiteral,
  type QueryDeepPartialEntity,
} from 'typeorm';

export const DEFAULT_BATCH_SIZE = 500;

export interface BatchInsertDiagnostics {
  readonly enabled: boolean;
  readonly logger: Logger;
}

const diagnosticsByManager = new WeakMap<
  EntityManager,
  BatchInsertDiagnostics
>();

export function registerBatchInsertDiagnostics(
  manager: EntityManager,
  diagnostics?: BatchInsertDiagnostics,
): void {
  if (diagnostics?.enabled === true) {
    diagnosticsByManager.set(manager, diagnostics);
  } else {
    diagnosticsByManager.delete(manager);
  }
}

export interface BatchInsertError {
  /** System ID of the failing entity */
  systemId: number;

  message: string;
}

export interface BatchInsertResult {
  success: boolean;
  failedEntities: BatchInsertError[];
}

export type InsertRow<TEntity> = QueryDeepPartialEntity<TEntity> & {
  systemId: number;
};

export interface BatchInsertOptions {
  readonly batchSize?: number;
  readonly diagnostics?: BatchInsertDiagnostics;
}

/** Rows from batches that failed during the first-pass insert. */
export type BatchInsertWithoutRetryResult<TRow> = {
  readonly failedRows: readonly TRow[];
};

export type BatchInsertWithoutRetryOptions = {
  /** Preserve SQLite INSERT OR IGNORE behavior for idempotent association rows. */
  readonly ignoreConflicts?: boolean;
};

/**
 * Internal raw failure produced by each private insert method in an inserter.
 * Inserters group these by `moduleSystemId` to build the final
 * `BulkInsertError[]` returned to callers.
 */
export type RawFailure = {
  /** systemId of the aggregate (e.g. SpfModule) that owns the failed entity. */
  readonly systemId: number;
  /** The child part of the aggregate the failed row belongs to; absent for the aggregate's own row. */
  readonly part?: InsertFailurePart;
  /** JSON-serialized insert row that failed. */
  readonly failedRowJson: string;
  /** Database error message. */
  readonly dbError: string;
};

function getTargetName<TEntity>(target: EntityTarget<TEntity>): string {
  if (typeof target === 'string') return target;
  if (typeof target === 'function') return target.name;
  if ('options' in target) return target.options.name;
  return target.name;
}

function getBatchInsertErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

// Carries either a successful insert or the original error for fallback handling.
type InsertAttempt =
  | {readonly success: true}
  | {readonly success: false; readonly error: unknown};

/**
 * Executes an insert without allowing TypeORM to reload generated entity
 * values. Callers that need to diagnose row-level failures can let the
 * original database error propagate to their own retry handling.
 */
export async function insertWithoutEntityUpdate<
  TEntity extends ObjectLiteral,
  TRow extends QueryDeepPartialEntity<TEntity>,
>(
  manager: EntityManager,
  target: EntityTarget<TEntity>,
  value: TRow | TRow[],
  options: BatchInsertWithoutRetryOptions = {},
): Promise<void> {
  const queryBuilder = manager
    .createQueryBuilder()
    .insert()
    .into(target)
    .values(value)
    .updateEntity(false);
  if (options.ignoreConflicts) queryBuilder.orIgnore();
  await queryBuilder.execute();
}

async function tryInsert<TEntity extends EntityBaseRow & ObjectLiteral>(
  manager: EntityManager,
  target: EntityTarget<TEntity>,
  value: InsertRow<TEntity> | InsertRow<TEntity>[],
): Promise<InsertAttempt> {
  try {
    await insertWithoutEntityUpdate(manager, target, value);
    return {success: true};
  } catch (error: unknown) {
    return {success: false, error};
  }
}

async function insertFallbackRows<
  TEntity extends EntityBaseRow & ObjectLiteral,
>(
  manager: EntityManager,
  target: EntityTarget<TEntity>,
  batch: InsertRow<TEntity>[],
  batchStartIndex: number,
  batchIndex: number,
  targetName: string,
  diagnostics: BatchInsertDiagnostics | undefined,
): Promise<BatchInsertError[]> {
  const failedEntities: BatchInsertError[] = [];

  // A failed batch is retried row by row so valid rows can still be imported.
  for (const [offset, row] of batch.entries()) {
    const rowIndex = batchStartIndex + offset;
    const attempt = await tryInsert(manager, target, row);

    if (attempt.success) continue;

    failedEntities.push({
      systemId: row.systemId,
      message: getBatchInsertErrorMessage(attempt.error),
    });
    logInsertFailure(
      diagnostics,
      'bulk_insert_fallback_row_failed',
      `target=${targetName} operation=insert batchIndex=${batchIndex} rowIndex=${rowIndex}`,
      attempt.error,
    );
  }

  return failedEntities;
}

function logInsertFailure(
  diagnostics: BatchInsertDiagnostics | undefined,
  msg: string,
  description: string,
  error: unknown,
): void {
  if (diagnostics?.enabled !== true) return;

  diagnostics.logger.logError({
    eventName: msg,
    description,
    component: 'BatchInserter',
    tag: 'database-persistence',
    error: error instanceof Error ? error : new Error(String(error)),
  });
}

export const BatchInserter = {
  async insert<TEntity extends EntityBaseRow & ObjectLiteral>(
    manager: EntityManager,
    target: EntityTarget<TEntity>,
    rows: InsertRow<TEntity>[],
    options: BatchInsertOptions = {},
  ): Promise<BatchInsertResult> {
    const batchSize = options.batchSize ?? DEFAULT_BATCH_SIZE;
    if (batchSize <= 0) {
      throw new Error('batchSize must be > 0');
    }

    const diagnostics =
      options.diagnostics ?? diagnosticsByManager.get(manager);
    const targetName = getTargetName(target);

    const result: BatchInsertResult = {
      success: true,
      failedEntities: [],
    };

    for (let i = 0; i < rows.length; i += batchSize) {
      const batch = rows.slice(i, i + batchSize);
      const batchIndex = i / batchSize;
      const attempt = await tryInsert(manager, target, batch);

      if (!attempt.success) {
        logInsertFailure(
          diagnostics,
          'bulk_insert_batch_failed',
          `target=${targetName} operation=insert batchIndex=${batchIndex} rowCount=${batch.length}`,
          attempt.error,
        );

        const failedEntities = await insertFallbackRows(
          manager,
          target,
          batch,
          i,
          batchIndex,
          targetName,
          diagnostics,
        );
        result.failedEntities.push(...failedEntities);
        if (failedEntities.length > 0) result.success = false;
      }
    }

    return result;
  },
};

/**
 * Inserts rows in SQLite-safe batches without retrying failed batches.
 * Callers receive the failed rows and apply their own fallback logic.
 */
export const BatchInserterWithoutRetry = {
  async insert<
    TEntity extends ObjectLiteral,
    TRow extends QueryDeepPartialEntity<TEntity>,
  >(
    manager: EntityManager,
    target: EntityTarget<TEntity>,
    rows: readonly TRow[],
    options: BatchInsertWithoutRetryOptions = {},
  ): Promise<BatchInsertWithoutRetryResult<TRow>> {
    const maxBindVariables = await getSqliteMaxBindVariables(manager);
    const batchSize = getSqliteInsertBatchSize(
      manager.connection.getMetadata(target),
      maxBindVariables,
    );
    const failedRows: TRow[] = [];

    for (let start = 0; start < rows.length; start += batchSize) {
      const batch = rows.slice(start, start + batchSize);
      try {
        await insertWithoutEntityUpdate(manager, target, batch, options);
      } catch {
        failedRows.push(...batch);
      }
    }

    return {failedRows};
  },
};

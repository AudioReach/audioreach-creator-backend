/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {
  UnitOfWork,
  BulkImportRepository,
  IdGenerationPort,
  ISessionRepository,
  ProjectRepository,
  ValidationPreferencesRepository,
  ValidationQueryRepository,
  WriteContext,
  ModuleRepository,
  ContainerRepository,
  ModuleDefinitionRepository,
  DataLinkRepository,
  ControlLinkRepository,
  SubgraphRepository,
  KeyValueDefinitionRepository,
  TagDefinitionRepository,
  SubsystemRepository,
  VcpmDefinitionRepository,
  UsecaseRepository,
  CommitProjectionQuery,
  Logger,
} from '@arc/core';
import type {QueryRunner, EntityManager} from 'typeorm';
import {
  TypeOrmBulkImportRepository,
  TypeOrmProjectRepository,
  TypeOrmValidationPreferencesRepository,
  TypeOrmValidationQueryRepository,
  TypeOrmSessionRepository,
  TypeOrmModuleRepository,
  TypeOrmContainerRepository,
  TypeOrmModuleDefinitionRepository,
  TypeOrmDataLinkRepository,
  TypeOrmControlLinkRepository,
  TypeOrmSubgraphRepository,
  TypeOrmKeyValueDefinitionRepository,
  TypeOrmTagDefinitionRepository,
  TypeOrmSubsystemRepository,
  TypeOrmVcpmDefinitionRepository,
  TypeOrmUsecaseRepository,
  PendingChangeWriter,
  EditActionsQueryService,
  ApplyEditActionReducer,
  TypeOrmApplyChangesService,
  TypeOrmDiscardChangesService,
  TypeOrmCommitProjectionQuery,
} from '@arc/persistence';
import type {PendingChangeCache} from '@arc/persistence';

/**
 * TypeORM implementation of Unit of Work (LLD1 §8.5, §10.3, §14).
 *
 * Lifecycle:
 * 1. CommandBus creates QueryRunner and connects it
 * 2. CommandBus creates TypeOrmUnitOfWork via factory
 * 3. Handler uses UoW to manage transactions and access repositories
 * 4. CommandBus releases QueryRunner in finally block
 */
export class TypeOrmUnitOfWork implements UnitOfWork {
  private inTransaction: boolean = false;
  private writeContext: WriteContext | null = null;

  constructor(
    private readonly queryRunner: QueryRunner,
    private readonly idGeneration: IdGenerationPort,
    private readonly pendingChangeCache: PendingChangeCache,
    private readonly logger: Logger,
  ) {}

  async startTransaction(): Promise<void> {
    if (this.inTransaction) {
      throw new Error(
        'Transaction already active. Call commit() or rollback() before starting a new transaction.',
      );
    }
    await this.queryRunner.startTransaction();
    this.inTransaction = true;
  }

  async commit(): Promise<void> {
    if (!this.inTransaction) throw new Error('No active transaction to commit');
    await this.applyCachedActions();
    try {
      await this.queryRunner.commitTransaction();
    } finally {
      this.inTransaction = false;
    }
  }

  async rollback(): Promise<void> {
    if (!this.inTransaction)
      throw new Error('No active transaction to rollback');
    try {
      await this.queryRunner.rollbackTransaction();
    } finally {
      this.inTransaction = false;
    }
  }

  isInTransaction(): boolean {
    return this.inTransaction;
  }

  private getManager(): EntityManager {
    return this.queryRunner.manager;
  }

  // ── LLD1: WriteContext plumbing (§8.5) ────────────────────────────────────

  setWriteContext(ctx: WriteContext): void {
    this.writeContext = ctx;
  }

  getWriteContext(): WriteContext {
    if (this.writeContext === null) {
      throw new Error('WriteContext not set — is this a Case-3 command?');
    }
    return this.writeContext;
  }

  // ── LLD1: PendingChangeCache flush (§10.3) ────────────────────────────────

  async applyCachedActions(): Promise<void> {
    await this.getPendingChangeWriter().flushCachedActions(
      this.queryRunner.manager,
    );

    if (!this.pendingChangeCache.isEmpty()) {
      throw new Error(
        'PendingChangeCache is non-empty after flush — intents were not persisted. ' +
          'This indicates a bug in PendingChangeWriter.flushCachedActions().',
      );
    }
  }

  // ── LLD1: Session repository (§7b, §14) ──────────────────────────────────

  getSessionRepository(): ISessionRepository {
    return new TypeOrmSessionRepository(
      this.queryRunner.manager,
      this.getPendingChangeWriter(),
    );
  }

  async applyChanges(): Promise<boolean> {
    const manager = this.queryRunner.manager;
    return new TypeOrmApplyChangesService(
      this.getWriteContext(),
      manager,
      new EditActionsQueryService(manager),
      new ApplyEditActionReducer(manager),
      new TypeOrmSessionRepository(manager),
    ).apply();
  }

  getCommitProjectionQuery(): CommitProjectionQuery {
    return new TypeOrmCommitProjectionQuery(
      this.queryRunner.manager,
      this.getWriteContext(),
    );
  }

  async discardChanges(): Promise<void> {
    await new TypeOrmDiscardChangesService(
      this.getWriteContext(),
      new TypeOrmSessionRepository(this.queryRunner.manager),
    ).discard();
  }

  // ── Module write path (LLD2) ──────────────────────────────────────────────

  private getPendingChangeWriter(): PendingChangeWriter {
    const queryService = new EditActionsQueryService(this.queryRunner.manager);
    return new PendingChangeWriter(
      queryService,
      this.pendingChangeCache,
      this.logger,
    );
  }

  getModuleRepository(): ModuleRepository {
    return new TypeOrmModuleRepository(
      this.getPendingChangeWriter(),
      this.queryRunner.manager,
      this,
      this.idGeneration,
    );
  }

  getContainerRepository(): ContainerRepository {
    return new TypeOrmContainerRepository(
      this.getPendingChangeWriter(),
      this.queryRunner.manager,
      this,
      this.idGeneration,
    );
  }

  getModuleDefinitionRepository(): ModuleDefinitionRepository {
    return new TypeOrmModuleDefinitionRepository(
      this.queryRunner.manager,
      this,
    );
  }

  getDataLinkRepository(): DataLinkRepository {
    return new TypeOrmDataLinkRepository(
      this.getPendingChangeWriter(),
      this.queryRunner.manager,
      this,
    );
  }

  getControlLinkRepository(): ControlLinkRepository {
    return new TypeOrmControlLinkRepository(
      this.getPendingChangeWriter(),
      this.queryRunner.manager,
      this,
    );
  }

  getSubgraphRepository(): SubgraphRepository {
    return new TypeOrmSubgraphRepository(
      this.getPendingChangeWriter(),
      this.queryRunner.manager,
      this,
      this.idGeneration,
    );
  }

  getKeyValueDefinitionRepository(): KeyValueDefinitionRepository {
    return new TypeOrmKeyValueDefinitionRepository(this.queryRunner.manager);
  }

  getTagDefinitionRepository(): TagDefinitionRepository {
    return new TypeOrmTagDefinitionRepository(this.queryRunner.manager);
  }

  getSubsystemRepository(): SubsystemRepository {
    return new TypeOrmSubsystemRepository(
      this.getPendingChangeWriter(),
      this.queryRunner.manager,
      this,
      this.idGeneration,
    );
  }

  getUsecaseRepository(): UsecaseRepository {
    return new TypeOrmUsecaseRepository(
      this.getPendingChangeWriter(),
      this.queryRunner.manager,
      this,
      this.idGeneration,
    );
  }

  getVcpmDefinitionRepository(): VcpmDefinitionRepository {
    return new TypeOrmVcpmDefinitionRepository(this.queryRunner.manager);
  }

  // ── Existing repositories ─────────────────────────────────────────────────

  getBulkImportRepository(): BulkImportRepository {
    return new TypeOrmBulkImportRepository(
      this.getManager(),
      this.idGeneration,
    );
  }

  getProjectRepository(): ProjectRepository {
    return new TypeOrmProjectRepository(this.queryRunner.manager);
  }

  getValidationPreferencesRepository(): ValidationPreferencesRepository {
    return new TypeOrmValidationPreferencesRepository(
      this.queryRunner.manager.connection,
    );
  }

  getValidationQueryService(): ValidationQueryRepository {
    return new TypeOrmValidationQueryRepository(
      this.queryRunner.manager.connection,
    );
  }
}

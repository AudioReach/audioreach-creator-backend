/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {EntityManager} from 'typeorm';
import type {
  UsecaseRepository,
  ActiveManualUsecaseEdit,
  ReadOptions,
  ReferencedComponents,
  UsecaseSgkvAssignment,
  StructuralDelta,
  UsecaseChangeRef,
  UnitOfWork,
  EditOptions,
  UsecaseType,
  IdGenerationPort,
  BatchRead,
  IdentifiedEntityRef,
  UseCaseReadModel,
  UseCaseReadModelQuery,
  UsecaseChangeDescriptor,
  UsecaseChangeDetails,
  UsecaseFilteredTopologyData,
  UseCase,
  ENTITY_TYPE,
} from '@arc/core';
import {CHANGE_OPERATION, CHANGE_STATUS, SOURCE} from '@arc/core';
import type {PendingChangeWriter} from '../../services/pending-change-writer.js';
import {ENTITY_NAMES} from '../../entity-schema/entity-table-names.js';
import type {EntityName} from '../../entity-schema/entity-table-names.js';
import {UsecaseOverlayFetcher} from '../../fetchers/usecase-overlay-fetcher.js';
import {UsecaseGkvValuesFetcher} from '../../fetchers/usecase-gkv-values-fetcher.js';
import {UseCaseCategoryFetcher} from '../../fetchers/usecase-category-fetcher.js';
import {EditActionsQueryService} from '../../queries/edit-session/edit-actions-query-service.js';
import type {DbUseCaseQueryService} from '../../queries/usecase/db-usecase-query-service.js';
import {createUseCaseQueryService} from '../../queries/usecase/create-usecase-query-service.js';
import {UseCaseQueryMappers} from '../../queries/usecase/usecase-query-mappers.js';
import type {UseCaseSubgraphBase} from '../../entity-schema/usecase-data/use-case-subgraph.schema.js';
import type {UseCaseSubgraphPairBase} from '../../entity-schema/usecase-data/use-case-subgraph-pair.schema.js';
import {parseReferencedComponents} from './usecase-edit-payload.js';

export class TypeOrmUsecaseRepository implements UsecaseRepository {
  private readonly ucFetcher: UsecaseOverlayFetcher;
  private readonly gkvFetcher: UsecaseGkvValuesFetcher;
  private readonly categoryFetcher: UseCaseCategoryFetcher;
  /** Query reads, run on the unit-of-work manager. */
  private readonly queries: DbUseCaseQueryService;

  constructor(
    private readonly writer: PendingChangeWriter,
    private readonly manager: EntityManager,
    private readonly uow: UnitOfWork,
    private readonly idGeneration: IdGenerationPort,
  ) {
    const editActionsQueryService = new EditActionsQueryService(manager);
    this.categoryFetcher = new UseCaseCategoryFetcher(
      manager,
      editActionsQueryService,
    );
    this.gkvFetcher = new UsecaseGkvValuesFetcher(
      manager,
      editActionsQueryService,
    );
    this.ucFetcher = new UsecaseOverlayFetcher(
      manager,
      editActionsQueryService,
      this.categoryFetcher,
      this.gkvFetcher,
    );
    this.queries = createUseCaseQueryService(manager);
  }

  // ── Query reads (UseCaseQueryService) ───────────────────────────────────────

  findUseCaseReadModels(
    fileSystemId: number,
    query?: UseCaseReadModelQuery,
  ): Promise<BatchRead<UseCaseReadModel, typeof ENTITY_TYPE.UseCase>> {
    return this.queries.findUseCaseReadModels(fileSystemId, query);
  }

  findUseCaseIdentities(
    fileSystemId: number,
    ucSystemIds: readonly number[],
  ): Promise<
    BatchRead<
      IdentifiedEntityRef<typeof ENTITY_TYPE.UseCase>,
      typeof ENTITY_TYPE.UseCase
    >
  > {
    return this.queries.findUseCaseIdentities(fileSystemId, ucSystemIds);
  }

  findUseCaseChangeDetails(
    fileSystemId: number,
    emittedChanges: readonly UsecaseChangeDescriptor[],
  ): Promise<UsecaseChangeDetails[]> {
    return this.queries.findUseCaseChangeDetails(fileSystemId, emittedChanges);
  }

  findUseCaseFilteredTopologyData(
    fileSystemId: number,
  ): Promise<UsecaseFilteredTopologyData> {
    return this.queries.findUseCaseFilteredTopologyData(fileSystemId);
  }

  findUseCases(
    fileSystemId: number,
    ucSystemIds: readonly number[],
    options?: ReadOptions,
  ): Promise<BatchRead<UseCase, typeof ENTITY_TYPE.UseCase>> {
    return this.queries.findUseCases(fileSystemId, ucSystemIds, options);
  }

  findUseCasesBySubgraphs(
    fileSystemId: number,
    subgraphSystemIds: readonly number[],
    options?: ReadOptions,
  ): Promise<UseCase[]> {
    return this.queries.findUseCasesBySubgraphs(
      fileSystemId,
      subgraphSystemIds,
      options,
    );
  }

  findAllUseCases(
    fileSystemId: number,
    options?: ReadOptions,
  ): Promise<UseCase[]> {
    return this.queries.findAllUseCases(fileSystemId, options);
  }

  // ── Command-only reads ──────────────────────────────────────────────────────

  async findActiveManualUseCaseEdits(
    fileSystemId: number,
  ): Promise<ActiveManualUsecaseEdit[]> {
    const sessionId = this.uow.getWriteContext().session.sessionId;
    const actions =
      await this.ucFetcher.getActiveManualUsecaseActions(sessionId);
    if (actions.length === 0) return [];

    const usecases = await this.ucFetcher.getUsecases(fileSystemId, sessionId, [
      ...new Set(actions.map(action => action.targetSystemId)),
    ]);
    const usecaseById = new Map(
      usecases.map(usecase => [
        usecase.systemId,
        UseCaseQueryMappers.toUseCase(usecase),
      ]),
    );

    return actions.map(action => ({
      changeId: action.changeId,
      usecase: usecaseById.get(action.targetSystemId) ?? null,
      operation:
        action.operation === CHANGE_OPERATION.Create
          ? CHANGE_OPERATION.Create
          : CHANGE_OPERATION.Update,
      referencedComponents: parseReferencedComponents(
        action.newValue as Record<string, unknown>,
      ),
    }));
  }

  async removeSubgraphReferences(
    subgraphSystemId: number,
    fileSystemId: number,
    options?: EditOptions,
  ): Promise<{affectedUseCaseSystemIds: number[]}> {
    const sessionId = this.uow.getWriteContext().session.sessionId;
    const [memberships, pairs] = await Promise.all([
      this.ucFetcher.getSubgraphMembershipRowsForSubgraphs(
        fileSystemId,
        [subgraphSystemId],
        sessionId,
      ),
      this.ucFetcher.getSubgraphPairRowsForSubgraph(
        fileSystemId,
        subgraphSystemId,
        sessionId,
      ),
    ]);

    const affectedUseCaseSystemIds = [
      ...new Set([
        ...memberships.map(row => row.usecaseSystemId),
        ...pairs.map(row => row.usecaseSystemId),
      ]),
    ].sort((a, b) => a - b);
    if (memberships.length === 0 && pairs.length === 0) {
      return {affectedUseCaseSystemIds};
    }

    const {session} = this.uow.getWriteContext();
    for (const row of memberships) {
      await this.writer.writeDelete(
        {
          targetTable: ENTITY_NAMES.UseCaseSubgraph,
          targetSystemId: row.systemId,
          aggregateId: row.usecaseSystemId,
          ...options,
        },
        session.sessionId,
        this.manager,
      );
    }
    for (const row of pairs) {
      await this.writer.writeDelete(
        {
          targetTable: ENTITY_NAMES.UseCaseSubgraphPair,
          targetSystemId: row.systemId,
          aggregateId: row.usecaseSystemId,
          ...options,
        },
        session.sessionId,
        this.manager,
      );
    }

    return {affectedUseCaseSystemIds};
  }

  // ── Writes ───────────────────────────────────────────────────────────────────

  async create(
    uc: UseCase,
    options?: EditOptions,
    referencedComponents?: ReferencedComponents,
    sgkvAssignments?: readonly UsecaseSgkvAssignment[],
  ): Promise<UsecaseChangeRef | null> {
    const {session} = this.uow.getWriteContext();

    const rootChangeId = await this.writer.writeCreate(
      {
        targetTable: ENTITY_NAMES.UseCase,
        targetSystemId: uc.systemId,
        aggregateId: uc.systemId,
        payload: {
          ['aliasId']: uc.aliasId ?? 0,
          alias: uc.alias ?? '',
          type: uc.type,
          fileSystemId: uc.fileSystemId,
          ...(referencedComponents ? {referencedComponents} : {}),
          ...(sgkvAssignments ? {sgkvAssignments} : {}),
        },
        ...options,
      },
      session.sessionId,
      this.manager,
    );

    for (const valueDefSystemId of uc.keyVector.valueSystemIds) {
      const relationshipSystemId = await this.idGeneration.getNextId(
        uc.fileSystemId,
      );
      await this.writer.writeCreate(
        {
          targetTable: ENTITY_NAMES.UsecaseGkvValues,
          targetSystemId: relationshipSystemId,
          aggregateId: uc.systemId,
          payload: {usecaseSystemId: uc.systemId, valueDefSystemId},
          ...options,
        },
        session.sessionId,
        this.manager,
      );
    }

    for (const sgSystemId of uc.subgraphSystemIds) {
      const relationshipSystemId = await this.idGeneration.getNextId(
        uc.fileSystemId,
      );
      await this.writer.writeCreate(
        {
          targetTable: ENTITY_NAMES.UseCaseSubgraph,
          targetSystemId: relationshipSystemId,
          aggregateId: uc.systemId,
          payload: {usecaseSystemId: uc.systemId, subgraphSystemId: sgSystemId},
          ...options,
        },
        session.sessionId,
        this.manager,
      );
    }

    for (const pair of uc.subgraphPairs) {
      const relationshipSystemId = await this.idGeneration.getNextId(
        uc.fileSystemId,
      );
      await this.writer.writeCreate(
        {
          targetTable: ENTITY_NAMES.UseCaseSubgraphPair,
          targetSystemId: relationshipSystemId,
          aggregateId: uc.systemId,
          payload: {
            usecaseSystemId: uc.systemId,
            sourceSubgraphSystemId: pair.sourceSubgraphSystemId,
            destSubgraphSystemId: pair.destSubgraphSystemId,
          },
          ...options,
        },
        session.sessionId,
        this.manager,
      );
    }

    return this.toChangeRef(uc.systemId, rootChangeId);
  }

  async delete(
    ucSystemId: number,
    options?: EditOptions,
  ): Promise<UsecaseChangeRef | null> {
    const {session} = this.uow.getWriteContext();
    const changeId = await this.writer.writeDelete(
      {
        targetTable: ENTITY_NAMES.UseCase,
        targetSystemId: ucSystemId,
        aggregateId: ucSystemId,
        ...options,
      },
      session.sessionId,
      this.manager,
    );
    return this.toChangeRef(ucSystemId, changeId);
  }

  async deleteUsecaseAggregates(
    usecaseSystemIds: readonly number[],
    fileSystemId: number,
    options?: EditOptions,
  ): Promise<void> {
    const requestedIds = [...new Set(usecaseSystemIds)];
    if (requestedIds.length === 0) return;

    const sessionId = this.uow.getWriteContext().session.sessionId;
    const usecases = await this.ucFetcher.fetchMany(fileSystemId, sessionId, {
      systemId: requestedIds,
    });
    const ids = usecases.map(usecase => usecase.systemId);
    if (ids.length === 0) return;

    // Effective reads only: a row the session already deleted is absent, so
    // it is skipped rather than deleted twice.
    const [keyValues, categoryJoinRows, memberships, pairs] = await Promise.all(
      [
        this.gkvFetcher.fetchMany(ids, sessionId),
        this.categoryFetcher.fetchJoinRows(ids, sessionId),
        this.ucFetcher.getSubgraphMembershipRows(ids, sessionId),
        this.ucFetcher.getSubgraphPairRows(ids, sessionId),
      ],
    );

    // Owned rows before the roots, in the order commit deletes them. The
    // writer resolves each target: a session CREATE is removed, and a
    // committed row's pending UPDATEs are replaced by one DELETE.
    const ownedRows: {
      targetTable: EntityName;
      rows: readonly {systemId: number; usecaseSystemId: number}[];
    }[] = [
      {targetTable: ENTITY_NAMES.UsecaseGkvValues, rows: keyValues},
      {
        targetTable: ENTITY_NAMES.UseCaseCategoryJoin,
        rows: categoryJoinRows.map(row => ({
          systemId: row.systemId,
          usecaseSystemId: row.useCaseSystemId,
        })),
      },
      {targetTable: ENTITY_NAMES.UseCaseSubgraph, rows: memberships},
      {targetTable: ENTITY_NAMES.UseCaseSubgraphPair, rows: pairs},
    ];
    for (const owned of ownedRows) {
      for (const row of owned.rows) {
        await this.writer.writeDelete(
          {
            targetTable: owned.targetTable,
            targetSystemId: row.systemId,
            aggregateId: row.usecaseSystemId,
            ...options,
          },
          sessionId,
          this.manager,
        );
      }
    }
    for (const systemId of ids) {
      await this.writer.writeDelete(
        {
          targetTable: ENTITY_NAMES.UseCase,
          targetSystemId: systemId,
          aggregateId: systemId,
          ...options,
        },
        sessionId,
        this.manager,
      );
    }
  }

  async applyStructuralChange(
    ucSystemId: number,
    delta: StructuralDelta,
    options?: EditOptions,
    referencedComponents?: ReferencedComponents,
    sgkvAssignments?: readonly UsecaseSgkvAssignment[],
  ): Promise<UsecaseChangeRef | null> {
    const {session} = this.uow.getWriteContext();
    let emittedStructuralChange = false;

    // Cancel any pending UseCase DELETE for this UC.
    if (delta.cancelPendingDelete) {
      emittedStructuralChange = await this.cancelPendingDelete(
        session.sessionId,
        ucSystemId,
      );
    }

    for (const pair of delta.removedPairs ?? []) {
      const relationship = await this.findSubgraphPair(
        ucSystemId,
        pair.sourceSubgraphSystemId,
        pair.destSubgraphSystemId,
      );
      if (!relationship) continue;
      await this.writer.writeDelete(
        {
          targetTable: ENTITY_NAMES.UseCaseSubgraphPair,
          targetSystemId: relationship.systemId,
          aggregateId: ucSystemId,
          ...options,
        },
        session.sessionId,
        this.manager,
      );
      emittedStructuralChange = true;
    }

    for (const sgId of delta.removedSgSystemIds ?? []) {
      const relationship = await this.findSubgraphMembership(ucSystemId, sgId);
      if (!relationship) continue;
      await this.writer.writeDelete(
        {
          targetTable: ENTITY_NAMES.UseCaseSubgraph,
          targetSystemId: relationship.systemId,
          aggregateId: ucSystemId,
          ...options,
        },
        session.sessionId,
        this.manager,
      );
      emittedStructuralChange = true;
    }

    for (const sgId of delta.addedSgSystemIds ?? []) {
      if (await this.findSubgraphMembership(ucSystemId, sgId)) continue;
      const relationshipSystemId = await this.idGeneration.getNextId(
        session.fileSystemId,
      );
      await this.writer.writeCreate(
        {
          targetTable: ENTITY_NAMES.UseCaseSubgraph,
          targetSystemId: relationshipSystemId,
          aggregateId: ucSystemId,
          payload: {usecaseSystemId: ucSystemId, subgraphSystemId: sgId},
          ...options,
        },
        session.sessionId,
        this.manager,
      );
      emittedStructuralChange = true;
    }

    for (const pair of delta.addedPairs ?? []) {
      if (
        await this.findSubgraphPair(
          ucSystemId,
          pair.sourceSubgraphSystemId,
          pair.destSubgraphSystemId,
        )
      )
        continue;
      const relationshipSystemId = await this.idGeneration.getNextId(
        session.fileSystemId,
      );
      await this.writer.writeCreate(
        {
          targetTable: ENTITY_NAMES.UseCaseSubgraphPair,
          targetSystemId: relationshipSystemId,
          aggregateId: ucSystemId,
          payload: {
            usecaseSystemId: ucSystemId,
            sourceSubgraphSystemId: pair.sourceSubgraphSystemId,
            destSubgraphSystemId: pair.destSubgraphSystemId,
          },
          ...options,
        },
        session.sessionId,
        this.manager,
      );
      emittedStructuralChange = true;
    }

    const rootChangeId = await this.writeUsecaseDelta(
      ucSystemId,
      delta.newType,
      referencedComponents,
      options,
      session.sessionId,
      emittedStructuralChange,
      sgkvAssignments,
    );
    return this.toChangeRef(ucSystemId, rootChangeId);
  }

  /** Stages a type change on the same usecase; it does not replace its identity. */
  async changeType(
    ucSystemId: number,
    newType: UsecaseType,
    options?: EditOptions,
  ): Promise<UsecaseChangeRef | null> {
    const {session} = this.uow.getWriteContext();
    const writeOptions = await this.typeWriteOptions(
      ucSystemId,
      session.sessionId,
      options,
    );
    const changeId = await this.writer.writeDelta(
      {
        targetTable: ENTITY_NAMES.UseCase,
        targetSystemId: ucSystemId,
        aggregateId: ucSystemId,
        delta: {type: newType},
        // A references-only Keep root does not own type, so request a separate slot.
        // If a MANUAL root already owns type, the reducer reuses that root despite
        // this fieldGroup; typeWriteOptions protects its source in that case.
        // Manual calls retain their existing accumulation behavior.
        ...(options?.source === SOURCE.AutoRouting ? {fieldGroup: 'type'} : {}),
        ...writeOptions,
      },
      session.sessionId,
      this.manager,
    );
    return this.toChangeRef(ucSystemId, changeId);
  }

  async reverseSgPairDirection(
    ucSystemId: number,
    currentSourceSgSystemId: number,
    currentDestSgSystemId: number,
    options?: EditOptions,
  ): Promise<UsecaseChangeRef | null> {
    const {session} = this.uow.getWriteContext();
    const relationship = await this.findSubgraphPair(
      ucSystemId,
      currentSourceSgSystemId,
      currentDestSgSystemId,
    );
    if (!relationship) {
      throw new Error(
        `Subgraph pair (${currentSourceSgSystemId}, ${currentDestSgSystemId}) ` +
          `not found on UseCase ${ucSystemId}.`,
      );
    }
    await this.writer.writeDelta(
      {
        targetTable: ENTITY_NAMES.UseCaseSubgraphPair,
        targetSystemId: relationship.systemId,
        aggregateId: ucSystemId,
        fieldGroup: 'direction',
        delta: {
          sourceSubgraphSystemId: currentDestSgSystemId,
          destSubgraphSystemId: currentSourceSgSystemId,
        },
        ...options,
      },
      session.sessionId,
      this.manager,
    );
    const rootChangeId = await this.writeUsecaseDelta(
      ucSystemId,
      undefined,
      undefined,
      options,
      session.sessionId,
      true,
    );
    return this.toChangeRef(ucSystemId, rootChangeId);
  }

  // ── Helpers ───────────────────────────────────────────────────────────────────

  private async writeUsecaseDelta(
    ucSystemId: number,
    newType: UsecaseType | undefined,
    referencedComponents: ReferencedComponents | undefined,
    options: EditOptions | undefined,
    sessionId: number,
    writeMarker = false,
    sgkvAssignments?: readonly UsecaseSgkvAssignment[],
  ): Promise<number | null> {
    const usecaseDelta: Record<string, unknown> = {};
    if (newType !== undefined) usecaseDelta.type = newType;
    if (referencedComponents !== undefined) {
      usecaseDelta.referencedComponents = referencedComponents;
    }
    if (sgkvAssignments !== undefined) {
      usecaseDelta.sgkvAssignments = sgkvAssignments;
    }
    if (
      Object.keys(usecaseDelta).length === 0 &&
      (!writeMarker || options?.cache === true)
    ) {
      return null;
    }

    if (
      Object.keys(usecaseDelta).length === 0 &&
      options?.source === SOURCE.Manual
    ) {
      // A manual correction already has an aggregate root when Keep confirmed
      // it. Reuse that root instead of an incompatible whole-row empty marker.
      const roots = await new EditActionsQueryService(this.manager).query({
        sessionId,
        aggregateId: ucSystemId,
        targetTable: ENTITY_NAMES.UseCase,
        source: SOURCE.Manual,
        operations: [CHANGE_OPERATION.Update],
        changeStatus: CHANGE_STATUS.Staged,
      });
      const root = roots.find(
        row =>
          row.targetSystemId === ucSystemId &&
          row.fieldPath === null &&
          parseReferencedComponents(row.newValue as Record<string, unknown>) !==
            null,
      );
      if (root !== undefined) return root.changeId;
    }

    const typeOnlyAutomaticUpdate =
      options?.source === SOURCE.AutoRouting &&
      newType !== undefined &&
      referencedComponents === undefined &&
      sgkvAssignments === undefined;
    // Type-only structural writes need the same ownership protection as changeType.
    const writeOptions = typeOnlyAutomaticUpdate
      ? await this.typeWriteOptions(ucSystemId, sessionId, options)
      : options;
    return this.writer.writeDelta(
      {
        targetTable: ENTITY_NAMES.UseCase,
        targetSystemId: ucSystemId,
        aggregateId: ucSystemId,
        delta: usecaseDelta,
        ...(typeOnlyAutomaticUpdate ? {fieldGroup: 'type'} : {}),
        ...writeOptions,
      },
      sessionId,
      this.manager,
    );
  }

  /**
   * Preserves MANUAL ownership when derived type maintenance reuses a routing root.
   * A requested `fieldGroup: 'type'` is not a guarantee of a separate edit row:
   * the reducer first finds any existing row whose payload already contains type.
   * A replacement root owns type and dependencies, so the reducer updates that
   * root and normally makes the latest writer its source. Passing AUTO_ROUTING
   * would relabel the whole root, allowing the next automatic cleanup to delete
   * the manual choice, dependency references and SGKV assignments with it.
   * Keep roots contain references only, so their promotion still gets a separate
   * AUTO_ROUTING type slot. This protects ownership without blocking promotion
   * or changing the existing root's change ID or staged/unstaged status.
   */
  private async typeWriteOptions(
    ucSystemId: number,
    sessionId: number,
    options: EditOptions | undefined,
  ): Promise<EditOptions | undefined> {
    // Only automatic maintenance can accidentally take over a MANUAL type owner.
    if (options?.source !== SOURCE.AutoRouting) return options;
    // No status filter: STAGED and UNSTAGED manual roots both retain ownership.
    const roots = await new EditActionsQueryService(this.manager).query({
      sessionId, // Only edits in the current session.
      aggregateId: ucSystemId, // Only edits grouped under this usecase.
      targetTable: ENTITY_NAMES.UseCase, // Root edits, not membership/pair edits.
      source: SOURCE.Manual, // User-authored edits, not automatic proposals.
      operations: [CHANGE_OPERATION.Update], // Updates, not CREATE/DELETE actions.
    });
    const ownedType = roots.some(row => {
      const payload = row.newValue;
      return (
        // The action must target this usecase itself.
        row.targetSystemId === ucSystemId &&
        // Accumulated root payload, not a separate named-field slot.
        row.fieldPath === null &&
        // Safely inspect a non-null object payload; arrays are not root payloads.
        payload !== null &&
        typeof payload === 'object' &&
        !Array.isArray(payload) &&
        // Already owns type; a references-only Keep confirmation does not.
        Object.hasOwn(payload, 'type') &&
        // Require well-formed routing dependencies, not an unrelated type edit.
        // This checks payload shape; dependency validation checks entity existence.
        parseReferencedComponents(payload as Record<string, unknown>) !== null
      );
    });
    return ownedType ? {...options, source: SOURCE.Manual} : options;
  }

  private toChangeRef(
    systemId: number,
    changeId: number | null,
  ): UsecaseChangeRef | null {
    return changeId === null ? null : {systemId, changeId};
  }

  private async cancelPendingDelete(
    sessionId: number,
    ucSystemId: number,
  ): Promise<boolean> {
    // eslint-disable-next-line custom/no-raw-persistence-queries -- checking current DELETE rows is not expressible through the UseCase entity repository
    const pendingDeletes: unknown = await this.manager.query(
      `SELECT change_id
         FROM edit_actions
        WHERE session_id = $1
           AND target_system_id = $2
           AND target_table = $3
           AND operation = $4
         LIMIT 1`,
      [sessionId, ucSystemId, ENTITY_NAMES.UseCase, CHANGE_OPERATION.Delete],
    );
    if (!Array.isArray(pendingDeletes) || pendingDeletes.length === 0) {
      return false;
    }

    // eslint-disable-next-line custom/no-raw-persistence-queries -- removing the current DELETE is not expressible with the UseCase entity repository
    await this.manager.query(
      `DELETE FROM edit_actions
        WHERE session_id = $1
          AND target_system_id = $2
          AND target_table = $3
          AND operation = $4`,
      [sessionId, ucSystemId, ENTITY_NAMES.UseCase, CHANGE_OPERATION.Delete],
    );
    return true;
  }

  private async findSubgraphMembership(
    usecaseSystemId: number,
    subgraphSystemId: number,
  ): Promise<UseCaseSubgraphBase | undefined> {
    const sessionId = this.uow.getWriteContext().session.sessionId;
    const rows = await this.ucFetcher.getSubgraphMembershipRows(
      [usecaseSystemId],
      sessionId,
    );
    return rows.find(row => row.subgraphSystemId === subgraphSystemId);
  }

  private async findSubgraphPair(
    usecaseSystemId: number,
    sourceSubgraphSystemId: number,
    destSubgraphSystemId: number,
  ): Promise<UseCaseSubgraphPairBase | undefined> {
    const sessionId = this.uow.getWriteContext().session.sessionId;
    const rows = await this.ucFetcher.getSubgraphPairRows(
      [usecaseSystemId],
      sessionId,
    );
    return rows.find(
      row =>
        row.sourceSubgraphSystemId === sourceSubgraphSystemId &&
        row.destSubgraphSystemId === destSubgraphSystemId,
    );
  }
}

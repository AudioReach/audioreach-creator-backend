/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {DataSource, QueryRunner} from 'typeorm';
import {
  USECASE_TYPE,
  SOURCE,
  CHANGE_STATUS,
  CHANGE_OPERATION,
  READ_MODE,
  FAILED_ENTITY_REASON,
  type IdGenerationPort,
} from '@arc/core';
import {UseCase} from '@arc/core';
import {
  SESSION_MODE,
  SESSION_STATUS,
} from '../../../../src/persistence-typeorm-sqllite/entity-schema/edit-session/project-session.schema.js';
import {
  setupIntegrationTest,
  teardownIntegrationTest,
  setupEachTest,
  getTestDataSource,
  getTestRepository,
} from '../../helpers/test-database-setup.js';
import {TypeOrmUsecaseRepository} from '../../../../src/persistence-typeorm-sqllite/repositories/usecase/use-case.repository.js';
import {PendingChangeWriter} from '../../../../src/persistence-typeorm-sqllite/services/pending-change-writer.js';
import {PendingChangeCache} from '../../../../src/persistence-typeorm-sqllite/services/pending-change-cache.js';
import {EditActionsQueryService} from '../../../../src/persistence-typeorm-sqllite/queries/edit-session/edit-actions-query-service.js';
import {ENTITY_NAMES} from '../../../../src/persistence-typeorm-sqllite/entity-schema/entity-table-names.js';
import {ProjectSchema} from '../../../../src/persistence-typeorm-sqllite/entity-schema/project-data/project.schema.js';
import {ArcDbFileSchema} from '../../../../src/persistence-typeorm-sqllite/entity-schema/project-data/arc-db-file.schema.js';
import {ProjectSessionSchema} from '../../../../src/persistence-typeorm-sqllite/entity-schema/edit-session/project-session.schema.js';
import {KeyDefinitionSchema} from '../../../../src/persistence-typeorm-sqllite/entity-schema/definitions/key-value/key-definition.schema.js';
import {ValueDefinitionSchema} from '../../../../src/persistence-typeorm-sqllite/entity-schema/definitions/key-value/value-definition.schema.js';
import {
  describe,
  it,
  expect,
  beforeAll,
  afterAll,
  beforeEach,
  afterEach,
} from '@jest/globals';
import {ENTITY_TYPE} from '@arc/core';
import {IslandTransitionPhase} from '../../../../../../core/src/application/usecase-designer/use-case-creator/phases/island-transition/island-transition.phase.js';
import {RoutingChangeStagingPhase} from '../../../../../../core/src/application/usecase-designer/use-case-creator/phases/routing-change-staging/routing-change-staging.phase.js';
import {TopologyChangeAnalysisPhase} from '../../../../../../core/src/application/usecase-designer/use-case-creator/phases/topology-change-analysis/topology-change-analysis.phase.js';
import {TypeOrmCommitProjectionQuery} from '../../../../src/persistence-typeorm-sqllite/services/apply-changes/typeorm-commit-projection.query.js';
import {TypeOrmApplyChangesService} from '../../../../src/persistence-typeorm-sqllite/services/apply-changes/typeorm-apply-changes.service.js';
import {TypeOrmDiscardChangesService} from '../../../../src/persistence-typeorm-sqllite/services/apply-changes/typeorm-discard-changes.service.js';
import {ApplyEditActionReducer} from '../../../../src/persistence-typeorm-sqllite/services/apply-changes/apply-edit-action-reducer.js';
import {EditActionSchema} from '../../../../src/persistence-typeorm-sqllite/entity-schema/edit-session/edit-action.schema.js';
import {TypeOrmSessionRepository} from '../../../../src/persistence-typeorm-sqllite/repositories/session/typeorm-session.repository.js';
import {SameGkvCollisionResolutionStager} from '../../../../../../core/src/application/usecase-designer/use-case-creator/resolve-same-gkv-collision/same-gkv-collision-resolution-stager.js';
import {SameGkvCollisionService} from '../../../../../../core/src/application/usecase-designer/use-case-creator/phases/classification/same-gkv-collision.service.js';
import {ClassificationPhase} from '../../../../../../core/src/application/usecase-designer/use-case-creator/phases/classification/classification.phase.js';
import {OrphanValidationPhase} from '../../../../../../core/src/application/usecase-designer/use-case-creator/phases/orphan-validation.phase.js';
import {RoutingContext} from '../../../../../../core/src/application/usecase-designer/use-case-creator/contracts/routing-context.js';
import {createAutoRoutingInput} from '../../../../../../core/src/application/usecase-designer/use-case-creator/contracts/routing-input.js';
import {ManualUsecaseDependencyValidator} from '../../../../../../core/src/application/usecase-designer/use-case-creator/phases/pre-validation/manual-usecase-dependency-validator.js';
import {
  USECASE_CANDIDATE_KIND,
  type AutoUsecaseCandidate,
} from '../../../../../../core/src/application/usecase-designer/use-case-creator/contracts/routing-state.js';

const FILE_ID = 100;
const SG_ID_1 = 500;
const SG_ID_2 = 501;
let nextRelationshipId = 20_000;
let nextGeneratedId = 30_000;

async function seedProjectAndFile(ds: DataSource): Promise<void> {
  await getTestRepository(ProjectSchema).save({
    systemId: 1,
    name: 'P',
    description: '',
    type: 'Offline',
  });
  await getTestRepository(ArcDbFileSchema).save({
    systemId: FILE_ID,
    projectSystemId: 1,
    fileName: 'f.acdb',
    description: '',
    metadata: '{}',
    isTarget: true,
    lastReservedId: 0,
  });
}

async function seedSession(ds: DataSource): Promise<number> {
  const row = await getTestRepository(ProjectSessionSchema).save({
    fileSystemId: FILE_ID,
    userId: 'u',
    clientId: 'c',
    sessionMode: SESSION_MODE.Designer,
    status: SESSION_STATUS.Active,
    endedAt: null,
  });
  return row.sessionId;
}

async function seedSubgraph(ds: DataSource, sgId: number): Promise<void> {
  await ds.query(
    `INSERT INTO subgraphs (system_id, name, subgraph_id, is_imported, file_system_id) VALUES (?, 'sg${sgId}', ${sgId}, 0, ?)`,
    [sgId, FILE_ID],
  );
}

async function seedUseCase(
  ds: DataSource,
  ucId: number,
  aliasId: number,
  alias: string,
  type: string,
): Promise<void> {
  await ds.query(
    `INSERT INTO use_cases (system_id, alias_id, alias, type, file_system_id) VALUES (?, ?, ?, ?, ?)`,
    [ucId, aliasId, alias, type, FILE_ID],
  );
}

async function linkSg(
  ds: DataSource,
  ucId: number,
  sgId: number,
): Promise<number> {
  const systemId = nextRelationshipId++;
  await ds.query(
    `INSERT INTO use_case_subgraphs (system_id, usecase_system_id, subgraph_system_id) VALUES (?, ?, ?)`,
    [systemId, ucId, sgId],
  );
  return systemId;
}

async function linkPair(
  ds: DataSource,
  ucId: number,
  srcSg: number,
  destSg: number,
): Promise<number> {
  const systemId = nextRelationshipId++;
  await ds.query(
    `INSERT INTO use_case_subgraph_pairs (system_id, usecase_system_id, source_subgraph_system_id, dest_subgraph_system_id) VALUES (?, ?, ?, ?)`,
    [systemId, ucId, srcSg, destSg],
  );
  return systemId;
}

function makeWriter(manager: QueryRunner['manager']): PendingChangeWriter {
  return new PendingChangeWriter(
    new EditActionsQueryService(manager),
    new PendingChangeCache(),
  );
}

function makeUow(sessionId: number) {
  return {
    getWriteContext: () => ({
      session: {
        sessionId,
        fileSystemId: FILE_ID,
        mode: SESSION_MODE.Designer,
        projectId: '1',
      },
      groupId: 'test-group',
    }),
  } as any;
}

function makeRepo(
  manager: QueryRunner['manager'],
  sessionId: number,
): TypeOrmUsecaseRepository {
  const idGeneration: IdGenerationPort = {
    getNextId: async fileId => {
      expect(fileId).toBe(FILE_ID);
      return nextGeneratedId++;
    },
    reserveBlock: async () => nextGeneratedId,
    persistLastUsedId: async () => undefined,
  };
  return new TypeOrmUsecaseRepository(
    makeWriter(manager),
    manager,
    makeUow(sessionId),
    idGeneration,
  );
}

describe('TypeOrmUsecaseRepository (integration)', () => {
  let ds: DataSource;
  let qr: QueryRunner;
  let sessionId: number;

  beforeAll(async () => {
    await setupIntegrationTest();
  });
  afterAll(async () => {
    await teardownIntegrationTest();
  });
  beforeEach(async () => {
    await setupEachTest();
    nextRelationshipId = 20_000;
    nextGeneratedId = 30_000;
    ds = getTestDataSource();
    await seedProjectAndFile(ds);
    await seedSubgraph(ds, SG_ID_1);
    await seedSubgraph(ds, SG_ID_2);
    sessionId = await seedSession(ds);
    qr = ds.createQueryRunner();
    await qr.connect();
  });
  afterEach(async () => {
    if (qr?.isReleased === false) {
      await qr.release();
    }
  });

  // ── findUseCases ──────────────────────────────────────────────────────────

  describe('findUseCases', () => {
    it('returns [] when ucSystemIds is empty', async () => {
      const repo = makeRepo(qr.manager, sessionId);
      expect(await repo.findUseCases(FILE_ID, [])).toEqual({
        entityType: ENTITY_TYPE.UseCase,
        items: [],
        failed: [],
      });
    });

    it('returns UCs matching provided systemIds', async () => {
      await seedUseCase(ds, 1000, 1, 'uc-a', USECASE_TYPE.Linked);
      await seedUseCase(ds, 1001, 2, 'uc-b', USECASE_TYPE.Island);
      const repo = makeRepo(qr.manager, sessionId);
      const {items, failed} = await repo.findUseCases(FILE_ID, [1000]);
      expect(items).toHaveLength(1);
      expect(items[0].systemId).toBe(1000);
      expect(items[0].type).toBe(USECASE_TYPE.Linked);
      expect(failed).toEqual([]);
    });

    it('includes only the requested session-created usecase', async () => {
      const repo = makeRepo(qr.manager, sessionId);
      await qr.startTransaction();
      await repo.create(
        new UseCase({
          systemId: 9001,
          fileSystemId: FILE_ID,
          alias: 'session-created',
          keyVector: {valueSystemIds: []},
          subgraphSystemIds: [],
          subgraphPairs: [],
        }),
        {source: SOURCE.AutoRouting},
      );
      await qr.commitTransaction();

      await expect(repo.findUseCases(FILE_ID, [9001])).resolves.toEqual({
        entityType: ENTITY_TYPE.UseCase,
        items: [expect.objectContaining({systemId: 9001})],
        failed: [],
      });
      await expect(repo.findUseCases(FILE_ID, [9002])).resolves.toEqual({
        entityType: ENTITY_TYPE.UseCase,
        items: [],
        failed: [{systemId: 9002, reason: FAILED_ENTITY_REASON.NotFound}],
      });
    });

    it('hydrates session-created GKV values and applies their DELETE payload', async () => {
      const repo = makeRepo(qr.manager, sessionId);
      const uc = new UseCase({
        systemId: 9001,
        fileSystemId: FILE_ID,
        alias: 'gkv-overlay',
        keyVector: {valueSystemIds: [7001, 7002]},
        subgraphSystemIds: [],
        subgraphPairs: [],
      });
      await qr.startTransaction();
      const result = await repo.create(uc, {source: SOURCE.AutoRouting});
      await qr.commitTransaction();

      expect(
        (await repo.findUseCases(FILE_ID, [uc.systemId])).items[0].keyVector
          .valueSystemIds,
      ).toEqual([7001, 7002]);

      const [gkvRow] = (await ds.query(
        `SELECT target_system_id FROM edit_actions
           WHERE session_id = ? AND target_table = 'UsecaseGkvValues'
             AND json_extract(new_value, '$.valueDefSystemId') = ?`,
        [sessionId, 7001],
      )) as Array<{target_system_id: number}>;
      await qr.startTransaction();
      await makeWriter(qr.manager).writeDelete(
        {
          targetTable: ENTITY_NAMES.UsecaseGkvValues,
          targetSystemId: gkvRow.target_system_id,
          aggregateId: uc.systemId,
          source: SOURCE.AutoRouting,
        },
        sessionId,
        qr.manager,
      );
      await qr.commitTransaction();

      expect(
        (await repo.findUseCases(FILE_ID, [uc.systemId])).items[0].keyVector
          .valueSystemIds,
      ).toEqual([7002]);
    });

    it('hydrates subgraphSystemIds and subgraphPairs', async () => {
      await seedUseCase(ds, 1000, 1, 'uc-a', USECASE_TYPE.Linked);
      await linkSg(ds, 1000, SG_ID_1);
      await linkSg(ds, 1000, SG_ID_2);
      await linkPair(ds, 1000, SG_ID_1, SG_ID_2);
      const repo = makeRepo(qr.manager, sessionId);
      const {
        items: [uc],
      } = await repo.findUseCases(FILE_ID, [1000]);
      expect(uc.subgraphSystemIds.sort()).toEqual([SG_ID_1, SG_ID_2]);
      expect(uc.subgraphPairs).toEqual([
        {sourceSubgraphSystemId: SG_ID_1, destSubgraphSystemId: SG_ID_2},
      ]);
    });

    it('Committed mode returns base table state ignoring session edits', async () => {
      await seedUseCase(ds, 1000, 1, 'uc-a', USECASE_TYPE.Linked);
      const membershipSystemId = await linkSg(ds, 1000, SG_ID_1);
      // Stage a DELETE on the UseCaseSubgraph junction
      await ds.query(
        `INSERT INTO edit_actions (session_id, aggregate_id, target_system_id, target_table, operation, field_path, new_value, source, change_status, linked_entity_group_id, created_at)
         VALUES (?, ?, ?, 'UseCaseSubgraph', 'DELETE', NULL, '{}', 'MANUAL', 'STAGED', NULL, datetime('now'))`,
        [sessionId, 1000, membershipSystemId],
      );
      const repo = makeRepo(qr.manager, sessionId);
      const committed = await repo.findUseCases(FILE_ID, [1000], {
        readMode: READ_MODE.Committed,
      });
      expect(committed.items[0].subgraphSystemIds).toContain(SG_ID_1);
    });

    it('applies relationship DELETE actions by internal row systemId', async () => {
      await seedUseCase(ds, 1000, 1, 'uc-a', USECASE_TYPE.Linked);
      await linkSg(ds, 1000, SG_ID_1);
      const repo = makeRepo(qr.manager, sessionId);

      await qr.startTransaction();
      await repo.applyStructuralChange(
        1000,
        {removedSgSystemIds: [SG_ID_1]},
        {source: SOURCE.AutoRouting},
      );
      await qr.commitTransaction();

      const {
        items: [overlaid],
      } = await repo.findUseCases(FILE_ID, [1000]);
      expect(overlaid.subgraphSystemIds).toEqual([]);
    });
  });

  // ── findUseCasesBySubgraphs ─────────────────────────────────────────────────────────

  describe('findUseCasesBySubgraphs', () => {
    it('returns usecases containing the specified subgraph', async () => {
      await seedUseCase(ds, 1000, 1, 'uc-a', USECASE_TYPE.Linked);
      await seedUseCase(ds, 1001, 2, 'uc-b', USECASE_TYPE.Island);
      await linkSg(ds, 1000, SG_ID_1);
      await linkSg(ds, 1001, SG_ID_2);
      const repo = makeRepo(qr.manager, sessionId);

      const result = await repo.findUseCasesBySubgraphs(FILE_ID, [SG_ID_1]);

      expect(result).toHaveLength(1);
      expect(result[0].systemId).toBe(1000);
      expect(result[0].subgraphSystemIds).toEqual([SG_ID_1]);
    });

    it('returns each usecase once across several subgraphs', async () => {
      await seedUseCase(ds, 1000, 1, 'uc-a', USECASE_TYPE.Linked);
      await seedUseCase(ds, 1001, 2, 'uc-b', USECASE_TYPE.Island);
      await linkSg(ds, 1000, SG_ID_1);
      await linkSg(ds, 1000, SG_ID_2);
      await linkSg(ds, 1001, SG_ID_2);
      const repo = makeRepo(qr.manager, sessionId);

      const result = await repo.findUseCasesBySubgraphs(FILE_ID, [
        SG_ID_1,
        SG_ID_2,
      ]);

      expect(result.map(uc => uc.systemId).sort()).toEqual([1000, 1001]);
    });

    it('returns every subgraph of a matching usecase, not only the queried ones', async () => {
      await seedUseCase(ds, 1000, 1, 'uc-a', USECASE_TYPE.Linked);
      await linkSg(ds, 1000, SG_ID_1);
      await linkSg(ds, 1000, SG_ID_2);
      const repo = makeRepo(qr.manager, sessionId);

      const [uc] = await repo.findUseCasesBySubgraphs(FILE_ID, [SG_ID_1]);

      expect([...uc.subgraphSystemIds].sort()).toEqual([SG_ID_1, SG_ID_2]);
    });

    it('returns [] when the subgraph has no usecases', async () => {
      const repo = makeRepo(qr.manager, sessionId);

      await expect(
        repo.findUseCasesBySubgraphs(FILE_ID, [SG_ID_1]),
      ).resolves.toEqual([]);
    });

    it('returns [] for no subgraphs', async () => {
      await seedUseCase(ds, 1000, 1, 'uc-a', USECASE_TYPE.Linked);
      await linkSg(ds, 1000, SG_ID_1);
      const repo = makeRepo(qr.manager, sessionId);

      await expect(repo.findUseCasesBySubgraphs(FILE_ID, [])).resolves.toEqual(
        [],
      );
    });
  });

  // ── findUseCaseReadModels (inherited query read) ────────────────────────────

  describe('findUseCaseReadModels', () => {
    async function seedTwoUsecases(): Promise<void> {
      await seedUseCase(ds, 1000, 1, 'uc-a', USECASE_TYPE.Linked);
      await seedUseCase(ds, 1001, 2, 'uc-b', USECASE_TYPE.Island);
      await linkSg(ds, 1000, SG_ID_1);
      await linkSg(ds, 1001, SG_ID_2);
    }

    async function idsOf(
      query?: Parameters<TypeOrmUsecaseRepository['findUseCaseReadModels']>[1],
    ): Promise<number[]> {
      const result = await makeRepo(
        qr.manager,
        sessionId,
      ).findUseCaseReadModels(FILE_ID, query);
      return result.items.map(uc => uc.systemId).sort();
    }

    it('returns every usecase of the file with no query', async () => {
      await seedTwoUsecases();
      await expect(idsOf()).resolves.toEqual([1000, 1001]);
    });

    it('returns only the requested ids', async () => {
      await seedTwoUsecases();
      await expect(idsOf({ids: [1001]})).resolves.toEqual([1001]);
    });

    it('returns no usecases for an empty id list', async () => {
      await seedTwoUsecases();
      await expect(idsOf({ids: []})).resolves.toEqual([]);
    });

    it('applies the filter', async () => {
      await seedTwoUsecases();
      await expect(
        idsOf({
          filter: {
            type: 'condition',
            field: 'subgraphNaturalId',
            value: SG_ID_2,
          },
        }),
      ).resolves.toEqual([1001]);
    });

    it('reports requested ids that do not exist as NOT_FOUND', async () => {
      await seedTwoUsecases();
      const result = await makeRepo(
        qr.manager,
        sessionId,
      ).findUseCaseReadModels(FILE_ID, {ids: [1000, 4242]});
      expect(result.items.map(uc => uc.systemId)).toEqual([1000]);
      expect(result.failed).toEqual([
        {systemId: 4242, reason: FAILED_ENTITY_REASON.NotFound},
      ]);
    });

    it('applies the filter within the requested ids', async () => {
      await seedTwoUsecases();
      await expect(
        idsOf({
          ids: [1000],
          filter: {
            type: 'condition',
            field: 'subgraphNaturalId',
            value: SG_ID_2,
          },
        }),
      ).resolves.toEqual([]);
    });

    it('sees a usecase created earlier in the same transaction', async () => {
      const repo = makeRepo(qr.manager, sessionId);
      await qr.startTransaction();
      await repo.create(
        new UseCase({
          systemId: 9001,
          fileSystemId: FILE_ID,
          alias: 'uncommitted',
          keyVector: {valueSystemIds: []},
          subgraphSystemIds: [],
          subgraphPairs: [],
        }),
        {source: SOURCE.AutoRouting},
      );

      const result = await repo.findUseCaseReadModels(FILE_ID, {ids: [9001]});
      await qr.rollbackTransaction();

      expect(result).toEqual({
        entityType: ENTITY_TYPE.UseCase,
        items: [
          expect.objectContaining({systemId: 9001, alias: 'uncommitted'}),
        ],
        failed: [],
      });
    });
  });

  // ── findUseCaseIdentities (inherited query read) ────────────────────────────

  describe('findUseCaseIdentities', () => {
    async function seedGkv(ucId: number, valueDefSystemId: number) {
      await ds.query(
        `INSERT INTO usecase_gkv_values (system_id, usecase_system_id, value_def_system_id) VALUES (?, ?, ?)`,
        [nextRelationshipId++, ucId, valueDefSystemId],
      );
    }

    beforeEach(async () => {
      await getTestRepository(KeyDefinitionSchema).save({
        systemId: 70,
        fileSystemId: FILE_ID,
        naturalId: 7,
        name: 'Device',
      });
      await getTestRepository(ValueDefinitionSchema).save({
        systemId: 700,
        keySystemId: 70,
        naturalId: 70,
        name: 'Speaker',
      });
    });

    it('returns the alias and GKV pairs of each use case in request order', async () => {
      await seedUseCase(ds, 1000, 1, 'uc-a', USECASE_TYPE.Linked);
      await seedUseCase(ds, 1001, 2, '', USECASE_TYPE.Island);
      await seedGkv(1000, 700);
      await seedGkv(1001, 700);

      const result = await makeRepo(
        qr.manager,
        sessionId,
      ).findUseCaseIdentities(FILE_ID, [1001, 1000, 4242]);

      const gkv = [
        {
          key: {name: 'Device', naturalId: 7},
          value: {name: 'Speaker', naturalId: 70},
        },
      ];
      expect(result.items).toEqual([
        {entityType: ENTITY_TYPE.UseCase, systemId: 1001, identity: {gkv}},
        {
          entityType: ENTITY_TYPE.UseCase,
          systemId: 1000,
          identity: {alias: 'uc-a', gkv},
        },
      ]);
      expect(result.failed).toEqual([
        {systemId: 4242, reason: FAILED_ENTITY_REASON.NotFound},
      ]);
    });

    it('names a use case deleted in the session from committed data', async () => {
      await seedUseCase(ds, 1000, 1, 'uc-a', USECASE_TYPE.Linked);
      await seedGkv(1000, 700);
      const repo = makeRepo(qr.manager, sessionId);
      await repo.delete(1000);

      const result = await repo.findUseCaseIdentities(FILE_ID, [1000]);

      expect(result.items).toEqual([
        {
          entityType: ENTITY_TYPE.UseCase,
          systemId: 1000,
          identity: {
            alias: 'uc-a',
            gkv: [
              {
                key: {name: 'Device', naturalId: 7},
                value: {name: 'Speaker', naturalId: 70},
              },
            ],
          },
        },
      ]);
      expect(result.failed).toEqual([]);
    });

    it('names a use case whose GKV value was deleted in the session from committed data', async () => {
      await seedUseCase(ds, 1000, 1, 'uc-a', USECASE_TYPE.Linked);
      await seedGkv(1000, 700);
      await makeWriter(qr.manager).writeDelete(
        {
          targetTable: ENTITY_NAMES.ValueDefinition,
          targetSystemId: 700,
          aggregateId: 700,
          source: SOURCE.Manual,
        },
        sessionId,
        qr.manager,
      );

      const result = await makeRepo(
        qr.manager,
        sessionId,
      ).findUseCaseIdentities(FILE_ID, [1000]);

      expect(result.items).toEqual([
        {
          entityType: ENTITY_TYPE.UseCase,
          systemId: 1000,
          identity: {
            alias: 'uc-a',
            gkv: [
              {
                key: {name: 'Device', naturalId: 7},
                value: {name: 'Speaker', naturalId: 70},
              },
            ],
          },
        },
      ]);
      expect(result.failed).toEqual([]);
    });
  });

  // ── findAllUseCases ──────────────────────────────────────────────────────────────────

  describe('findAllUseCases', () => {
    it('returns all UCs on the file', async () => {
      await seedUseCase(ds, 1000, 1, 'uc-a', USECASE_TYPE.Linked);
      await seedUseCase(ds, 1001, 2, 'uc-b', USECASE_TYPE.Ec);
      const repo = makeRepo(qr.manager, sessionId);
      const result = await repo.findAllUseCases(FILE_ID);
      expect(result.map(u => u.systemId).sort()).toEqual([1000, 1001]);
    });

    it('returns base relationships in committed mode while overlay applies staged cascade deletes', async () => {
      await seedUseCase(ds, 1000, 1, 'uc-a', USECASE_TYPE.Linked);
      const firstMembershipSystemId = await linkSg(ds, 1000, SG_ID_1);
      const secondMembershipSystemId = await linkSg(ds, 1000, SG_ID_2);
      const pairSystemId = await linkPair(ds, 1000, SG_ID_1, SG_ID_2);
      const repo = makeRepo(qr.manager, sessionId);

      await qr.startTransaction();
      for (const [targetSystemId, targetTable] of [
        [firstMembershipSystemId, 'UseCaseSubgraph'],
        [secondMembershipSystemId, 'UseCaseSubgraph'],
        [pairSystemId, 'UseCaseSubgraphPair'],
      ] as const) {
        await qr.manager.query(
          `INSERT INTO edit_actions (session_id, aggregate_id, target_system_id, target_table, operation, field_path, new_value, source, change_status, linked_entity_group_id, created_at)
           VALUES (?, ?, ?, ?, 'DELETE', NULL, '{}', 'MANUAL', 'STAGED', NULL, datetime('now'))`,
          [sessionId, 1000, targetSystemId, targetTable],
        );
      }
      await qr.commitTransaction();

      const [overlaid] = await repo.findAllUseCases(FILE_ID);
      expect(overlaid.subgraphSystemIds).toEqual([]);
      expect(overlaid.subgraphPairs).toEqual([]);

      const [committed] = await repo.findAllUseCases(FILE_ID, {
        readMode: READ_MODE.Committed,
      });
      expect(committed.subgraphSystemIds.sort()).toEqual([SG_ID_1, SG_ID_2]);
      expect(committed.subgraphPairs).toEqual([
        {sourceSubgraphSystemId: SG_ID_1, destSubgraphSystemId: SG_ID_2},
      ]);
    });
  });

  // ── findWithActiveEdits ──────────────────────────────────────────────────────

  describe('findActiveManualUseCaseEdits', () => {
    it('returns UCs with active MANUAL source edit_actions', async () => {
      await seedUseCase(ds, 1000, 1, 'uc-a', USECASE_TYPE.Linked);
      await ds.query(
        `INSERT INTO edit_actions (session_id, aggregate_id, target_system_id, target_table, operation, field_path, new_value, source, change_status, linked_entity_group_id, created_at)
         VALUES (?, ?, ?, 'UseCase', 'UPDATE', NULL, '{}', 'MANUAL', 'UNSTAGED', NULL, datetime('now'))`,
        [sessionId, 1000, 1000],
      );
      const repo = makeRepo(qr.manager, sessionId);
      const result = await repo.findActiveManualUseCaseEdits(FILE_ID);
      expect(result).toEqual([
        expect.objectContaining({
          usecase: expect.objectContaining({systemId: 1000}),
          operation: CHANGE_OPERATION.Update,
          referencedComponents: null,
        }),
      ]);
    });

    it('excludes AUTO_ROUTING edits', async () => {
      await seedUseCase(ds, 1000, 1, 'uc-a', USECASE_TYPE.Linked);
      await ds.query(
        `INSERT INTO edit_actions (session_id, aggregate_id, target_system_id, target_table, operation, field_path, new_value, source, change_status, linked_entity_group_id, created_at)
         VALUES (?, ?, ?, 'UseCase', 'UPDATE', NULL, '{}', 'AUTO_ROUTING', 'UNSTAGED', NULL, datetime('now'))`,
        [sessionId, 1000, 1000],
      );
      const repo = makeRepo(qr.manager, sessionId);
      expect(await repo.findActiveManualUseCaseEdits(FILE_ID)).toEqual([]);
    });

    it('preserves each manual action metadata and hydrated usecase', async () => {
      await seedUseCase(ds, 1000, 1, 'uc-a', USECASE_TYPE.Linked);
      await ds.query(
        `INSERT INTO edit_actions (session_id, aggregate_id, target_system_id, target_table, operation, field_path, new_value, source, change_status, linked_entity_group_id, created_at)
         VALUES (?, ?, ?, 'UseCase', 'UPDATE', NULL, ?, 'MANUAL', 'UNSTAGED', NULL, datetime('now'))`,
        [
          sessionId,
          1000,
          1000,
          JSON.stringify({
            referencedComponents: {
              sgSystemIds: [SG_ID_1],
              dataLinkSystemIds: [600],
              controlLinkSystemIds: [],
            },
          }),
        ],
      );

      const [result] = await makeRepo(
        qr.manager,
        sessionId,
      ).findActiveManualUseCaseEdits(FILE_ID);
      expect(result).toEqual(
        expect.objectContaining({
          changeId: expect.any(Number),
          operation: CHANGE_OPERATION.Update,
          usecase: expect.objectContaining({systemId: 1000}),
          referencedComponents: {
            sgSystemIds: [SG_ID_1],
            dataLinkSystemIds: [600],
            controlLinkSystemIds: [],
          },
        }),
      );
    });

    it('retains a manual action when its effective usecase is missing', async () => {
      await ds.query(
        `INSERT INTO edit_actions (session_id, aggregate_id, target_system_id, target_table, operation, field_path, new_value, source, change_status, linked_entity_group_id, created_at)
         VALUES (?, ?, ?, 'UseCase', 'UPDATE', NULL, '{}', 'MANUAL', 'UNSTAGED', NULL, datetime('now'))`,
        [sessionId, 9999, 9999],
      );

      await expect(
        makeRepo(qr.manager, sessionId).findActiveManualUseCaseEdits(FILE_ID),
      ).resolves.toEqual([
        expect.objectContaining({
          changeId: expect.any(Number),
          operation: CHANGE_OPERATION.Update,
          usecase: null,
          referencedComponents: null,
        }),
      ]);
    });

    it('includes the current UPDATE projection', async () => {
      await seedUseCase(ds, 1000, 1, 'uc-a', USECASE_TYPE.Linked);
      await ds.query(
        `INSERT INTO edit_actions (session_id, aggregate_id, target_system_id, target_table, operation, field_path, new_value, source, change_status, linked_entity_group_id, created_at)
         VALUES (?, ?, ?, 'UseCase', 'UPDATE', NULL, '{}', 'MANUAL', 'UNSTAGED', NULL, datetime('now'))`,
        [sessionId, 1000, 1000],
      );
      const repo = makeRepo(qr.manager, sessionId);
      expect(await repo.findActiveManualUseCaseEdits(FILE_ID)).toEqual([
        expect.objectContaining({
          operation: CHANGE_OPERATION.Update,
          usecase: expect.objectContaining({systemId: 1000}),
        }),
      ]);
    });
  });

  // ── create ───────────────────────────────────────────────────────────────────

  describe('create', () => {
    it('emits CREATE edit_actions for UseCase + SG junctions + pair junctions', async () => {
      await qr.startTransaction();
      const repo = makeRepo(qr.manager, sessionId);
      const uc = new UseCase({
        systemId: 1000,
        fileSystemId: FILE_ID,
        aliasId: 1,
        alias: 'uc-a',
        type: USECASE_TYPE.Linked,
        subgraphSystemIds: [SG_ID_1, SG_ID_2],
        subgraphPairs: [
          {sourceSubgraphSystemId: SG_ID_1, destSubgraphSystemId: SG_ID_2},
        ],
        keyVector: {valueSystemIds: []},
      });
      const result = await repo.create(uc, {source: SOURCE.AutoRouting});
      await qr.commitTransaction();

      const rows: any[] = await ds.query(
        `SELECT change_id, target_system_id, target_table, operation, source, change_status FROM edit_actions WHERE session_id = ? AND aggregate_id = ? ORDER BY change_id`,
        [sessionId, 1000],
      );
      expect(rows.map((r: any) => r.target_table).sort()).toEqual([
        'UseCase',
        'UseCaseSubgraph',
        'UseCaseSubgraph',
        'UseCaseSubgraphPair',
      ]);
      for (const r of rows) {
        expect(r.operation).toBe('CREATE');
        expect(r.source).toBe('AUTO_ROUTING');
        expect(r.change_status).toBe('UNSTAGED');
      }
      const relationshipIds = rows
        .filter((r: any) => r.target_table !== 'UseCase')
        .map((r: any) => r.target_system_id);
      expect(new Set(relationshipIds).size).toBe(3);
      expect(relationshipIds).not.toContain(SG_ID_1);
      expect(relationshipIds).not.toContain(SG_ID_2);
      const rootRow = rows.find((row: any) => row.target_table === 'UseCase');
      expect(result).toEqual({systemId: 1000, changeId: rootRow.change_id});
    });

    it('persists a MANUAL/STAGED usecase group with references and content-only SGKV assignments', async () => {
      const repo = makeRepo(qr.manager, sessionId);
      const usecase = new UseCase({
        systemId: 1000,
        fileSystemId: FILE_ID,
        aliasId: 1,
        alias: 'manual-usecase',
        type: USECASE_TYPE.Island,
        keyVector: {valueSystemIds: [7001, 7002]},
        subgraphSystemIds: [SG_ID_1, SG_ID_2],
        subgraphPairs: [
          {sourceSubgraphSystemId: SG_ID_2, destSubgraphSystemId: SG_ID_1},
        ],
      });
      const referencedComponents = {
        sgSystemIds: [SG_ID_1, SG_ID_2],
        dataLinkSystemIds: [600],
        controlLinkSystemIds: [601],
      };
      const sgkvAssignments = [
        {subgraphSystemId: SG_ID_1, valueDefinitionSystemIds: [7001]},
        {subgraphSystemId: SG_ID_2, valueDefinitionSystemIds: [7002]},
      ];

      await qr.startTransaction();
      await repo.create(
        usecase,
        {source: SOURCE.Manual},
        referencedComponents,
        sgkvAssignments,
      );
      await qr.commitTransaction();

      const actions = await new EditActionsQueryService(ds.manager).query({
        sessionId,
        aggregateId: usecase.systemId,
        source: SOURCE.Manual,
        changeStatus: CHANGE_STATUS.Staged,
      });
      expect(actions).toHaveLength(6);
      expect(
        new Set(actions.map(action => action.linkedEntityGroupId)),
      ).toEqual(new Set([null]));
      expect(
        actions.every(
          action =>
            action.operation === CHANGE_OPERATION.Create &&
            action.source === SOURCE.Manual &&
            action.changeStatus === CHANGE_STATUS.Staged,
        ),
      ).toBe(true);

      const rootAction = actions.find(
        action => action.targetTable === ENTITY_NAMES.UseCase,
      );
      expect(rootAction?.newValue).toEqual(
        expect.objectContaining({
          referencedComponents,
          sgkvAssignments,
        }),
      );
      expect(
        actions
          .filter(action => action.targetTable === ENTITY_NAMES.UseCaseSubgraph)
          .map(action => action.newValue),
      ).toEqual(
        expect.arrayContaining([
          {usecaseSystemId: 1000, subgraphSystemId: SG_ID_1},
          {usecaseSystemId: 1000, subgraphSystemId: SG_ID_2},
        ]),
      );
      expect(
        actions.find(
          action => action.targetTable === ENTITY_NAMES.UseCaseSubgraphPair,
        )?.newValue,
      ).toEqual({
        usecaseSystemId: 1000,
        sourceSubgraphSystemId: SG_ID_2,
        destSubgraphSystemId: SG_ID_1,
      });

      const {
        items: [hydrated],
      } = await repo.findUseCases(FILE_ID, [1000]);
      expect(hydrated).toEqual(
        expect.objectContaining({
          systemId: 1000,
          subgraphSystemIds: [SG_ID_1, SG_ID_2],
          subgraphPairs: [
            {
              sourceSubgraphSystemId: SG_ID_2,
              destSubgraphSystemId: SG_ID_1,
            },
          ],
          keyVector: {valueSystemIds: [7001, 7002]},
        }),
      );
      await expect(repo.findActiveManualUseCaseEdits(FILE_ID)).resolves.toEqual(
        [
          expect.objectContaining({
            operation: CHANGE_OPERATION.Create,
            referencedComponents,
            usecase: expect.objectContaining({systemId: 1000}),
          }),
        ],
      );
    });

    it('creates distinct edit targets when usecases share an SG and pair', async () => {
      const pair = {
        sourceSubgraphSystemId: SG_ID_1,
        destSubgraphSystemId: SG_ID_2,
      };
      const repo = makeRepo(qr.manager, sessionId);
      await qr.startTransaction();
      await repo.create(
        new UseCase({
          systemId: 1000,
          fileSystemId: FILE_ID,
          alias: 'uc-a',
          keyVector: {valueSystemIds: []},
          subgraphSystemIds: [SG_ID_1, SG_ID_2],
          subgraphPairs: [pair],
        }),
        {source: SOURCE.AutoRouting},
      );
      await repo.create(
        new UseCase({
          systemId: 1001,
          fileSystemId: FILE_ID,
          alias: 'uc-b',
          keyVector: {valueSystemIds: []},
          subgraphSystemIds: [SG_ID_1, SG_ID_2],
          subgraphPairs: [pair],
        }),
        {source: SOURCE.AutoRouting},
      );
      await qr.commitTransaction();

      const rows: any[] = await ds.query(
        `SELECT target_system_id FROM edit_actions
          WHERE session_id = ? AND target_table IN ('UseCaseSubgraph', 'UseCaseSubgraphPair')`,
        [sessionId],
      );
      expect(rows).toHaveLength(6);
      expect(new Set(rows.map(r => r.target_system_id)).size).toBe(6);
    });

    it('stages GKV relationship actions in the usecase change group', async () => {
      const repo = makeRepo(qr.manager, sessionId);
      await qr.startTransaction();
      await repo.create(
        new UseCase({
          systemId: 1000,
          fileSystemId: FILE_ID,
          alias: 'gkv-actions',
          keyVector: {valueSystemIds: [7001, 7002]},
          subgraphSystemIds: [SG_ID_1, SG_ID_2],
          subgraphPairs: [
            {
              sourceSubgraphSystemId: SG_ID_1,
              destSubgraphSystemId: SG_ID_2,
            },
          ],
        }),
        {source: SOURCE.AutoRouting},
      );
      await qr.commitTransaction();

      const rows: Array<{
        target_table: string;
        target_system_id: number;
        linked_entity_group_id: string | null;
        new_value: string;
      }> = await ds.query(
        `SELECT target_table, target_system_id, linked_entity_group_id, new_value
           FROM edit_actions WHERE session_id = ? AND aggregate_id = ?`,
        [sessionId, 1000],
      );
      const gkvRows = rows.filter(
        row => row.target_table === 'UsecaseGkvValues',
      );
      expect(rows).toHaveLength(6);
      expect(gkvRows).toHaveLength(2);
      expect(new Set(rows.map(row => row.linked_entity_group_id))).toEqual(
        new Set([null]),
      );
      expect(new Set(rows.map(row => row.target_system_id)).size).toBe(6);
      expect(gkvRows.map(row => JSON.parse(row.new_value))).toEqual(
        expect.arrayContaining([
          {usecaseSystemId: 1000, valueDefSystemId: 7001},
          {usecaseSystemId: 1000, valueDefSystemId: 7002},
        ]),
      );
    });
  });

  // ── delete ───────────────────────────────────────────────────────────────────

  describe('delete', () => {
    it('emits DELETE edit_action on UseCase', async () => {
      await seedUseCase(ds, 1000, 1, 'uc-a', USECASE_TYPE.Linked);
      await qr.startTransaction();
      const repo = makeRepo(qr.manager, sessionId);
      const uc = new UseCase({
        systemId: 1000,
        fileSystemId: FILE_ID,
        aliasId: 1,
        alias: 'uc-a',
        type: USECASE_TYPE.Linked,
        subgraphSystemIds: [],
        subgraphPairs: [],
        keyVector: {valueSystemIds: []},
      });
      const result = await repo.delete(uc.systemId, {
        source: SOURCE.AutoRouting,
      });
      await qr.commitTransaction();

      const rows: any[] = await ds.query(
        `SELECT change_id, operation, source FROM edit_actions WHERE session_id = ? AND target_system_id = ? AND target_table = 'UseCase'`,
        [sessionId, 1000],
      );
      expect(rows).toHaveLength(1);
      expect(rows[0].operation).toBe('DELETE');
      expect(rows[0].source).toBe('AUTO_ROUTING');
      expect(result).toEqual({systemId: 1000, changeId: rows[0].change_id});
    });

    it('returns null when the edit is deferred to the pending-change cache', async () => {
      await qr.startTransaction();
      const result = await makeRepo(qr.manager, sessionId).delete(1000, {
        cache: true,
        source: SOURCE.AutoRouting,
      });
      await qr.commitTransaction();

      expect(result).toBeNull();
      const rows: any[] = await ds.query(
        `SELECT change_id FROM edit_actions WHERE session_id = ? AND target_system_id = ?`,
        [sessionId, 1000],
      );
      expect(rows).toEqual([]);
    });
  });

  // ── changeType ───────────────────────────────────────────────────────────────

  describe('changeType', () => {
    it.each([
      [USECASE_TYPE.Island, CHANGE_STATUS.Staged],
      [USECASE_TYPE.Linked, CHANGE_STATUS.Staged],
      [USECASE_TYPE.Island, CHANGE_STATUS.Unstaged],
      [USECASE_TYPE.Linked, CHANGE_STATUS.Unstaged],
    ] as const)(
      'keeps a manual replacement authoritative during derived type maintenance (%s, %s)',
      async (initialType, changeStatus) => {
        await seedUseCase(ds, 1000, 1, 'replacement', USECASE_TYPE.Island);
        await linkSg(ds, 1000, SG_ID_1);
        await linkSg(ds, 1000, SG_ID_2);
        const references = {
          sgSystemIds: [SG_ID_1, SG_ID_2],
          dataLinkSystemIds: [],
          controlLinkSystemIds: [],
        };
        await qr.startTransaction();
        try {
          const repo = makeRepo(qr.manager, sessionId);
          const replaced = await repo.applyStructuralChange(
            1000,
            {newType: initialType},
            {source: SOURCE.Manual},
            references,
            [],
          );
          await new TypeOrmSessionRepository(
            qr.manager,
          ).updateChangeStatusByAggregateIds(sessionId, [1000], changeStatus);
          const maintained = await repo.changeType(1000, USECASE_TYPE.Linked, {
            source: SOURCE.AutoRouting,
          });
          expect(maintained).toEqual(
            initialType === USECASE_TYPE.Linked ? null : replaced,
          );
          const roots = await qr.manager
            .getRepository(EditActionSchema)
            .find({where: {sessionId}});
          expect(roots).toEqual([
            expect.objectContaining({
              changeId: replaced?.changeId,
              source: SOURCE.Manual,
              changeStatus,
              newValue: {
                type: USECASE_TYPE.Linked,
                referencedComponents: references,
                sgkvAssignments: [],
              },
            }),
          ]);
          await new TypeOrmSessionRepository(
            qr.manager,
            makeWriter(qr.manager),
          ).deleteEditActionsBySource(sessionId, SOURCE.AutoRouting);
          expect(await qr.manager.getRepository(EditActionSchema).count()).toBe(
            1,
          );
          await qr.commitTransaction();
        } finally {
          if (qr.isTransactionActive) await qr.rollbackTransaction();
        }
      },
    );

    it('stores an automatic type update separately from the manual Keep confirmation', async () => {
      await seedUseCase(ds, 1000, 1, 'kept', USECASE_TYPE.Island);
      await linkSg(ds, 1000, SG_ID_1);
      await linkSg(ds, 1000, SG_ID_2);
      const references = {
        sgSystemIds: [SG_ID_1, SG_ID_2],
        dataLinkSystemIds: [],
        controlLinkSystemIds: [],
      };
      await qr.startTransaction();
      try {
        const repo = makeRepo(qr.manager, sessionId);
        const kept = await repo.applyStructuralChange(
          1000,
          {},
          {source: SOURCE.Manual},
          references,
        );
        const promoted = await repo.changeType(1000, USECASE_TYPE.Linked, {
          source: SOURCE.AutoRouting,
        });
        const rows = await qr.manager
          .getRepository(EditActionSchema)
          .find({where: {sessionId}});
        expect(rows).toHaveLength(2);
        expect(rows.find(row => row.source === SOURCE.Manual)).toMatchObject({
          changeId: kept?.changeId,
          fieldPath: null,
          changeStatus: CHANGE_STATUS.Staged,
          newValue: {referencedComponents: references},
        });
        expect(
          rows.find(row => row.source === SOURCE.AutoRouting),
        ).toMatchObject({
          changeId: promoted?.changeId,
          fieldPath: 'type',
          changeStatus: CHANGE_STATUS.Unstaged,
          newValue: {type: USECASE_TYPE.Linked},
        });
        expect(promoted?.changeId).not.toBe(kept?.changeId);
        expect((await repo.findUseCases(FILE_ID, [1000])).items[0].type).toBe(
          USECASE_TYPE.Linked,
        );
        await qr.commitTransaction();
      } finally {
        if (qr.isTransactionActive) await qr.rollbackTransaction();
      }
    });

    it('emits UPDATE delta with new type on UseCase', async () => {
      await seedUseCase(ds, 1000, 1, 'uc-a', USECASE_TYPE.Linked);
      await qr.startTransaction();
      const repo = makeRepo(qr.manager, sessionId);
      const uc = new UseCase({
        systemId: 1000,
        fileSystemId: FILE_ID,
        aliasId: 1,
        alias: 'uc-a',
        type: USECASE_TYPE.Linked,
        subgraphSystemIds: [],
        subgraphPairs: [],
        keyVector: {valueSystemIds: []},
      });
      const result = await repo.changeType(uc.systemId, USECASE_TYPE.Island, {
        source: SOURCE.AutoRouting,
      });
      await qr.commitTransaction();

      const rows: any[] = await ds.query(
        `SELECT change_id, operation, source, new_value FROM edit_actions WHERE session_id = ? AND target_system_id = ? AND target_table = 'UseCase'`,
        [sessionId, 1000],
      );
      expect(rows).toHaveLength(1);
      expect(rows[0].operation).toBe('UPDATE');
      expect(JSON.parse(rows[0].new_value).type).toBe(USECASE_TYPE.Island);
      expect(result).toEqual({systemId: 1000, changeId: rows[0].change_id});
    });
  });

  // ── reverseDirection ─────────────────────────────────────────────────────────

  describe('reverseDirection', () => {
    it('reuses the Keep confirmation while staging manual direction and type corrections', async () => {
      await seedUseCase(ds, 1000, 1, 'kept-island', USECASE_TYPE.Island);
      await linkSg(ds, 1000, SG_ID_1);
      await linkSg(ds, 1000, SG_ID_2);
      await linkPair(ds, 1000, SG_ID_2, SG_ID_1);
      const references = {
        sgSystemIds: [SG_ID_1, SG_ID_2],
        dataLinkSystemIds: [],
        controlLinkSystemIds: [],
      };
      await qr.startTransaction();
      try {
        const repo = makeRepo(qr.manager, sessionId);
        const kept = await repo.applyStructuralChange(
          1000,
          {},
          {source: SOURCE.Manual},
          references,
        );
        await expect(
          repo.reverseSgPairDirection(1000, SG_ID_2, SG_ID_1, {
            source: SOURCE.Manual,
          }),
        ).resolves.toEqual(kept);
        await expect(
          repo.changeType(1000, USECASE_TYPE.Linked, {
            source: SOURCE.Manual,
          }),
        ).resolves.toEqual(kept);
        const rootRows = await qr.manager.getRepository(EditActionSchema).find({
          where: {sessionId, targetTable: ENTITY_NAMES.UseCase},
        });
        expect(rootRows).toEqual([
          expect.objectContaining({
            changeId: kept?.changeId,
            source: SOURCE.Manual,
            changeStatus: CHANGE_STATUS.Staged,
            newValue: {
              referencedComponents: references,
              type: USECASE_TYPE.Linked,
            },
          }),
        ]);
        const current = await repo.findUseCases(FILE_ID, [1000]);
        expect(current.items[0].subgraphPairs).toEqual([
          {sourceSubgraphSystemId: SG_ID_1, destSubgraphSystemId: SG_ID_2},
        ]);
        await qr.commitTransaction();
      } finally {
        if (qr.isTransactionActive) await qr.rollbackTransaction();
      }
    });

    it('emits UPDATE on UseCaseSubgraphPair with reversed source/dest', async () => {
      await seedUseCase(ds, 1000, 1, 'uc-a', USECASE_TYPE.Island);
      await linkSg(ds, 1000, SG_ID_1);
      await linkSg(ds, 1000, SG_ID_2);
      const pairSystemId = await linkPair(ds, 1000, SG_ID_1, SG_ID_2);
      await qr.startTransaction();
      const repo = makeRepo(qr.manager, sessionId);
      const uc = new UseCase({
        systemId: 1000,
        fileSystemId: FILE_ID,
        aliasId: 1,
        alias: 'uc-a',
        type: USECASE_TYPE.Island,
        subgraphSystemIds: [SG_ID_1, SG_ID_2],
        subgraphPairs: [
          {sourceSubgraphSystemId: SG_ID_1, destSubgraphSystemId: SG_ID_2},
        ],
        keyVector: {valueSystemIds: []},
      });
      const result = await repo.reverseSgPairDirection(
        uc.systemId,
        SG_ID_1,
        SG_ID_2,
        {
          source: SOURCE.AutoRouting,
        },
      );
      await qr.commitTransaction();

      const rows: any[] = await ds.query(
        `SELECT target_system_id, operation, field_path, new_value FROM edit_actions WHERE session_id = ? AND aggregate_id = ? AND target_table = 'UseCaseSubgraphPair'`,
        [sessionId, 1000],
      );
      expect(rows).toHaveLength(1);
      expect(rows[0].target_system_id).toBe(pairSystemId);
      expect(rows[0].operation).toBe('UPDATE');
      expect(rows[0].field_path).toBe('direction');
      const nv = JSON.parse(rows[0].new_value);
      expect(nv.sourceSubgraphSystemId).toBe(SG_ID_2);
      expect(nv.destSubgraphSystemId).toBe(SG_ID_1);

      const rootRows: any[] = await ds.query(
        `SELECT change_id, new_value FROM edit_actions WHERE session_id = ? AND aggregate_id = ? AND target_table = 'UseCase'`,
        [sessionId, 1000],
      );
      expect(rootRows).toEqual([expect.objectContaining({new_value: '{}'})]);
      expect(result).toEqual({systemId: 1000, changeId: rootRows[0].change_id});

      const {
        items: [overlaid],
      } = await repo.findUseCases(FILE_ID, [1000]);
      expect(overlaid.subgraphPairs).toEqual([
        {sourceSubgraphSystemId: SG_ID_2, destSubgraphSystemId: SG_ID_1},
      ]);
    });

    it('returns null without a root marker when the reversal is deferred', async () => {
      await seedUseCase(ds, 1000, 1, 'uc-a', USECASE_TYPE.Island);
      await linkPair(ds, 1000, SG_ID_1, SG_ID_2);
      await qr.startTransaction();

      const result = await makeRepo(
        qr.manager,
        sessionId,
      ).reverseSgPairDirection(1000, SG_ID_1, SG_ID_2, {
        cache: true,
        source: SOURCE.AutoRouting,
      });
      await qr.commitTransaction();

      expect(result).toBeNull();
      const rows: any[] = await ds.query(
        `SELECT change_id FROM edit_actions WHERE session_id = ? AND aggregate_id = ?`,
        [sessionId, 1000],
      );
      expect(rows).toEqual([]);
    });
  });

  // ── applyStructuralChange ────────────────────────────────────────────────────

  describe('applyStructuralChange', () => {
    it.each(['commit', 'discard'] as const)(
      'SELECT_CANDIDATE replaces topology and preserves owner metadata through %s',
      async completion => {
        await seedUseCase(ds, 1000, 1, 'selected-owner', USECASE_TYPE.Island);
        await seedUseCase(ds, 1100, 2, 'other-owner', USECASE_TYPE.Linked);
        for (const ucId of [1000, 1100]) {
          await linkSg(ds, ucId, SG_ID_1);
          await linkSg(ds, ucId, SG_ID_2);
          await linkPair(ds, ucId, SG_ID_1, SG_ID_2);
        }
        await seedSubgraph(ds, 600);
        await seedSubgraph(ds, 601);
        await getTestRepository(KeyDefinitionSchema).save({
          systemId: 700,
          fileSystemId: FILE_ID,
          naturalId: 700,
          name: 'replacement-key',
        });
        await getTestRepository(ValueDefinitionSchema).save({
          systemId: 701,
          keySystemId: 700,
          naturalId: 701,
          name: 'replacement-value',
        });
        await ds.manager.getRepository(ENTITY_NAMES.UsecaseGkvValues).insert({
          systemId: nextRelationshipId++,
          usecaseSystemId: 1000,
          valueDefSystemId: 701,
        });
        await ds.manager
          .getRepository(ENTITY_NAMES.UseCaseCategory)
          .insert({systemId: 800, name: 'voice'});
        await ds.manager
          .getRepository(ENTITY_NAMES.UseCaseCategoryJoin)
          .insert({
            systemId: 801,
            useCaseSystemId: 1000,
            categorySystemId: 800,
          });
        const before = await makeRepo(ds.manager, sessionId).findUseCases(
          FILE_ID,
          [1000, 1100],
        );
        const owner = before.items.find(uc => uc.systemId === 1000);
        if (!owner) throw new Error('Missing seeded owner');
        expect(owner.categories).toEqual(['voice']);
        const gkvBefore = await ds.manager
          .getRepository(ENTITY_NAMES.UsecaseGkvValues)
          .find({where: {usecaseSystemId: 1000}});
        const categoryBefore = await ds.manager
          .getRepository(ENTITY_NAMES.UseCaseCategoryJoin)
          .find({where: {useCaseSystemId: 1000}});
        const candidate: AutoUsecaseCandidate = {
          kind: USECASE_CANDIDATE_KIND.Auto,
          path: {
            subgraphSystemIds: [600, 601],
            termination: 'NATURAL_LEAF',
            ecBoundaryLinkId: null,
          },
          sgkvAssignment: new Map([
            [600, {keyValues: [{keyDefSystemId: 700, valueDefSystemId: 701}]}],
            [601, {keyValues: []}],
          ]),
          gkv: [{keyDefSystemId: 700, valueDefSystemId: 701}],
          controlLinkPairs: [],
        };
        const group = new SameGkvCollisionService().createGroup({
          gkvValueSystemIds: [701],
          candidates: [candidate],
          existingUsecase: owner,
          manualOverrides: [],
        });
        const alternative = group.alternatives.find(
          item => item.kind === 'NEW',
        );
        if (!alternative) throw new Error('Missing selected alternative');
        const selection = {
          selectedUsecaseSystemIds: [1000],
          activeSubgraphs: [],
        };
        const links = [
          {
            systemId: 900,
            sourceSubgraphSystemId: SG_ID_1,
            destSubgraphSystemId: SG_ID_2,
            linkType: 'NORMAL',
          },
          {
            systemId: 901,
            sourceSubgraphSystemId: 600,
            destSubgraphSystemId: 601,
            linkType: 'NORMAL',
          },
        ];
        const snapshot = {
          subgraphs: [SG_ID_1, SG_ID_2, 600, 601].map(systemId => ({
            subgraph: {systemId, sgkvs: []},
            requestedSgkvs: [],
          })),
          mdf: {effective: new Set(), deleted: new Set()},
          routableDataLinks: links,
          overlayDataLinks: links,
          committedDataLinks: links,
          routableControlLinks: [],
          overlayControlLinks: [],
          committedUsecases: before.items,
          sessionEdits: {
            addedSgs: [],
            deletedSgs: [],
            addedDataLinks: [],
            deletedDataLinks: [],
            addedControlLinks: [],
            deletedControlLinks: [],
          },
        };
        await qr.startTransaction();
        let changes;
        try {
          changes = await new SameGkvCollisionResolutionStager().stage(
            group,
            {
              mode: 'SELECT_CANDIDATE',
              collisionId: group.collisionId,
              alternativeId: alternative.alternativeId,
            },
            createAutoRoutingInput({
              fileSystemId: FILE_ID,
              selection,
              selectedUsecases: [owner],
              graphSnapshot: snapshot,
              activeManualUsecaseEdits: [],
            } as never),
            {
              getUsecaseRepository: () => makeRepo(qr.manager, sessionId),
            } as never,
            {
              getNextId: async () => {
                throw new Error('Replacement must not allocate a root ID');
              },
            } as never,
          );
          await qr.commitTransaction();
        } finally {
          if (qr.isTransactionActive) await qr.rollbackTransaction();
        }
        const rows = await ds.manager.getRepository(EditActionSchema).find();
        const roots = rows.filter(
          row => row.targetTable === ENTITY_NAMES.UseCase,
        );
        expect(roots).toEqual([
          expect.objectContaining({
            targetSystemId: 1000,
            operation: CHANGE_OPERATION.Update,
            source: SOURCE.Manual,
            changeStatus: CHANGE_STATUS.Staged,
          }),
        ]);
        expect(changes).toEqual([
          {
            systemId: 1000,
            changeId: roots[0].changeId,
            operation: CHANGE_OPERATION.Update,
            source: SOURCE.Manual,
          },
        ]);
        expect(roots[0].newValue).toEqual({
          type: USECASE_TYPE.Linked,
          referencedComponents: {
            sgSystemIds: [600, 601],
            dataLinkSystemIds: [901],
            controlLinkSystemIds: [],
          },
          sgkvAssignments: [
            {subgraphSystemId: 600, valueDefinitionSystemIds: [701]},
            {subgraphSystemId: 601, valueDefinitionSystemIds: []},
          ],
        });
        const fresh = makeRepo(ds.manager, sessionId);
        const updated = await fresh.findUseCases(FILE_ID, [1000]);
        expect(updated.failed).toEqual([]);
        expect(updated.items[0]).toMatchObject({
          systemId: 1000,
          alias: owner.alias,
          aliasId: owner.aliasId,
          categories: owner.categories,
          keyVector: owner.keyVector,
          type: USECASE_TYPE.Linked,
          subgraphSystemIds: [600, 601],
          subgraphPairs: [
            {sourceSubgraphSystemId: 600, destSubgraphSystemId: 601},
          ],
        });
        const details = await fresh.findUseCaseChangeDetails(FILE_ID, changes);
        expect(details).toEqual([
          expect.objectContaining({
            systemId: 1000,
            operation: CHANGE_OPERATION.Update,
            before: expect.any(Object),
            after: expect.any(Object),
          }),
        ]);
        const context = makeUow(sessionId).getWriteContext();
        const projection = await new TypeOrmCommitProjectionQuery(
          ds.manager,
          context,
        ).load();
        expect(projection.stagedUsecaseSystemIds).toEqual({
          created: [],
          updated: [1000],
          deleted: [],
        });
        expect(projection.stagedSgkvAssignments).toEqual(
          roots[0].newValue.sgkvAssignments,
        );
        const sessions = new TypeOrmSessionRepository(
          ds.manager,
          makeWriter(ds.manager),
        );
        for (let rerun = 0; rerun < 2; rerun++) {
          await sessions.deleteEditActionsBySource(
            sessionId,
            SOURCE.AutoRouting,
          );
          const activeManualUsecaseEdits =
            await fresh.findActiveManualUseCaseEdits(FILE_ID);
          expect(activeManualUsecaseEdits).toHaveLength(1);
          const routing = new RoutingContext(
            createAutoRoutingInput({
              fileSystemId: FILE_ID,
              selection,
              selectedUsecases: updated.items,
              graphSnapshot: snapshot,
              activeManualUsecaseEdits,
            } as never),
          );
          routing.kvResolutions = {
            perSg: new Map(),
            ucFilteredBaseline: new Map(),
          };
          expect(
            (await new TopologyChangeAnalysisPhase().run(routing, {} as never))
              .kind,
          ).toBe('OK');
          routing.usecaseCandidates.automaticCandidates.push(candidate);
          expect((await new ClassificationPhase().run(routing)).kind).toBe(
            'OK',
          );
          expect(routing.sameGkvCollisionGroups).toEqual([]);
          expect(new IslandTransitionPhase().run(routing).kind).toBe('OK');
          expect(routing.islandTransitions).toEqual([]);
          await new RoutingChangeStagingPhase().run(
            routing,
            {getUsecaseRepository: () => fresh} as never,
            {} as never,
          );
          expect(routing.emittedUcChanges).toEqual([]);
          await new OrphanValidationPhase().run(routing, {
            findOrphanSubsystemSystemIds: async () => [],
          } as never);
          expect(routing.orphanCandidates).toEqual([]);
        }
        await qr.startTransaction();
        try {
          const sessionRepository = new TypeOrmSessionRepository(
            qr.manager,
            makeWriter(qr.manager),
          );
          if (completion === 'commit')
            await new TypeOrmApplyChangesService(
              context,
              qr.manager,
              new EditActionsQueryService(qr.manager),
              new ApplyEditActionReducer(qr.manager),
              sessionRepository,
            ).apply();
          else
            await new TypeOrmDiscardChangesService(
              context,
              sessionRepository,
            ).discard();
          await qr.commitTransaction();
        } finally {
          if (qr.isTransactionActive) await qr.rollbackTransaction();
        }
        const completed = await makeRepo(ds.manager, sessionId).findUseCases(
          FILE_ID,
          [1000],
        );
        expect(completed.failed).toEqual([]);
        expect(completed.items[0]).toMatchObject({
          systemId: 1000,
          alias: owner.alias,
          aliasId: owner.aliasId,
          categories: owner.categories,
          keyVector: owner.keyVector,
          subgraphSystemIds:
            completion === 'commit' ? [600, 601] : owner.subgraphSystemIds,
        });
        expect(await ds.manager.getRepository(EditActionSchema).count()).toBe(
          0,
        );
        expect(
          await ds.manager
            .getRepository(ENTITY_NAMES.UsecaseGkvValues)
            .find({where: {usecaseSystemId: 1000}}),
        ).toEqual(gkvBefore);
        expect(
          await ds.manager
            .getRepository(ENTITY_NAMES.UseCaseCategoryJoin)
            .find({where: {useCaseSystemId: 1000}}),
        ).toEqual(categoryBefore);
        expect(
          await ds.manager.getRepository(ENTITY_NAMES.Subgraph).count(),
        ).toBe(4);
      },
    );

    it.each([
      [false, USECASE_TYPE.Linked],
      [true, USECASE_TYPE.Linked],
      [false, USECASE_TYPE.Island],
      [true, USECASE_TYPE.Island],
    ] as const)(
      'KEEP_EXISTING survives cleanup and repeated routing (other coverage: %s; retained type: %s)',
      async (coveredByAnotherUsecase, retainedType) => {
        await seedUseCase(ds, 1000, 1, 'retained', retainedType);
        await linkSg(ds, 1000, SG_ID_1);
        await linkSg(ds, 1000, SG_ID_2);
        await linkPair(ds, 1000, SG_ID_1, SG_ID_2);
        await seedSubgraph(ds, 600);
        await seedSubgraph(ds, 601);
        await getTestRepository(KeyDefinitionSchema).save({
          systemId: 700,
          fileSystemId: FILE_ID,
          naturalId: 700,
          name: 'keep-key',
        });
        await getTestRepository(ValueDefinitionSchema).save({
          systemId: 701,
          keySystemId: 700,
          naturalId: 701,
          name: 'keep-value',
        });
        await ds.manager.getRepository(ENTITY_NAMES.UsecaseGkvValues).insert({
          systemId: nextRelationshipId++,
          usecaseSystemId: 1000,
          valueDefSystemId: 701,
        });
        if (coveredByAnotherUsecase) {
          await seedUseCase(ds, 1100, 2, 'other', USECASE_TYPE.Linked);
          await linkSg(ds, 1100, 600);
          await linkSg(ds, 1100, 601);
          await linkPair(ds, 1100, 600, 601);
        }
        const before = await makeRepo(ds.manager, sessionId).findUseCases(
          FILE_ID,
          [1000],
        );
        const rejected: AutoUsecaseCandidate = {
          kind: USECASE_CANDIDATE_KIND.Auto,
          path: {
            subgraphSystemIds: [600, 601],
            termination: 'NATURAL_LEAF',
            ecBoundaryLinkId: null,
          },
          sgkvAssignment: new Map(),
          gkv: [{keyDefSystemId: 700, valueDefSystemId: 701}],
          controlLinkPairs: [],
        };
        const group = new SameGkvCollisionService().createGroup({
          gkvValueSystemIds: [701],
          candidates: [rejected],
          existingUsecase: before.items[0],
          manualOverrides: [],
        });
        const selection = {
          selectedUsecaseSystemIds: [1000],
          activeSubgraphs: [],
        };
        const graphSnapshot = {
          subgraphs: [SG_ID_1, SG_ID_2, 600, 601].map(systemId => ({
            subgraph: {systemId, sgkvs: []},
            requestedSgkvs: [],
          })),
          mdf: {effective: new Set<number>(), deleted: new Set<number>()},
          routableDataLinks: [
            {
              systemId: 801,
              sourceSubgraphSystemId: SG_ID_1,
              destSubgraphSystemId: SG_ID_2,
            } as never,
          ],
          routableControlLinks: [],
          overlayDataLinks: [
            {
              systemId: 801,
              sourceSubgraphSystemId: SG_ID_1,
              destSubgraphSystemId: SG_ID_2,
            },
            {
              systemId: 802,
              sourceSubgraphSystemId: 600,
              destSubgraphSystemId: 601,
            },
            {
              systemId: 803,
              sourceSubgraphSystemId: 601,
              destSubgraphSystemId: 600,
            },
          ],
          overlayControlLinks: [
            {
              systemId: 804,
              peerNodeASystemId: 900,
              peerNodeBSystemId: 901,
              sourceSubgraphSystemId: SG_ID_2,
              destSubgraphSystemId: SG_ID_1,
            },
            {
              systemId: 805,
              peerNodeASystemId: 902,
              peerNodeBSystemId: 903,
              sourceSubgraphSystemId: 600,
              destSubgraphSystemId: 601,
            },
          ],
          committedUsecases: before.items,
          sessionEdits: {
            addedSgs: [],
            deletedSgs: [],
            addedDataLinks: [],
            deletedDataLinks: [],
            addedControlLinks: [],
            deletedControlLinks: [],
          },
        };
        await qr.startTransaction();
        const changes = await new SameGkvCollisionResolutionStager().stage(
          group,
          {mode: 'KEEP_EXISTING', collisionId: group.collisionId},
          createAutoRoutingInput({
            fileSystemId: FILE_ID,
            selection,
            selectedUsecases: before.items,
            graphSnapshot,
            activeManualUsecaseEdits: [],
          } as never),
          {
            getUsecaseRepository: () => makeRepo(qr.manager, sessionId),
          } as never,
          {
            getNextId: async () => {
              throw new Error('Keep must not allocate an ID');
            },
          } as never,
        );
        await qr.commitTransaction();
        const rows = await ds.manager.getRepository(EditActionSchema).find();
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({
          targetTable: ENTITY_NAMES.UseCase,
          targetSystemId: 1000,
          operation: CHANGE_OPERATION.Update,
          source: SOURCE.Manual,
          changeStatus: CHANGE_STATUS.Staged,
          newValue: {
            referencedComponents: {
              sgSystemIds: [SG_ID_1, SG_ID_2],
              dataLinkSystemIds: [801],
              controlLinkSystemIds: [804],
            },
          },
        });
        expect(Object.keys(rows[0].newValue as object)).toEqual([
          'referencedComponents',
        ]);
        expect(changes).toEqual([
          {
            systemId: 1000,
            changeId: rows[0].changeId,
            operation: CHANGE_OPERATION.Update,
            source: SOURCE.Manual,
          },
        ]);

        const sessionRepository = new TypeOrmSessionRepository(
          ds.manager,
          makeWriter(ds.manager),
        );
        for (const unstaged of [false, false, true]) {
          if (unstaged)
            await sessionRepository.updateChangeStatusByAggregateIds(
              sessionId,
              [1000],
              CHANGE_STATUS.Unstaged,
            );
          await sessionRepository.deleteEditActionsBySource(
            sessionId,
            SOURCE.AutoRouting,
          );
          const fresh = makeRepo(ds.manager, sessionId);
          const activeManualUsecaseEdits =
            await fresh.findActiveManualUseCaseEdits(FILE_ID);
          expect(activeManualUsecaseEdits).toHaveLength(1);
          expect(activeManualUsecaseEdits[0].changeId).toBe(rows[0].changeId);
          expect(await fresh.findUseCases(FILE_ID, [1000])).toEqual(before);
          const effective = await fresh.findUseCases(
            FILE_ID,
            coveredByAnotherUsecase ? [1000, 1100] : [1000],
          );
          const routingContext = new RoutingContext(
            createAutoRoutingInput({
              fileSystemId: FILE_ID,
              selection,
              selectedUsecases: before.items,
              graphSnapshot: {
                ...graphSnapshot,
                committedUsecases: effective.items,
              },
              activeManualUsecaseEdits,
            } as never),
          );
          routingContext.topologyChangeAnalysis = {
            affectedUsecaseSystemIds: new Set(),
            decisions: [],
          };
          routingContext.kvResolutions = {
            perSg: new Map(),
            ucFilteredBaseline: new Map(),
          };
          routingContext.usecaseCandidates.automaticCandidates.push(rejected);
          expect(
            (await new ClassificationPhase().run(routingContext)).kind,
          ).toBe('OK');
          expect(routingContext.sameGkvCollisionGroups).toEqual([]);
          expect(new IslandTransitionPhase().run(routingContext).kind).toBe(
            'OK',
          );
          expect(
            routingContext.islandTransitions.map(
              transition => transition.usecase.systemId,
            ),
          ).toEqual(retainedType === USECASE_TYPE.Island ? [1000] : []);
          const staged = await new RoutingChangeStagingPhase().run(
            routingContext,
            {getUsecaseRepository: () => fresh} as never,
            {} as never,
          );
          expect(staged.kind).toBe('OK');
          expect(routingContext.emittedUcChanges).toEqual(
            retainedType === USECASE_TYPE.Island
              ? [
                  {
                    systemId: 1000,
                    changeId: expect.any(Number),
                    operation: CHANGE_OPERATION.Update,
                    source: SOURCE.AutoRouting,
                  },
                ]
              : [],
          );
          const retainedRows = await ds.manager
            .getRepository(EditActionSchema)
            .find();
          expect(retainedRows).toHaveLength(
            retainedType === USECASE_TYPE.Island ? 2 : 1,
          );
          const confirmation = retainedRows.find(
            row => row.source === SOURCE.Manual,
          );
          expect(confirmation?.changeId).toBe(rows[0].changeId);
          expect(confirmation?.newValue).toEqual(rows[0].newValue);
          if (retainedType === USECASE_TYPE.Island) {
            const promotion = retainedRows.find(
              row => row.source === SOURCE.AutoRouting,
            );
            expect(promotion).toMatchObject({
              fieldPath: 'type',
              changeStatus: CHANGE_STATUS.Unstaged,
              newValue: {type: USECASE_TYPE.Linked},
            });
            expect(promotion?.changeId).not.toBe(rows[0].changeId);
          }
          await new OrphanValidationPhase().run(routingContext, {
            findOrphanSubsystemSystemIds: async () => [],
          } as never);
          expect(routingContext.orphanCandidates).toEqual(
            coveredByAnotherUsecase
              ? [{kind: 'DATA_LINK', systemId: 803}]
              : [
                  {kind: 'SUBGRAPH', systemId: 600},
                  {kind: 'SUBGRAPH', systemId: 601},
                  {kind: 'DATA_LINK', systemId: 802},
                  {kind: 'DATA_LINK', systemId: 803},
                  {kind: 'CONTROL_LINK', systemId: 805},
                ],
          );
          expect(
            new ManualUsecaseDependencyValidator().run(
              activeManualUsecaseEdits,
              routingContext.input.graphSnapshot,
            ),
          ).toEqual([]);
          const missing = new ManualUsecaseDependencyValidator().run(
            activeManualUsecaseEdits,
            {...routingContext.input.graphSnapshot, overlayDataLinks: []},
          );
          expect(missing).toHaveLength(1);
          expect(
            new ManualUsecaseDependencyValidator().run(
              activeManualUsecaseEdits,
              {...routingContext.input.graphSnapshot, overlayControlLinks: []},
            ),
          ).toHaveLength(1);
        }
        await sessionRepository.deleteEditActionsBySource(
          sessionId,
          SOURCE.AutoRouting,
        );
        expect(await ds.manager.getRepository(EditActionSchema).count()).toBe(
          1,
        );
      },
    );

    it('emits a root marker for structural-only changes', async () => {
      await seedUseCase(ds, 1000, 1, 'uc-a', USECASE_TYPE.Linked);
      await linkSg(ds, 1000, SG_ID_1);
      await linkPair(ds, 1000, SG_ID_1, SG_ID_2);
      await qr.startTransaction();
      const repo = makeRepo(qr.manager, sessionId);
      const uc = new UseCase({
        systemId: 1000,
        fileSystemId: FILE_ID,
        aliasId: 1,
        alias: 'uc-a',
        type: USECASE_TYPE.Linked,
        subgraphSystemIds: [],
        subgraphPairs: [],
        keyVector: {valueSystemIds: []},
      });
      const result = await repo.applyStructuralChange(
        uc.systemId,
        {
          removedPairs: [
            {sourceSubgraphSystemId: SG_ID_1, destSubgraphSystemId: SG_ID_2},
          ],
          removedSgSystemIds: [SG_ID_1],
          addedSgSystemIds: [SG_ID_2],
          addedPairs: [
            {sourceSubgraphSystemId: SG_ID_2, destSubgraphSystemId: SG_ID_1},
          ],
        },
        {source: SOURCE.AutoRouting},
      );
      await qr.commitTransaction();

      const rows: any[] = await ds.query(
        `SELECT change_id, target_table, operation, new_value FROM edit_actions WHERE session_id = ? AND aggregate_id = ? ORDER BY change_id`,
        [sessionId, 1000],
      );
      expect(rows.map((r: any) => `${r.target_table}:${r.operation}`)).toEqual([
        'UseCaseSubgraphPair:DELETE',
        'UseCaseSubgraph:DELETE',
        'UseCaseSubgraph:CREATE',
        'UseCaseSubgraphPair:CREATE',
        'UseCase:UPDATE',
      ]);
      const rootRow = rows.find((row: any) => row.target_table === 'UseCase');
      expect(rootRow.new_value).toBe('{}');
      expect(result).toEqual({systemId: 1000, changeId: rootRow.change_id});
    });

    it('returns null without emitting a marker for a structural no-op', async () => {
      await seedUseCase(ds, 1000, 1, 'uc-a', USECASE_TYPE.Linked);
      await qr.startTransaction();
      const result = await makeRepo(
        qr.manager,
        sessionId,
      ).applyStructuralChange(1000, {}, {source: SOURCE.AutoRouting});
      await qr.commitTransaction();

      expect(result).toBeNull();
      const rows: any[] = await ds.query(
        `SELECT change_id FROM edit_actions WHERE session_id = ? AND aggregate_id = ?`,
        [sessionId, 1000],
      );
      expect(rows).toEqual([]);
    });

    it('returns null without a root marker when a structural change is deferred', async () => {
      await seedUseCase(ds, 1000, 1, 'uc-a', USECASE_TYPE.Linked);
      await qr.startTransaction();

      const result = await makeRepo(
        qr.manager,
        sessionId,
      ).applyStructuralChange(
        1000,
        {addedSgSystemIds: [SG_ID_1]},
        {cache: true, source: SOURCE.AutoRouting},
      );
      await qr.commitTransaction();

      expect(result).toBeNull();
      const rows: any[] = await ds.query(
        `SELECT change_id FROM edit_actions WHERE session_id = ? AND aggregate_id = ?`,
        [sessionId, 1000],
      );
      expect(rows).toEqual([]);
    });

    it('emits a UseCase UPDATE when newType is provided', async () => {
      await seedUseCase(ds, 1000, 1, 'uc-a', USECASE_TYPE.Linked);
      await qr.startTransaction();
      const repo = makeRepo(qr.manager, sessionId);

      await repo.applyStructuralChange(
        1000,
        {newType: USECASE_TYPE.Island},
        {source: SOURCE.AutoRouting},
      );
      await qr.commitTransaction();

      const rows: any[] = await ds.query(
        `SELECT target_table, operation, new_value FROM edit_actions WHERE session_id = ? AND aggregate_id = ? ORDER BY change_id`,
        [sessionId, 1000],
      );
      expect(rows).toHaveLength(1);
      expect(rows[0].target_table).toBe('UseCase');
      expect(rows[0].operation).toBe('UPDATE');
      expect(JSON.parse(rows[0].new_value)).toEqual({
        type: USECASE_TYPE.Island,
      });

      const {
        items: [overlaid],
      } = await repo.findUseCases(FILE_ID, [1000]);
      expect(overlaid.type).toBe(USECASE_TYPE.Island);
    });

    it('merges newType and referencedComponents into one UseCase UPDATE', async () => {
      await seedUseCase(ds, 1000, 1, 'uc-a', USECASE_TYPE.Linked);
      await qr.startTransaction();
      const repo = makeRepo(qr.manager, sessionId);
      const uc = new UseCase({
        systemId: 1000,
        fileSystemId: FILE_ID,
        aliasId: 1,
        alias: 'uc-a',
        type: USECASE_TYPE.Linked,
        subgraphSystemIds: [],
        subgraphPairs: [],
        keyVector: {valueSystemIds: []},
      });
      await repo.applyStructuralChange(
        uc.systemId,
        {
          addedSgSystemIds: [SG_ID_1],
          newType: USECASE_TYPE.Island,
        },
        {source: SOURCE.AutoRouting},
        {
          sgSystemIds: [SG_ID_1],
          dataLinkSystemIds: [],
          controlLinkSystemIds: [],
        },
      );
      await qr.commitTransaction();

      const rows: any[] = await ds.query(
        `SELECT target_table, operation, new_value FROM edit_actions WHERE session_id = ? AND aggregate_id = ? ORDER BY change_id`,
        [sessionId, 1000],
      );
      expect(rows.map((r: any) => `${r.target_table}:${r.operation}`)).toEqual([
        'UseCaseSubgraph:CREATE',
        'UseCase:UPDATE',
      ]);
      const ucRow = rows.find((r: any) => r.target_table === 'UseCase');
      expect(JSON.parse(ucRow.new_value)).toEqual({
        type: USECASE_TYPE.Island,
        referencedComponents: {
          sgSystemIds: [SG_ID_1],
          dataLinkSystemIds: [],
          controlLinkSystemIds: [],
        },
      });
    });

    it('stores content-only SGKV assignments on the root UseCase action', async () => {
      await seedUseCase(ds, 1000, 1, 'uc-a', USECASE_TYPE.Linked);
      await qr.startTransaction();
      await makeRepo(qr.manager, sessionId).applyStructuralChange(
        1000,
        {newType: USECASE_TYPE.Linked},
        {source: SOURCE.AutoRouting},
        undefined,
        [
          {subgraphSystemId: SG_ID_1, valueDefinitionSystemIds: [101, 102]},
          {subgraphSystemId: SG_ID_2, valueDefinitionSystemIds: []},
        ],
      );
      await qr.commitTransaction();

      const [rootRow] = await ds.query(
        `SELECT new_value FROM edit_actions WHERE session_id = ? AND aggregate_id = ? AND target_table = 'UseCase'`,
        [sessionId, 1000],
      );
      expect(JSON.parse(rootRow.new_value)).toEqual({
        type: USECASE_TYPE.Linked,
        sgkvAssignments: [
          {subgraphSystemId: SG_ID_1, valueDefinitionSystemIds: [101, 102]},
          {subgraphSystemId: SG_ID_2, valueDefinitionSystemIds: []},
        ],
      });
    });

    it('stages an identity-preserving MDF substitution as one structural update', async () => {
      const mdfSubgraphId = 502;
      await seedSubgraph(ds, mdfSubgraphId);
      await seedUseCase(ds, 1000, 1, 'uc-a', USECASE_TYPE.Linked);
      await linkSg(ds, 1000, SG_ID_1);
      await linkSg(ds, 1000, SG_ID_2);
      await linkPair(ds, 1000, SG_ID_1, SG_ID_2);
      await qr.startTransaction();

      const repo = makeRepo(qr.manager, sessionId);
      const result = await repo.applyStructuralChange(
        1000,
        {
          removedPairs: [
            {sourceSubgraphSystemId: SG_ID_1, destSubgraphSystemId: SG_ID_2},
          ],
          addedSgSystemIds: [mdfSubgraphId],
          addedPairs: [
            {
              sourceSubgraphSystemId: SG_ID_1,
              destSubgraphSystemId: mdfSubgraphId,
            },
            {
              sourceSubgraphSystemId: mdfSubgraphId,
              destSubgraphSystemId: SG_ID_2,
            },
          ],
        },
        {source: SOURCE.AutoRouting},
        undefined,
        [{subgraphSystemId: mdfSubgraphId, valueDefinitionSystemIds: []}],
      );
      await qr.commitTransaction();

      const rows: any[] = await ds.query(
        `SELECT change_id, target_table, operation, new_value FROM edit_actions WHERE session_id = ? AND aggregate_id = ? ORDER BY change_id`,
        [sessionId, 1000],
      );
      expect(
        rows.map((row: any) => `${row.target_table}:${row.operation}`),
      ).toEqual([
        'UseCaseSubgraphPair:DELETE',
        'UseCaseSubgraph:CREATE',
        'UseCaseSubgraphPair:CREATE',
        'UseCaseSubgraphPair:CREATE',
        'UseCase:UPDATE',
      ]);
      const rootRow = rows.find((row: any) => row.target_table === 'UseCase');
      expect(JSON.parse(rootRow.new_value)).toEqual({
        sgkvAssignments: [
          {subgraphSystemId: mdfSubgraphId, valueDefinitionSystemIds: []},
        ],
      });
      expect(result).toEqual({
        systemId: 1000,
        changeId: rootRow.change_id,
      });

      const {
        items: [effective],
      } = await repo.findUseCases(FILE_ID, [1000]);
      expect(effective.systemId).toBe(1000);
      expect(effective.type).toBe(USECASE_TYPE.Linked);
      expect(
        effective.subgraphSystemIds.sort((left, right) => left - right),
      ).toEqual([SG_ID_1, SG_ID_2, mdfSubgraphId]);
      expect(effective.subgraphPairs).toEqual([
        {sourceSubgraphSystemId: SG_ID_1, destSubgraphSystemId: mdfSubgraphId},
        {sourceSubgraphSystemId: mdfSubgraphId, destSubgraphSystemId: SG_ID_2},
      ]);
    });
  });
});

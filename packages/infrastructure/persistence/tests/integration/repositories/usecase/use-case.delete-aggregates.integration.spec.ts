/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {DataSource, QueryRunner} from 'typeorm';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from '@jest/globals';
import {
  CHANGE_OPERATION,
  CHANGE_STATUS,
  SOURCE,
  USECASE_TYPE,
  UseCase,
} from '@arc/core';
import {
  setupIntegrationTest,
  teardownIntegrationTest,
  setupEachTest,
  getTestDataSource,
} from '../../helpers/test-database-setup.js';
import {TypeOrmUsecaseRepository} from '../../../../src/persistence-typeorm-sqllite/repositories/usecase/use-case.repository.js';
import {TypeOrmSessionRepository} from '../../../../src/persistence-typeorm-sqllite/repositories/session/typeorm-session.repository.js';
import {PendingChangeWriter} from '../../../../src/persistence-typeorm-sqllite/services/pending-change-writer.js';
import {PendingChangeCache} from '../../../../src/persistence-typeorm-sqllite/services/pending-change-cache.js';
import {ApplyEditActionReducer} from '../../../../src/persistence-typeorm-sqllite/services/apply-changes/apply-edit-action-reducer.js';
import {TypeOrmApplyChangesService} from '../../../../src/persistence-typeorm-sqllite/services/apply-changes/typeorm-apply-changes.service.js';
import {EditActionsQueryService} from '../../../../src/persistence-typeorm-sqllite/queries/edit-session/edit-actions-query-service.js';
import {ENTITY_NAMES} from '../../../../src/persistence-typeorm-sqllite/entity-schema/entity-table-names.js';
import {ProjectSchema} from '../../../../src/persistence-typeorm-sqllite/entity-schema/project-data/project.schema.js';
import {ArcDbFileSchema} from '../../../../src/persistence-typeorm-sqllite/entity-schema/project-data/arc-db-file.schema.js';
import {
  ProjectSessionSchema,
  SESSION_MODE,
  SESSION_STATUS,
} from '../../../../src/persistence-typeorm-sqllite/entity-schema/edit-session/project-session.schema.js';
import {KeyDefinitionSchema} from '../../../../src/persistence-typeorm-sqllite/entity-schema/definitions/key-value/key-definition.schema.js';
import {ValueDefinitionSchema} from '../../../../src/persistence-typeorm-sqllite/entity-schema/definitions/key-value/value-definition.schema.js';
import {SubgraphSchema} from '../../../../src/persistence-typeorm-sqllite/entity-schema/usecase-data/subgraph/subgraph.schema.js';
import {
  UseCaseCategoryJoinSchema,
  UseCaseCategorySchema,
  UseCaseSchema,
  UsecaseGkvValuesSchema,
} from '../../../../src/persistence-typeorm-sqllite/entity-schema/usecase-data/use-case.js';
import {UseCaseSubgraphSchema} from '../../../../src/persistence-typeorm-sqllite/entity-schema/usecase-data/use-case-subgraph.schema.js';
import {UseCaseSubgraphPairSchema} from '../../../../src/persistence-typeorm-sqllite/entity-schema/usecase-data/use-case-subgraph-pair.schema.js';

const FILE_ID = 100;
const SG_A = 500;
const SG_B = 501;
const SG_C = 502;
const VALUE_ID = 700;
const CATEGORY_ID = 50;
/** The use case each test deletes. */
const DELETED = 1000;
/** A use case that shares DELETED's subgraphs, value and category. */
const KEPT = 1001;

/** The rows one committed use case owns, by table. */
interface OwnedRows {
  readonly keyValue: number;
  readonly categoryJoinRow: number;
  readonly memberships: readonly number[];
  readonly pair: number;
}

/** One pending edit action, reduced to what these tests compare. */
const pendingRow = (
  targetTable: string,
  targetSystemId: number,
  aggregateId: number,
  operation: string = CHANGE_OPERATION.Delete,
) => `${targetTable}:${targetSystemId}:${aggregateId}:${operation}`;

describe('TypeOrmUsecaseRepository.deleteUsecaseAggregates (integration)', () => {
  let ds: DataSource;
  let qr: QueryRunner;
  let sessionId: number;
  let nextId: number;
  let repo: TypeOrmUsecaseRepository;
  let deletedRows: OwnedRows;
  let keptRows: OwnedRows;

  const newId = (): number => nextId++;

  beforeAll(setupIntegrationTest);
  afterAll(teardownIntegrationTest);

  beforeEach(async () => {
    await setupEachTest();
    nextId = 20_000;
    ds = getTestDataSource();
    await seedFile();
    deletedRows = await seedCommittedUsecase(DELETED, 'uc-deleted');
    keptRows = await seedCommittedUsecase(KEPT, 'uc-kept');
    const session = await ds.getRepository(ProjectSessionSchema).save({
      fileSystemId: FILE_ID,
      clientId: 'delete-client',
      userId: null,
      sessionMode: SESSION_MODE.Designer,
      status: SESSION_STATUS.Active,
      endedAt: null,
    });
    sessionId = session.sessionId;
    qr = ds.createQueryRunner();
    await qr.connect();
    repo = new TypeOrmUsecaseRepository(
      new PendingChangeWriter(
        new EditActionsQueryService(qr.manager),
        new PendingChangeCache(),
      ),
      qr.manager,
      {getWriteContext: () => writeContext()} as never,
      {getNextId: () => Promise.resolve(newId())} as never,
    );
  });

  afterEach(async () => {
    if (qr?.isReleased === false) await qr.release();
  });

  function writeContext() {
    return {
      session: {
        sessionId,
        mode: SESSION_MODE.Designer,
        fileSystemId: FILE_ID,
        projectId: '1',
      },
      groupId: 'delete-group',
    };
  }

  async function seedFile(): Promise<void> {
    await ds.getRepository(ProjectSchema).save({
      systemId: 1,
      name: 'delete-project',
      description: '',
      type: 'Offline',
    });
    await ds.getRepository(ArcDbFileSchema).save({
      systemId: FILE_ID,
      projectSystemId: 1,
      fileName: 'delete.acdb',
      description: '',
      metadata: '{}',
      isTarget: true,
      lastReservedId: 0,
    });
    await ds.getRepository(KeyDefinitionSchema).save({
      systemId: 70,
      fileSystemId: FILE_ID,
      naturalId: 7,
      name: 'Device',
    });
    await ds.getRepository(ValueDefinitionSchema).save({
      systemId: VALUE_ID,
      keySystemId: 70,
      naturalId: 70,
      name: 'Speaker',
    });
    await ds.getRepository(SubgraphSchema).save(
      [SG_A, SG_B, SG_C].map(systemId => ({
        systemId,
        naturalId: systemId,
        name: `sg-${systemId}`,
        isImported: false,
        fileSystemId: FILE_ID,
      })),
    );
    await ds
      .getRepository(UseCaseCategorySchema)
      .save({systemId: CATEGORY_ID, name: 'Playback'});
  }

  /** A committed use case over SG_A and SG_B with the pair SG_A → SG_B. */
  async function seedCommittedUsecase(
    systemId: number,
    alias: string,
  ): Promise<OwnedRows> {
    await ds.getRepository(UseCaseSchema).save({
      systemId,
      aliasId: systemId,
      alias,
      type: USECASE_TYPE.Linked,
      fileSystemId: FILE_ID,
    });
    const rows: OwnedRows = {
      keyValue: newId(),
      categoryJoinRow: newId(),
      memberships: [newId(), newId()],
      pair: newId(),
    };
    await ds.getRepository(UsecaseGkvValuesSchema).save({
      systemId: rows.keyValue,
      usecaseSystemId: systemId,
      valueDefSystemId: VALUE_ID,
    });
    await ds.getRepository(UseCaseCategoryJoinSchema).save({
      systemId: rows.categoryJoinRow,
      useCaseSystemId: systemId,
      categorySystemId: CATEGORY_ID,
    });
    await ds.getRepository(UseCaseSubgraphSchema).save(
      [SG_A, SG_B].map((subgraphSystemId, index) => ({
        systemId: rows.memberships[index],
        usecaseSystemId: systemId,
        subgraphSystemId,
      })),
    );
    await ds.getRepository(UseCaseSubgraphPairSchema).save({
      systemId: rows.pair,
      usecaseSystemId: systemId,
      sourceSubgraphSystemId: SG_A,
      destSubgraphSystemId: SG_B,
    });
    return rows;
  }

  /** The DELETE rows that remove a committed use case and everything it owns. */
  function deletesOf(usecaseSystemId: number, rows: OwnedRows): string[] {
    return [
      pendingRow(ENTITY_NAMES.UseCase, usecaseSystemId, usecaseSystemId),
      pendingRow(ENTITY_NAMES.UsecaseGkvValues, rows.keyValue, usecaseSystemId),
      pendingRow(
        ENTITY_NAMES.UseCaseCategoryJoin,
        rows.categoryJoinRow,
        usecaseSystemId,
      ),
      ...rows.memberships.map(membership =>
        pendingRow(ENTITY_NAMES.UseCaseSubgraph, membership, usecaseSystemId),
      ),
      pendingRow(ENTITY_NAMES.UseCaseSubgraphPair, rows.pair, usecaseSystemId),
    ];
  }

  /** Reads through the query runner, so it also sees an open transaction. */
  async function pendingRows(): Promise<string[]> {
    const rows = await new EditActionsQueryService(qr.manager).query({
      sessionId,
    });
    return rows
      .map(row =>
        pendingRow(
          row.targetTable,
          row.targetSystemId,
          row.aggregateId,
          row.operation,
        ),
      )
      .sort();
  }

  async function commit(): Promise<boolean> {
    return new TypeOrmApplyChangesService(
      writeContext(),
      ds.manager,
      new EditActionsQueryService(ds.manager),
      new ApplyEditActionReducer(ds.manager),
      new TypeOrmSessionRepository(ds.manager),
    ).apply();
  }

  async function idsOf(schema: unknown): Promise<number[]> {
    const rows = (await ds.getRepository(schema as never).find()) as {
      systemId: number;
    }[];
    return rows.map(row => row.systemId).sort((left, right) => left - right);
  }

  /** The committed rows these tests check, by table. */
  async function committedState() {
    return {
      usecases: await idsOf(UseCaseSchema),
      keyValues: await idsOf(UsecaseGkvValuesSchema),
      categoryJoinRows: await idsOf(UseCaseCategoryJoinSchema),
      memberships: await idsOf(UseCaseSubgraphSchema),
      pairs: await idsOf(UseCaseSubgraphPairSchema),
      subgraphs: await idsOf(SubgraphSchema),
      categories: await idsOf(UseCaseCategorySchema),
    };
  }

  const sorted = (ids: readonly number[]) =>
    [...ids].sort((left, right) => left - right);

  /** The committed state once only KEPT and its rows remain. */
  const onlyKept = () => ({
    usecases: [KEPT],
    keyValues: [keptRows.keyValue],
    categoryJoinRows: [keptRows.categoryJoinRow],
    memberships: sorted(keptRows.memberships),
    pairs: [keptRows.pair],
    subgraphs: [SG_A, SG_B, SG_C],
    categories: [CATEGORY_ID],
  });

  it('stages a DELETE for a committed use case and each row it owns; commit removes only those rows', async () => {
    await qr.startTransaction();
    await repo.deleteUsecaseAggregates([DELETED], FILE_ID);
    await qr.commitTransaction();

    expect(await pendingRows()).toEqual(deletesOf(DELETED, deletedRows).sort());
    const rows = await new EditActionsQueryService(qr.manager).query({
      sessionId,
    });
    expect(
      rows.every(
        row =>
          row.source === SOURCE.Manual &&
          row.changeStatus === CHANGE_STATUS.Staged,
      ),
    ).toBe(true);

    await expect(commit()).resolves.toBe(true);
    expect(await committedState()).toEqual(onlyKept());
  });

  it('removes every pending row of a session-created use case, staged or unstaged, so commit applies only the rest', async () => {
    const MANUAL_CREATED = 9001;
    const ROUTING_CREATED = 9002;
    await qr.startTransaction();
    await repo.create(
      new UseCase({
        systemId: MANUAL_CREATED,
        fileSystemId: FILE_ID,
        alias: 'manual-created',
        keyVector: {valueSystemIds: [VALUE_ID]},
        subgraphSystemIds: [SG_A, SG_C],
        subgraphPairs: [
          {sourceSubgraphSystemId: SG_A, destSubgraphSystemId: SG_C},
        ],
      }),
    );
    await repo.create(
      new UseCase({
        systemId: ROUTING_CREATED,
        fileSystemId: FILE_ID,
        alias: 'routing-created',
        keyVector: {valueSystemIds: [VALUE_ID]},
        subgraphSystemIds: [SG_C],
        subgraphPairs: [],
      }),
      {source: SOURCE.AutoRouting},
    );

    await repo.deleteUsecaseAggregates(
      [MANUAL_CREATED, ROUTING_CREATED, DELETED],
      FILE_ID,
    );
    await qr.commitTransaction();

    expect(await pendingRows()).toEqual(deletesOf(DELETED, deletedRows).sort());
    await expect(commit()).resolves.toBe(true);
    expect(await committedState()).toEqual(onlyKept());
  });

  it('replaces pending relationship CREATEs and UPDATEs of a committed use case, so commit deletes only committed rows', async () => {
    await qr.startTransaction();
    await repo.applyStructuralChange(DELETED, {
      addedSgSystemIds: [SG_C],
      addedPairs: [{sourceSubgraphSystemId: SG_B, destSubgraphSystemId: SG_C}],
    });
    await repo.reverseSgPairDirection(DELETED, SG_A, SG_B);
    // The scenario: a pending membership and pair CREATE, a pending pair
    // UPDATE, and a pending root UPDATE.
    const before = await pendingRows();
    expect(
      before.filter(row => row.endsWith(`:${CHANGE_OPERATION.Create}`)),
    ).toHaveLength(2);
    expect(before).toEqual(
      expect.arrayContaining([
        pendingRow(
          ENTITY_NAMES.UseCaseSubgraphPair,
          deletedRows.pair,
          DELETED,
          CHANGE_OPERATION.Update,
        ),
        pendingRow(
          ENTITY_NAMES.UseCase,
          DELETED,
          DELETED,
          CHANGE_OPERATION.Update,
        ),
      ]),
    );

    await repo.deleteUsecaseAggregates([DELETED], FILE_ID);
    await qr.commitTransaction();

    expect(await pendingRows()).toEqual(deletesOf(DELETED, deletedRows).sort());
    await expect(commit()).resolves.toBe(true);
    expect(await committedState()).toEqual(onlyKept());
  });

  it('skips rows the session already deleted, and IDs absent from effective state', async () => {
    const UNKNOWN = 4242;
    await qr.startTransaction();
    // Delete Module's subgraph cleanup deletes SG_A's memberships and pairs;
    // routing deletes KEPT's root only.
    await repo.removeSubgraphReferences(SG_A, FILE_ID);
    await repo.delete(KEPT);
    const before = await pendingRows();

    await repo.deleteUsecaseAggregates([DELETED, KEPT, UNKNOWN], FILE_ID);
    await qr.commitTransaction();

    const added = [
      pendingRow(ENTITY_NAMES.UseCase, DELETED, DELETED),
      pendingRow(ENTITY_NAMES.UsecaseGkvValues, deletedRows.keyValue, DELETED),
      pendingRow(
        ENTITY_NAMES.UseCaseCategoryJoin,
        deletedRows.categoryJoinRow,
        DELETED,
      ),
      pendingRow(
        ENTITY_NAMES.UseCaseSubgraph,
        deletedRows.memberships[1],
        DELETED,
      ),
    ];
    expect(await pendingRows()).toEqual([...before, ...added].sort());

    await expect(commit()).resolves.toBe(true);
    expect(await committedState()).toEqual({
      usecases: [],
      keyValues: [],
      categoryJoinRows: [],
      memberships: [],
      pairs: [],
      subgraphs: [SG_A, SG_B, SG_C],
      categories: [CATEGORY_ID],
    });
  });
});

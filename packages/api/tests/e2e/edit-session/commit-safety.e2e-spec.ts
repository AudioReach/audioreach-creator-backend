/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {afterAll, beforeAll, describe, expect, it} from '@jest/globals';
import type {INestApplication} from '@nestjs/common';
import request from 'supertest';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import type {DataSource} from 'typeorm';
import {
  CHANGE_OPERATION,
  CHANGE_STATUS,
  DATA_LINK_TYPE,
  CONTROL_LINK_TYPE,
  SOURCE,
  USECASE_TYPE,
  UseCase,
} from '@arc/core';
import {DataSourceProvider} from '../../../src/infrastructure-wrapper/database/providers/data-source-provider.js';
import {setupE2ETest, teardownE2ETest} from '../helpers/e2e-test-setup.js';
import {SameGkvCollisionResolutionStager} from '../../../../core/src/application/usecase-designer/use-case-creator/resolve-same-gkv-collision/same-gkv-collision-resolution-stager.js';
import {SameGkvCollisionService} from '../../../../core/src/application/usecase-designer/use-case-creator/phases/classification/same-gkv-collision.service.js';
import {
  createAutoRoutingInput,
  emptyGraphEdits,
} from '../../../../core/src/application/usecase-designer/use-case-creator/contracts/routing-input.js';
import {
  USECASE_CANDIDATE_KIND,
  type AutoUsecaseCandidate,
} from '../../../../core/src/application/usecase-designer/use-case-creator/contracts/routing-state.js';
import {TypeOrmUsecaseRepository} from '../../../../infrastructure/persistence/src/persistence-typeorm-sqllite/repositories/usecase/use-case.repository.js';
import {PendingChangeWriter} from '../../../../infrastructure/persistence/src/persistence-typeorm-sqllite/services/pending-change-writer.js';
import {PendingChangeCache} from '../../../../infrastructure/persistence/src/persistence-typeorm-sqllite/services/pending-change-cache.js';
import {EditActionsQueryService} from '../../../../infrastructure/persistence/src/persistence-typeorm-sqllite/queries/edit-session/edit-actions-query-service.js';

const currentDirectory = dirname(fileURLToPath(import.meta.url));

/** Ids for seeded rows, far above the ids the upload reserves. */
let nextSeedId = 9_000_000_000_000;
const seedId = (): number => nextSeedId++;

interface Link {
  systemId: number;
  sourceSubgraphSystemId: number;
  destSubgraphSystemId: number;
}

interface StagedRow {
  aggregateId: number;
  targetSystemId: number;
  targetTable: string;
  operation: string;
  newValue: Record<string, unknown>;
  source?: string;
  changeStatus?: string;
  fieldPath?: string | null;
}

describe('E2E: commit safety checks', () => {
  let app: INestApplication;
  let httpServer: Parameters<typeof request>[0];
  let authToken: string;
  let dataSource: DataSource;

  beforeAll(async () => {
    const setup = await setupE2ETest();
    app = setup.app;
    httpServer = setup.httpServer as Parameters<typeof request>[0];
    authToken = setup.authToken;
    dataSource = await app
      .get<DataSourceProvider>(DataSourceProvider)
      .getDataSource();
  }, 120_000);

  afterAll(async () => teardownE2ETest(app));

  const post = (path: string, body: object = {}) =>
    request(httpServer)
      .post(`/arc-api/v1/projects/${path}`)
      .set('Authorization', `Bearer ${authToken}`)
      .send(body);

  /** Uploads the fixture and opens a DESIGNER session on it. */
  async function openProject() {
    const uploaded = await request(httpServer)
      .post('/arc-api/v1/projects/offline/upload-files')
      .set('Authorization', `Bearer ${authToken}`)
      .attach('acdbFile', join(currentDirectory, '../fixtures/acdb_cal.acdb'))
      .attach(
        'workspaceFile',
        join(currentDirectory, '../fixtures/workspaceFileXml.awsp'),
      )
      .timeout(120_000)
      .expect(201);
    const projectId = String(uploaded.body.data.projectId);
    const file = (await dataSource.getRepository('ArcDbFile').findOneOrFail({
      where: {projectSystemId: Number(projectId), isTarget: true},
    })) as {systemId: number};
    const ctx = {projectId, fileSystemId: file.systemId, sessionId: 0};
    await startSession(ctx);
    return ctx;
  }

  async function startSession(ctx: {
    projectId: string;
    fileSystemId: number;
    sessionId: number;
  }) {
    await post(`${ctx.projectId}/start-session`, {mode: 'DESIGNER'}).expect(
      201,
    );
    const session = (await dataSource
      .getRepository('ProjectSession')
      .findOneOrFail({
        where: {fileSystemId: ctx.fileSystemId, status: 'ACTIVE'},
      })) as {sessionId: number};
    ctx.sessionId = session.sessionId;
  }

  async function stage(sessionId: number, rows: readonly StagedRow[]) {
    await dataSource.getRepository('EditAction').insert(
      rows.map(row => ({
        sessionId,
        fieldPath: '$',
        source: SOURCE.Manual,
        changeStatus: CHANGE_STATUS.Staged,
        linkedEntityGroupId: null,
        ...row,
      })),
    );
  }

  const editActions = (sessionId: number) =>
    dataSource
      .getRepository('EditAction')
      .find({where: {sessionId}, order: {changeId: 'ASC'}});

  const count = (entity: string, where: object = {}) =>
    dataSource.getRepository(entity).count({where});

  /** The routed data links (NORMAL or EC) between two different subgraphs. */
  async function routedLinks(fileSystemId: number): Promise<Link[]> {
    const links = (await dataSource.getRepository('DataLink').find({
      where: [
        {fileSystemId, linkType: DATA_LINK_TYPE.Normal},
        {fileSystemId, linkType: DATA_LINK_TYPE.Ec},
      ],
      order: {systemId: 'ASC'},
    })) as (Link & {linkType: string})[];
    return links.filter(
      link => link.sourceSubgraphSystemId !== link.destSubgraphSystemId,
    );
  }

  const ends = (link: Link) =>
    [link.sourceSubgraphSystemId, link.destSubgraphSystemId]
      .sort((left, right) => left - right)
      .join(':');

  /** A NORMAL link with no link in the reverse direction. */
  async function oneWayLink(fileSystemId: number): Promise<Link> {
    const links = await routedLinks(fileSystemId);
    const link = links.find(
      candidate =>
        (candidate as {linkType?: string}).linkType === DATA_LINK_TYPE.Normal &&
        links.filter(other => ends(other) === ends(candidate)).length === 1,
    );
    if (link === undefined) throw new Error('fixture has no one-way link');
    return link;
  }

  /**
   * Seeds a committed copy of a one-way link in the reverse direction, so its
   * subgraph pair has two links and deleting the copy breaks no use case.
   */
  async function redundantLink(fileSystemId: number): Promise<Link> {
    const original = (await dataSource
      .getRepository('DataLink')
      .findOneByOrFail({
        systemId: (await oneWayLink(fileSystemId)).systemId,
      })) as Link & {
      sourceNodeSystemId: number;
      destinationNodeSystemId: number;
      sourcePortSystemId: number;
      destinationPortSystemId: number;
      linkType: string;
    };
    const copy = {
      systemId: seedId(),
      sourceNodeSystemId: original.destinationNodeSystemId,
      destinationNodeSystemId: original.sourceNodeSystemId,
      sourcePortSystemId: original.destinationPortSystemId,
      destinationPortSystemId: original.sourcePortSystemId,
      linkType: original.linkType,
      sourceSubgraphSystemId: original.destSubgraphSystemId,
      destSubgraphSystemId: original.sourceSubgraphSystemId,
      fileSystemId,
    };
    await dataSource.getRepository('DataLink').insert(copy);
    return copy;
  }

  /** A committed use case with exactly one subgraph, so it has no pairs. */
  async function singleSubgraphUsecase(fileSystemId: number) {
    const usecases = (await dataSource
      .getRepository('UseCase')
      .find({where: {fileSystemId}})) as {systemId: number}[];
    const inFile = new Set(usecases.map(usecase => usecase.systemId));
    const memberships = (await dataSource
      .getRepository('UseCaseSubgraph')
      .find({order: {systemId: 'ASC'}})) as {
      usecaseSystemId: number;
      subgraphSystemId: number;
    }[];
    const perUsecase = new Map<number, number[]>();
    for (const row of memberships.filter(member =>
      inFile.has(member.usecaseSystemId),
    ))
      perUsecase.set(row.usecaseSystemId, [
        ...(perUsecase.get(row.usecaseSystemId) ?? []),
        row.subgraphSystemId,
      ]);
    const [usecaseSystemId, [subgraphSystemId]] = [...perUsecase].find(
      ([, subgraphs]) => subgraphs.length === 1,
    ) as [number, number[]];
    return {usecaseSystemId, subgraphSystemId};
  }

  let nextAliasId = 70_000;

  /** The STAGED rows of a new ISLAND use case over the two ends of `link`. */
  function newIslandUsecase(
    fileSystemId: number,
    link: Link,
    options: {
      reversed?: boolean;
      sgkvAssignments?: object[];
      source?: string;
      changeStatus?: string;
    } = {},
  ): {usecaseSystemId: number; rows: StagedRow[]} {
    const usecaseSystemId = seedId();
    const {source = SOURCE.AutoRouting, changeStatus} = options;
    const row = (targetTable: string, newValue: Record<string, unknown>) => ({
      aggregateId: usecaseSystemId,
      targetSystemId: targetTable === 'UseCase' ? usecaseSystemId : seedId(),
      targetTable,
      operation: CHANGE_OPERATION.Create,
      newValue,
      source,
      ...(changeStatus !== undefined && {changeStatus}),
    });
    const ends = [link.sourceSubgraphSystemId, link.destSubgraphSystemId];
    const [pairSource, pairDest] = options.reversed
      ? [...ends].reverse()
      : ends;
    return {
      usecaseSystemId,
      rows: [
        row('UseCase', {
          aliasId: nextAliasId++,
          alias: `commit-safety-${usecaseSystemId}`,
          type: USECASE_TYPE.Island,
          fileSystemId,
          ...(options.sgkvAssignments && {
            sgkvAssignments: options.sgkvAssignments,
          }),
        }),
        ...ends.map(subgraphSystemId =>
          row('UseCaseSubgraph', {usecaseSystemId, subgraphSystemId}),
        ),
        row('UseCaseSubgraphPair', {
          usecaseSystemId,
          sourceSubgraphSystemId: pairSource,
          destSubgraphSystemId: pairDest,
        }),
      ],
    };
  }

  interface WireIssue {
    code: string;
    message: string;
    relatedEntities?: {subgraphs?: {systemId: string}[]};
    fixOptions?: {commandType: string; commandPayload: object}[];
  }

  it('replaces an existing owner, accepts its original ID on retry, and commits selected SGKVs', async () => {
    const ctx = await openProject();
    const selectedLink = await oneWayLink(ctx.fileSystemId);
    const links = (await dataSource.getRepository('DataLink').find({
      where: {
        fileSystemId: ctx.fileSystemId,
        linkType: DATA_LINK_TYPE.Normal,
      },
    })) as Link[];
    const selectedEnds = new Set([
      selectedLink.sourceSubgraphSystemId,
      selectedLink.destSubgraphSystemId,
    ]);
    const oldLink = links.find(
      link =>
        link.sourceSubgraphSystemId !== link.destSubgraphSystemId &&
        !selectedEnds.has(link.sourceSubgraphSystemId) &&
        !selectedEnds.has(link.destSubgraphSystemId),
    );
    if (!oldLink) throw new Error('Fixture has no disjoint old data path');
    const owner = newIslandUsecase(ctx.fileSystemId, oldLink);
    const other = newIslandUsecase(ctx.fileSystemId, oldLink);
    // A second effective owner keeps the rejected old path covered after replacement.
    for (const row of [...owner.rows, ...other.rows])
      await dataSource.getRepository(row.targetTable).insert({
        systemId: row.targetSystemId,
        ...row.newValue,
        ...(row.targetTable === 'UseCase' &&
        row.aggregateId === other.usecaseSystemId
          ? {type: USECASE_TYPE.Linked}
          : {}),
      });
    const usecaseSystemId = owner.usecaseSystemId;
    const valueSystemId = await unusedValue(
      ctx.fileSystemId,
      selectedLink.sourceSubgraphSystemId,
    );
    const value = await dataSource
      .getRepository('ValueDefinition')
      .findOneByOrFail({systemId: valueSystemId});
    await dataSource.getRepository('UsecaseGkvValues').insert({
      systemId: seedId(),
      usecaseSystemId,
      valueDefSystemId: valueSystemId,
    });
    const categorySystemId = seedId();
    await dataSource
      .getRepository('UseCaseCategory')
      .insert({systemId: categorySystemId, name: 'session-b-replacement'});
    await dataSource.getRepository('UseCaseCategoryJoin').insert({
      systemId: seedId(),
      useCaseSystemId: usecaseSystemId,
      categorySystemId,
    });
    const base = await dataSource
      .getRepository('UseCase')
      .findOneByOrFail({systemId: usecaseSystemId});
    const gkvBefore = await dataSource
      .getRepository('UsecaseGkvValues')
      .find({where: {usecaseSystemId}});
    const categoriesBefore = await dataSource
      .getRepository('UseCaseCategoryJoin')
      .find({where: {useCaseSystemId: usecaseSystemId}});
    const sgkvBefore = await count('Sgkv', {
      subgraphSystemId: selectedLink.sourceSubgraphSystemId,
    });
    const existing = new UseCase({
      systemId: usecaseSystemId,
      fileSystemId: ctx.fileSystemId,
      alias: base.alias,
      aliasId: base.aliasId,
      categories: ['session-b-replacement'],
      type: USECASE_TYPE.Island,
      keyVector: {valueSystemIds: [valueSystemId]},
      subgraphSystemIds: [
        oldLink.sourceSubgraphSystemId,
        oldLink.destSubgraphSystemId,
      ],
      subgraphPairs: [
        {
          sourceSubgraphSystemId: oldLink.sourceSubgraphSystemId,
          destSubgraphSystemId: oldLink.destSubgraphSystemId,
        },
      ],
    });
    const candidate: AutoUsecaseCandidate = {
      kind: USECASE_CANDIDATE_KIND.Auto,
      path: {
        subgraphSystemIds: [
          selectedLink.sourceSubgraphSystemId,
          selectedLink.destSubgraphSystemId,
        ],
        termination: 'NATURAL_LEAF',
        ecBoundaryLinkId: null,
      },
      sgkvAssignment: new Map([
        [
          selectedLink.sourceSubgraphSystemId,
          {
            keyValues: [
              {
                keyDefSystemId: value.keySystemId,
                valueDefSystemId: valueSystemId,
              },
            ],
          },
        ],
        [selectedLink.destSubgraphSystemId, {keyValues: []}],
      ]),
      gkv: [
        {keyDefSystemId: value.keySystemId, valueDefSystemId: valueSystemId},
      ],
      controlLinkPairs: [],
    };
    const group = new SameGkvCollisionService().createGroup({
      gkvValueSystemIds: [valueSystemId],
      candidates: [candidate],
      existingUsecase: existing,
      manualOverrides: [],
    });
    const alternative = group.alternatives.find(item => item.kind === 'NEW');
    if (!alternative) throw new Error('Missing selected alternative');
    const controlLinks = await dataSource.getRepository('ControlLink').find({
      where: {
        fileSystemId: ctx.fileSystemId,
        linkType: CONTROL_LINK_TYPE.Normal,
      },
    });
    const context = {
      session: {
        sessionId: ctx.sessionId,
        fileSystemId: ctx.fileSystemId,
        projectId: ctx.projectId,
        mode: 'DESIGNER' as const,
      },
      groupId: 'session-b',
    };
    const changes = await dataSource.transaction(async manager => {
      const ids = {getNextId: async () => seedId()};
      const repo = new TypeOrmUsecaseRepository(
        new PendingChangeWriter(
          new EditActionsQueryService(manager),
          new PendingChangeCache(),
        ),
        manager,
        {getWriteContext: () => context} as never,
        ids as never,
      );
      return new SameGkvCollisionResolutionStager().stage(
        group,
        {
          mode: 'SELECT_CANDIDATE',
          collisionId: group.collisionId,
          alternativeId: alternative.alternativeId,
        },
        createAutoRoutingInput({
          fileSystemId: ctx.fileSystemId,
          selectedUsecases: [existing],
          selection: {
            selectedUsecaseSystemIds: [usecaseSystemId],
            activeSubgraphs: [],
          },
          activeManualUsecaseEdits: [],
          graphSnapshot: {
            subgraphs: [
              ...new Set([...existing.subgraphSystemIds, ...selectedEnds]),
            ].map(systemId => ({
              subgraph: {systemId, sgkvs: []},
              requestedSgkvs: [],
            })),
            committedUsecases: [existing],
            sessionEdits: emptyGraphEdits(),
            mdf: {effective: new Set(), deleted: new Set()},
            routableDataLinks: [
              {...selectedLink, linkType: DATA_LINK_TYPE.Normal},
            ],
            overlayDataLinks: [
              {...oldLink, linkType: DATA_LINK_TYPE.Normal},
              {...selectedLink, linkType: DATA_LINK_TYPE.Normal},
            ],
            overlayControlLinks: controlLinks,
            routableControlLinks: controlLinks,
          },
        } as never),
        {getUsecaseRepository: () => repo} as never,
        {
          getNextId: async () => {
            throw new Error('Replacement must retain its root ID');
          },
        } as never,
      );
    });
    expect(changes).toEqual([
      expect.objectContaining({
        systemId: usecaseSystemId,
        operation: CHANGE_OPERATION.Update,
        source: SOURCE.Manual,
      }),
    ]);
    expect(
      (await editActions(ctx.sessionId)).filter(
        row => row.targetTable === 'UseCase',
      ),
    ).toEqual([
      expect.objectContaining({
        targetSystemId: usecaseSystemId,
        operation: CHANGE_OPERATION.Update,
        source: SOURCE.Manual,
      }),
    ]);
    const retry = await post(`${ctx.projectId}/create-usecases`, {
      usecaseSystemIds: [String(usecaseSystemId)],
      activeSubgraphs: [
        {
          systemId: String(selectedLink.sourceSubgraphSystemId),
          valueSystemIds: [[String(valueSystemId)]],
        },
        {
          systemId: String(selectedLink.destSubgraphSystemId),
          valueSystemIds: [[]],
        },
      ],
      includedDataLinkSystemIds: [String(selectedLink.systemId)],
      includedControlLinkSystemIds: [],
    });
    expect([201, 422]).toContain(retry.status);
    expect(retry.body.errorCode).not.toBe('ENTITY_NOT_FOUND');
    expect(
      (await editActions(ctx.sessionId)).find(
        row => row.changeId === changes[0].changeId,
      )?.source,
    ).toBe(SOURCE.Manual);
    await post(`${ctx.projectId}/commit-changes`).expect(200);
    expect(
      await dataSource
        .getRepository('UseCase')
        .findOneByOrFail({systemId: usecaseSystemId}),
    ).toMatchObject({
      systemId: usecaseSystemId,
      alias: base.alias,
      aliasId: base.aliasId,
      type: USECASE_TYPE.Linked,
    });
    const members = await dataSource
      .getRepository('UseCaseSubgraph')
      .find({where: {usecaseSystemId}});
    expect(
      members.map(row => row.subgraphSystemId).sort((a, b) => a - b),
    ).toEqual([...selectedEnds].sort((a, b) => a - b));
    expect(
      await dataSource
        .getRepository('UseCaseSubgraphPair')
        .find({where: {usecaseSystemId}}),
    ).toEqual([
      expect.objectContaining({
        sourceSubgraphSystemId: selectedLink.sourceSubgraphSystemId,
        destSubgraphSystemId: selectedLink.destSubgraphSystemId,
      }),
    ]);
    expect(
      await dataSource
        .getRepository('UsecaseGkvValues')
        .find({where: {usecaseSystemId}}),
    ).toEqual(gkvBefore);
    expect(
      await dataSource
        .getRepository('UseCaseCategoryJoin')
        .find({where: {useCaseSystemId: usecaseSystemId}}),
    ).toEqual(categoriesBefore);
    expect(
      await count('Sgkv', {
        subgraphSystemId: selectedLink.sourceSubgraphSystemId,
      }),
    ).toBe(sgkvBefore + 1);
    expect(
      (await editActions(ctx.sessionId)).filter(
        row =>
          row.aggregateId === usecaseSystemId &&
          row.changeStatus === CHANGE_STATUS.Staged,
      ),
    ).toEqual([]);
  }, 120_000);

  it('consumes a Keep confirmation on commit, retains it on failure, and discards it normally', async () => {
    const ctx = await openProject();
    const {usecaseSystemId, subgraphSystemId} = await singleSubgraphUsecase(
      ctx.fileSystemId,
    );
    const retainedState = async () => ({
      usecase: await dataSource
        .getRepository('UseCase')
        .findOneByOrFail({systemId: usecaseSystemId}),
      members: await dataSource
        .getRepository('UseCaseSubgraph')
        .find({where: {usecaseSystemId}}),
      pairs: await dataSource
        .getRepository('UseCaseSubgraphPair')
        .find({where: {usecaseSystemId}}),
      gkv: await dataSource
        .getRepository('UsecaseGkvValues')
        .find({where: {usecaseSystemId}}),
    });
    const before = await retainedState();
    const confirmation: StagedRow = {
      aggregateId: usecaseSystemId,
      targetSystemId: usecaseSystemId,
      targetTable: 'UseCase',
      operation: CHANGE_OPERATION.Update,
      fieldPath: null,
      newValue: {
        referencedComponents: {
          sgSystemIds: [subgraphSystemId],
          dataLinkSystemIds: [],
          controlLinkSystemIds: [],
        },
      },
    };
    await stage(ctx.sessionId, [confirmation]);
    await post(`${ctx.projectId}/commit-changes`).expect(200);
    expect(await editActions(ctx.sessionId)).toEqual([]);
    expect(await retainedState()).toEqual(before);

    await stage(ctx.sessionId, [
      confirmation,
      {
        aggregateId: subgraphSystemId,
        targetSystemId: subgraphSystemId,
        targetTable: 'Subgraph',
        operation: CHANGE_OPERATION.Delete,
        newValue: {},
      },
    ]);
    const pending = await editActions(ctx.sessionId);
    const blocked = await post(`${ctx.projectId}/commit-changes`).expect(422);
    expect(blocked.body.issues).toContainEqual(
      expect.objectContaining({
        code: 'ARC-COMMIT-UC-SUBGRAPH-MISSING',
      }),
    );
    expect(await editActions(ctx.sessionId)).toEqual(pending);
    expect(await retainedState()).toEqual(before);

    await post(`${ctx.projectId}/discard-changes`).expect(200);
    expect(await editActions(ctx.sessionId)).toEqual([]);
    expect(await retainedState()).toEqual(before);
  }, 120_000);

  it.each([CHANGE_STATUS.Unstaged, CHANGE_STATUS.Staged])(
    'commits the Keep choice and only applies a promotion when staged (%s)',
    async promotionStatus => {
      const ctx = await openProject();
      const link = await oneWayLink(ctx.fileSystemId);
      const retained = newIslandUsecase(ctx.fileSystemId, link);
      for (const row of retained.rows)
        await dataSource.getRepository(row.targetTable).insert({
          systemId: row.targetSystemId,
          ...row.newValue,
        });
      const usecaseSystemId = retained.usecaseSystemId;
      const beforeMembers = await dataSource
        .getRepository('UseCaseSubgraph')
        .find({where: {usecaseSystemId}});
      const beforePairs = await dataSource
        .getRepository('UseCaseSubgraphPair')
        .find({where: {usecaseSystemId}});
      await stage(ctx.sessionId, [
        {
          aggregateId: usecaseSystemId,
          targetSystemId: usecaseSystemId,
          targetTable: 'UseCase',
          operation: CHANGE_OPERATION.Update,
          fieldPath: null,
          newValue: {
            referencedComponents: {
              sgSystemIds: [
                link.sourceSubgraphSystemId,
                link.destSubgraphSystemId,
              ],
              dataLinkSystemIds: [link.systemId],
              controlLinkSystemIds: [],
            },
          },
        },
        {
          aggregateId: usecaseSystemId,
          targetSystemId: usecaseSystemId,
          targetTable: 'UseCase',
          operation: CHANGE_OPERATION.Update,
          fieldPath: 'type',
          source: SOURCE.AutoRouting,
          changeStatus: promotionStatus,
          newValue: {type: USECASE_TYPE.Linked},
        },
      ]);

      await post(`${ctx.projectId}/commit-changes`).expect(200);

      expect(
        await dataSource
          .getRepository('UseCase')
          .findOneByOrFail({systemId: usecaseSystemId}),
      ).toMatchObject({
        systemId: usecaseSystemId,
        type:
          promotionStatus === CHANGE_STATUS.Staged
            ? USECASE_TYPE.Linked
            : USECASE_TYPE.Island,
      });
      expect(
        await dataSource
          .getRepository('UseCaseSubgraph')
          .find({where: {usecaseSystemId}}),
      ).toEqual(beforeMembers);
      expect(
        await dataSource
          .getRepository('UseCaseSubgraphPair')
          .find({where: {usecaseSystemId}}),
      ).toEqual(beforePairs);
      expect(await editActions(ctx.sessionId)).toEqual(
        promotionStatus === CHANGE_STATUS.Unstaged
          ? [
              expect.objectContaining({
                source: SOURCE.AutoRouting,
                fieldPath: 'type',
                changeStatus: CHANGE_STATUS.Unstaged,
              }),
            ]
          : [],
      );
    },
    120_000,
  );

  it('commits normal direction corrections on a Keep-confirmed existing ISLAND', async () => {
    const ctx = await openProject();
    const link = await oneWayLink(ctx.fileSystemId);
    const retained = newIslandUsecase(ctx.fileSystemId, link, {reversed: true});
    for (const row of retained.rows) {
      await dataSource.getRepository(row.targetTable).insert({
        systemId: row.targetSystemId,
        ...row.newValue,
      });
    }
    const usecaseSystemId = retained.usecaseSystemId;
    const before = await dataSource
      .getRepository('UseCase')
      .findOneByOrFail({systemId: usecaseSystemId});
    const beforeMembers = await dataSource
      .getRepository('UseCaseSubgraph')
      .find({where: {usecaseSystemId}});
    await stage(ctx.sessionId, [
      {
        aggregateId: usecaseSystemId,
        targetSystemId: usecaseSystemId,
        targetTable: 'UseCase',
        operation: CHANGE_OPERATION.Update,
        fieldPath: null,
        newValue: {
          referencedComponents: {
            sgSystemIds: [
              link.sourceSubgraphSystemId,
              link.destSubgraphSystemId,
            ],
            dataLinkSystemIds: [],
            controlLinkSystemIds: [],
          },
        },
      },
    ]);

    await post(`${ctx.projectId}/commit-changes`).expect(200);

    expect(await editActions(ctx.sessionId)).toEqual([]);
    expect(
      await dataSource
        .getRepository('UseCase')
        .findOneByOrFail({systemId: usecaseSystemId}),
    ).toMatchObject({
      systemId: usecaseSystemId,
      alias: before.alias,
      aliasId: before.aliasId,
      type: USECASE_TYPE.Linked,
    });
    expect(
      await dataSource
        .getRepository('UseCaseSubgraph')
        .find({where: {usecaseSystemId}}),
    ).toEqual(beforeMembers);
    expect(
      await dataSource
        .getRepository('UseCaseSubgraphPair')
        .find({where: {usecaseSystemId}}),
    ).toEqual([
      expect.objectContaining({
        sourceSubgraphSystemId: link.sourceSubgraphSystemId,
        destSubgraphSystemId: link.destSubgraphSystemId,
      }),
    ]);
  }, 120_000);

  it('blocks deleting a subgraph of a committed use case and changes nothing', async () => {
    const ctx = await openProject();
    const {subgraphSystemId} = await singleSubgraphUsecase(ctx.fileSystemId);
    await stage(ctx.sessionId, [
      {
        aggregateId: subgraphSystemId,
        targetSystemId: subgraphSystemId,
        targetTable: 'Subgraph',
        operation: CHANGE_OPERATION.Delete,
        newValue: {},
      },
    ]);
    const stagedBefore = await editActions(ctx.sessionId);

    const commit = await post(`${ctx.projectId}/commit-changes`).expect(422);

    expect(commit.body.errorCode).toBe('COMMIT_VALIDATION_FAILED');
    const issues = commit.body.issues as WireIssue[];
    expect(issues).toContainEqual(
      expect.objectContaining({
        code: 'ARC-COMMIT-ROUTING-REQUIRED',
        relatedEntities: expect.objectContaining({
          subgraphs: [
            expect.objectContaining({systemId: String(subgraphSystemId)}),
          ],
        }),
      }),
    );
    for (const issue of issues) expect(issue.message).not.toContain('0x');
    expect(await editActions(ctx.sessionId)).toEqual(stagedBefore);
    expect(await count('Subgraph', {systemId: subgraphSystemId})).toBe(1);
  }, 120_000);

  it('stores a reversed ISLAND pair in the data-link direction and leaves an UNSTAGED proposal alone', async () => {
    const ctx = await openProject();
    const link = await oneWayLink(ctx.fileSystemId);
    const staged = newIslandUsecase(ctx.fileSystemId, link, {reversed: true});
    const proposal = newIslandUsecase(ctx.fileSystemId, link, {
      source: SOURCE.AutoRouting,
      changeStatus: CHANGE_STATUS.Unstaged,
    });
    await stage(ctx.sessionId, [...staged.rows, ...proposal.rows]);

    await post(`${ctx.projectId}/commit-changes`).expect(200);

    expect(
      await dataSource.getRepository('UseCaseSubgraphPair').find({
        where: {usecaseSystemId: staged.usecaseSystemId},
      }),
    ).toEqual([
      expect.objectContaining({
        sourceSubgraphSystemId: link.sourceSubgraphSystemId,
        destSubgraphSystemId: link.destSubgraphSystemId,
      }),
    ]);
    const rows = await editActions(ctx.sessionId);
    expect(
      rows.filter(row => row.changeStatus === CHANGE_STATUS.Staged),
    ).toEqual([]);
    expect(
      rows.filter(row => row.aggregateId === proposal.usecaseSystemId),
    ).toHaveLength(proposal.rows.length);
    expect(await count('UseCase', {systemId: proposal.usecaseSystemId})).toBe(
      0,
    );
  }, 120_000);

  /** A value of this file that no SGKV of the subgraph holds. */
  async function unusedValue(fileSystemId: number, subgraphSystemId: number) {
    const keys = (await dataSource
      .getRepository('KeyDefinition')
      .find({where: {fileSystemId}})) as {systemId: number}[];
    const keyIds = new Set(keys.map(key => key.systemId));
    const values = (await dataSource
      .getRepository('ValueDefinition')
      .find({order: {systemId: 'ASC'}})) as {
      systemId: number;
      keySystemId: number;
    }[];
    const sgkvs = (await dataSource
      .getRepository('Sgkv')
      .find({where: {subgraphSystemId}})) as {systemId: number}[];
    const sgkvIds = new Set(sgkvs.map(sgkv => sgkv.systemId));
    const used = new Set(
      (
        (await dataSource.getRepository('SgkvValues').find()) as {
          sgkvSystemId: number;
          valueDefSystemId: number;
        }[]
      )
        .filter(row => sgkvIds.has(row.sgkvSystemId))
        .map(row => row.valueDefSystemId),
    );
    const value = values.find(
      candidate =>
        keyIds.has(candidate.keySystemId) && !used.has(candidate.systemId),
    );
    if (value === undefined) throw new Error('fixture has no unused value');
    return value.systemId;
  }

  it('writes a new SGKV set at commit and reuses it from a later session', async () => {
    const ctx = await openProject();
    const link = await oneWayLink(ctx.fileSystemId);
    const subgraphSystemId = link.sourceSubgraphSystemId;
    const valueSystemId = await unusedValue(ctx.fileSystemId, subgraphSystemId);
    const sgkvAssignments = [
      {subgraphSystemId, valueDefinitionSystemIds: [valueSystemId]},
    ];
    const sgkvCount = () => count('Sgkv', {subgraphSystemId});
    const initial = await sgkvCount();

    await stage(
      ctx.sessionId,
      newIslandUsecase(ctx.fileSystemId, link, {sgkvAssignments}).rows,
    );
    await post(`${ctx.projectId}/commit-changes`).expect(200);
    expect(await sgkvCount()).toBe(initial + 1);

    await post(`${ctx.projectId}/end-session`).expect(200);
    await startSession(ctx);
    await stage(
      ctx.sessionId,
      newIslandUsecase(ctx.fileSystemId, link, {sgkvAssignments}).rows,
    );
    await post(`${ctx.projectId}/commit-changes`).expect(200);
    expect(await sgkvCount()).toBe(initial + 1);
  }, 120_000);

  it('reports a STAGED manual edit whose link is deleted, and commits once the stale edit is removed', async () => {
    const ctx = await openProject();
    const link = await redundantLink(ctx.fileSystemId);
    const {usecaseSystemId, subgraphSystemId} = await singleSubgraphUsecase(
      ctx.fileSystemId,
    );
    await stage(ctx.sessionId, [
      {
        aggregateId: usecaseSystemId,
        targetSystemId: usecaseSystemId,
        targetTable: 'UseCase',
        operation: CHANGE_OPERATION.Update,
        newValue: {
          alias: 'manual-edit',
          referencedComponents: {
            sgSystemIds: [subgraphSystemId],
            dataLinkSystemIds: [link.systemId],
            controlLinkSystemIds: [],
          },
        },
      },
      {
        aggregateId: link.systemId,
        targetSystemId: link.systemId,
        targetTable: 'DataLink',
        operation: CHANGE_OPERATION.Delete,
        newValue: {},
      },
    ]);
    const [manualEdit] = await editActions(ctx.sessionId);

    const blocked = await post(`${ctx.projectId}/commit-changes`).expect(422);

    const issues = blocked.body.issues as WireIssue[];
    const broken = issues.find(
      issue => issue.code === 'ARC-COMMIT-MANUAL-UC-BROKEN-DEPS',
    );
    expect(broken?.fixOptions).toEqual([
      expect.objectContaining({
        commandType: 'DeleteStaleManualUsecaseEditCommand',
        commandPayload: {changeIds: [manualEdit.changeId]},
      }),
    ]);

    const fix = broken?.fixOptions?.[0];
    const applied = await post(`${ctx.projectId}/apply-fix`, {
      commandType: fix?.commandType,
      commandPayload: fix?.commandPayload,
    });
    expect(applied.status).toBeLessThan(300);
    await post(`${ctx.projectId}/commit-changes`).expect(200);
    expect(await count('DataLink', {systemId: link.systemId})).toBe(0);
  }, 120_000);

  it('commits an unrelated edit while the file already has an orphan subgraph (Q3)', async () => {
    const ctx = await openProject();
    const orphanSystemId = seedId();
    await dataSource.getRepository('Subgraph').insert({
      systemId: orphanSystemId,
      naturalId: orphanSystemId,
      name: 'committed-orphan',
      isImported: false,
      fileSystemId: ctx.fileSystemId,
    });
    const link = await oneWayLink(ctx.fileSystemId);
    const added = newIslandUsecase(ctx.fileSystemId, link);
    await stage(ctx.sessionId, added.rows);

    await post(`${ctx.projectId}/commit-changes`).expect(200);

    expect(await count('UseCase', {systemId: added.usecaseSystemId})).toBe(1);
    expect(await count('Subgraph', {systemId: orphanSystemId})).toBe(1);
  }, 120_000);
});

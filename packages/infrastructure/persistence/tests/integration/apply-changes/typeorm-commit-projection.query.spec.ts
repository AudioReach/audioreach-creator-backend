/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {
  CHANGE_OPERATION,
  CHANGE_STATUS,
  CONTROL_LINK_TYPE,
  DATA_LINK_TYPE,
  SESSION_MODE,
  SOURCE,
  USECASE_TYPE,
} from '@arc/core';
import {
  setupIntegrationTest,
  teardownIntegrationTest,
  setupEachTest,
  getTestDataSource,
} from '../helpers/test-database-setup.js';
import {ProjectSchema} from '../../../src/persistence-typeorm-sqllite/entity-schema/project-data/project.schema.js';
import {ArcDbFileSchema} from '../../../src/persistence-typeorm-sqllite/entity-schema/project-data/arc-db-file.schema.js';
import {
  ProjectSessionSchema,
  SESSION_STATUS,
} from '../../../src/persistence-typeorm-sqllite/entity-schema/edit-session/project-session.schema.js';
import {EditActionSchema} from '../../../src/persistence-typeorm-sqllite/entity-schema/edit-session/edit-action.schema.js';
import {UseCaseSchema} from '../../../src/persistence-typeorm-sqllite/entity-schema/usecase-data/use-case.js';
import {UseCaseSubgraphSchema} from '../../../src/persistence-typeorm-sqllite/entity-schema/usecase-data/use-case-subgraph.schema.js';
import {SubgraphSchema} from '../../../src/persistence-typeorm-sqllite/entity-schema/usecase-data/subgraph/subgraph.schema.js';
import {KeyDefinitionSchema} from '../../../src/persistence-typeorm-sqllite/entity-schema/definitions/key-value/key-definition.schema.js';
import {ValueDefinitionSchema} from '../../../src/persistence-typeorm-sqllite/entity-schema/definitions/key-value/value-definition.schema.js';
import {ENTITY_NAMES} from '../../../src/persistence-typeorm-sqllite/entity-schema/entity-table-names.js';
import {TypeOrmCommitProjectionQuery} from '../../../src/persistence-typeorm-sqllite/services/apply-changes/typeorm-commit-projection.query.js';
import {TypeOrmSessionRepository} from '../../../src/persistence-typeorm-sqllite/repositories/session/typeorm-session.repository.js';

const FILE_SYSTEM_ID = 10;

describe('TypeOrmCommitProjectionQuery', () => {
  beforeAll(setupIntegrationTest);
  afterAll(teardownIntegrationTest);
  beforeEach(setupEachTest);

  /** Committed: subgraphs 200, 201; use case 100 holding both. */
  async function seed() {
    const dataSource = getTestDataSource();
    await dataSource.getRepository(ProjectSchema).save({
      systemId: 1,
      name: 'projection-project',
      description: '',
      type: 'Offline',
    });
    await dataSource.getRepository(ArcDbFileSchema).save({
      systemId: FILE_SYSTEM_ID,
      projectSystemId: 1,
      fileName: 'projection.acdb',
      description: '',
      metadata: '{}',
      isTarget: true,
      lastReservedId: 0,
    });
    await dataSource.getRepository(KeyDefinitionSchema).save({
      systemId: 20,
      fileSystemId: FILE_SYSTEM_ID,
      naturalId: 20,
      name: 'projection-key',
    });
    await dataSource.getRepository(ValueDefinitionSchema).save({
      systemId: 31,
      keySystemId: 20,
      naturalId: 31,
      name: 'projection-value-31',
    });
    await dataSource.getRepository(SubgraphSchema).save(
      [200, 201].map(systemId => ({
        systemId,
        naturalId: systemId,
        name: `sg-${systemId}`,
        isImported: false,
        fileSystemId: FILE_SYSTEM_ID,
      })),
    );
    await dataSource.getRepository(UseCaseSchema).save({
      systemId: 100,
      aliasId: 1,
      alias: 'committed',
      type: USECASE_TYPE.Linked,
      fileSystemId: FILE_SYSTEM_ID,
    });
    await dataSource.getRepository(UseCaseSubgraphSchema).save([
      {systemId: 110, usecaseSystemId: 100, subgraphSystemId: 200},
      {systemId: 111, usecaseSystemId: 100, subgraphSystemId: 201},
    ]);
    const session = await dataSource.getRepository(ProjectSessionSchema).save({
      fileSystemId: FILE_SYSTEM_ID,
      clientId: 'projection-client',
      userId: null,
      sessionMode: SESSION_MODE.Designer,
      status: SESSION_STATUS.Active,
      endedAt: null,
    });
    const query = new TypeOrmCommitProjectionQuery(dataSource.manager, {
      session: {
        sessionId: session.sessionId,
        mode: SESSION_MODE.Designer,
        fileSystemId: FILE_SYSTEM_ID,
        projectId: '1',
      },
      groupId: 'projection-group',
    });
    return {dataSource, sessionId: session.sessionId, query};
  }

  function row(
    sessionId: number,
    fields: {
      aggregateId: number;
      targetSystemId: number;
      targetTable: string;
      operation: string;
      newValue: Record<string, unknown>;
      source?: string;
      changeStatus?: string;
    },
  ) {
    return {
      sessionId,
      fieldPath: null,
      source: SOURCE.Manual,
      changeStatus: CHANGE_STATUS.Staged,
      linkedEntityGroupId: null,
      ...fields,
    };
  }

  it('projects a staged Keep confirmation without graph changes and excludes it after unstage', async () => {
    const {dataSource, sessionId, query} = await seed();
    const referencedComponents = {
      sgSystemIds: [200, 201],
      dataLinkSystemIds: [],
      controlLinkSystemIds: [],
    };
    await dataSource.getRepository(EditActionSchema).insert(
      row(sessionId, {
        aggregateId: 100,
        targetSystemId: 100,
        targetTable: ENTITY_NAMES.UseCase,
        operation: CHANGE_OPERATION.Update,
        newValue: {referencedComponents},
      }),
    );
    const staged = await query.load();
    expect(staged.after).toEqual(staged.before);
    expect(staged.stagedUsecaseSystemIds.updated).toEqual([100]);
    expect(staged.stagedSgkvAssignments).toEqual([]);
    expect(staged.activeManualUsecaseEdits).toEqual([
      expect.objectContaining({
        operation: CHANGE_OPERATION.Update,
        referencedComponents,
      }),
    ]);

    await new TypeOrmSessionRepository(
      dataSource.manager,
    ).updateChangeStatusByAggregateIds(
      sessionId,
      [100],
      CHANGE_STATUS.Unstaged,
    );
    const unstaged = await query.load();
    expect(unstaged.after).toEqual(unstaged.before);
    expect(unstaged.activeManualUsecaseEdits).toEqual([]);
    expect(unstaged.stagedUsecaseSystemIds.updated).toEqual([]);
    expect(await dataSource.getRepository(EditActionSchema).count()).toBe(1);
  });

  it('projects STAGED rows over the committed graph and ignores UNSTAGED rows', async () => {
    const {dataSource, sessionId, query} = await seed();
    await dataSource.getRepository(EditActionSchema).insert([
      row(sessionId, {
        aggregateId: 201,
        targetSystemId: 201,
        targetTable: ENTITY_NAMES.Subgraph,
        operation: CHANGE_OPERATION.Delete,
        newValue: {},
      }),
      row(sessionId, {
        aggregateId: 102,
        targetSystemId: 102,
        targetTable: ENTITY_NAMES.UseCase,
        operation: CHANGE_OPERATION.Create,
        newValue: {
          aliasId: 2,
          alias: 'created',
          type: USECASE_TYPE.Island,
          fileSystemId: FILE_SYSTEM_ID,
          sgkvAssignments: [
            {subgraphSystemId: 200, valueDefinitionSystemIds: [31, 99]},
          ],
        },
      }),
      row(sessionId, {
        aggregateId: 102,
        targetSystemId: 120,
        targetTable: ENTITY_NAMES.UseCaseSubgraph,
        operation: CHANGE_OPERATION.Create,
        newValue: {usecaseSystemId: 102, subgraphSystemId: 200},
      }),
      row(sessionId, {
        aggregateId: 103,
        targetSystemId: 103,
        targetTable: ENTITY_NAMES.UseCase,
        operation: CHANGE_OPERATION.Create,
        newValue: {
          aliasId: 3,
          alias: 'unstaged',
          type: USECASE_TYPE.Island,
          fileSystemId: FILE_SYSTEM_ID,
        },
        source: SOURCE.AutoRouting,
        changeStatus: CHANGE_STATUS.Unstaged,
      }),
    ]);

    const projection = await query.load();

    expect(projection.before.subgraphSystemIds).toEqual([200, 201]);
    expect(projection.after.subgraphSystemIds).toEqual([200]);
    expect(projection.stagedDeletions.subgraphSystemIds).toEqual([201]);
    // The committed use case keeps its membership of the deleted subgraph:
    // that dangling reference is what the commit checks report.
    expect(projection.after.usecases).toEqual([
      expect.objectContaining({systemId: 100, subgraphSystemIds: [200, 201]}),
      expect.objectContaining({
        systemId: 102,
        type: USECASE_TYPE.Island,
        subgraphSystemIds: [200],
      }),
    ]);
    expect(projection.stagedUsecaseSystemIds).toEqual({
      created: [102],
      updated: [],
      deleted: [],
    });
    expect(projection.stagedSgkvAssignments).toEqual([
      {subgraphSystemId: 200, valueDefinitionSystemIds: [31, 99]},
    ]);
    expect(projection.missingValueDefinitionSystemIds).toEqual([99]);
    expect([...projection.keySystemIdByValueDefinitionSystemId]).toEqual([
      [31, 20],
    ]);
    expect(projection.activeManualUsecaseEdits).toEqual([
      expect.objectContaining({
        operation: CHANGE_OPERATION.Create,
        usecase: expect.objectContaining({systemId: 102}),
      }),
    ]);
  });

  it('keeps inter-usecase links apart from the routed links', async () => {
    const {dataSource, sessionId, query} = await seed();
    const dataLinkRow = (systemId: number, linkType: string) =>
      row(sessionId, {
        aggregateId: systemId,
        targetSystemId: systemId,
        targetTable: ENTITY_NAMES.DataLink,
        operation: CHANGE_OPERATION.Create,
        newValue: {
          sourceNodeSystemId: 1,
          destinationNodeSystemId: 2,
          sourcePortSystemId: 3,
          destinationPortSystemId: 4,
          linkType,
          sourceSubgraphSystemId: 200,
          destSubgraphSystemId: 201,
          fileSystemId: FILE_SYSTEM_ID,
        },
      });
    const controlLinkRow = (systemId: number, linkType: string) =>
      row(sessionId, {
        aggregateId: systemId,
        targetSystemId: systemId,
        targetTable: ENTITY_NAMES.ControlLink,
        operation: CHANGE_OPERATION.Create,
        newValue: {
          peerNodeASystemId: 1,
          peerNodeBSystemId: 2,
          nodeAPortSystemId: 3,
          nodeBPortSystemId: 4,
          heapId: 0,
          linkType,
          sourceSubgraphSystemId: 200,
          destSubgraphSystemId: 201,
          fileSystemId: FILE_SYSTEM_ID,
        },
      });
    await dataSource
      .getRepository(EditActionSchema)
      .insert([
        dataLinkRow(300, DATA_LINK_TYPE.Normal),
        dataLinkRow(301, DATA_LINK_TYPE.InterUsecase),
        controlLinkRow(400, CONTROL_LINK_TYPE.Normal),
        controlLinkRow(401, CONTROL_LINK_TYPE.InterUsecase),
      ]);

    const {after} = await query.load();

    const ids = (links: readonly {systemId: number}[]) =>
      links.map(link => link.systemId);
    expect(ids(after.dataLinks)).toEqual([300]);
    expect(ids(after.interUsecaseDataLinks)).toEqual([301]);
    expect(ids(after.controlLinks)).toEqual([400]);
    expect(ids(after.interUsecaseControlLinks)).toEqual([401]);
    expect(after.interUsecaseDataLinks[0]).toEqual(
      expect.objectContaining({
        sourceSubgraphSystemId: 200,
        destSubgraphSystemId: 201,
      }),
    );
  });

  it('classifies a use case edited only through its membership rows as updated', async () => {
    const {dataSource, sessionId, query} = await seed();
    await dataSource.getRepository(EditActionSchema).insert(
      row(sessionId, {
        aggregateId: 100,
        targetSystemId: 111,
        targetTable: ENTITY_NAMES.UseCaseSubgraph,
        operation: CHANGE_OPERATION.Delete,
        newValue: {},
      }),
    );

    const projection = await query.load();

    expect(projection.stagedUsecaseSystemIds).toEqual({
      created: [],
      updated: [100],
      deleted: [],
    });
    expect(projection.before.usecases[0]?.subgraphSystemIds).toEqual([
      200, 201,
    ]);
    expect(projection.after.usecases[0]?.subgraphSystemIds).toEqual([200]);
    expect(projection.stagedSgkvAssignments).toEqual([]);
    expect(projection.activeManualUsecaseEdits).toEqual([]);
  });
});

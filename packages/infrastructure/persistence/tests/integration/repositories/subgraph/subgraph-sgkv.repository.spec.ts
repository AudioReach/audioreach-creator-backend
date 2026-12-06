/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {Subgraph} from '@arc/core';
import {
  setupIntegrationTest,
  teardownIntegrationTest,
  setupEachTest,
  getTestDataSource,
} from '../../helpers/test-database-setup.js';
import {TypeOrmSubgraphRepository} from '../../../../src/persistence-typeorm-sqllite/repositories/subgraph/subgraph.repository.js';
import {EditActionsQueryService} from '../../../../src/persistence-typeorm-sqllite/queries/edit-session/edit-actions-query-service.js';
import {PendingChangeWriter} from '../../../../src/persistence-typeorm-sqllite/services/pending-change-writer.js';
import {PendingChangeCache} from '../../../../src/persistence-typeorm-sqllite/services/pending-change-cache.js';
import {ApplyEditActionReducer} from '../../../../src/persistence-typeorm-sqllite/services/apply-changes/apply-edit-action-reducer.js';
import {TypeOrmApplyChangesService} from '../../../../src/persistence-typeorm-sqllite/services/apply-changes/typeorm-apply-changes.service.js';
import {TypeOrmSessionRepository} from '../../../../src/persistence-typeorm-sqllite/repositories/session/typeorm-session.repository.js';
import {ProjectSchema} from '../../../../src/persistence-typeorm-sqllite/entity-schema/project-data/project.schema.js';
import {ArcDbFileSchema} from '../../../../src/persistence-typeorm-sqllite/entity-schema/project-data/arc-db-file.schema.js';
import {SubgraphSchema} from '../../../../src/persistence-typeorm-sqllite/entity-schema/usecase-data/subgraph/subgraph.schema.js';
import {
  SgkvSchema,
  SgkvValuesSchema,
} from '../../../../src/persistence-typeorm-sqllite/entity-schema/usecase-data/subgraph/subgraph-sgkv-data.js';
import {KeyDefinitionSchema} from '../../../../src/persistence-typeorm-sqllite/entity-schema/definitions/key-value/key-definition.schema.js';
import {ValueDefinitionSchema} from '../../../../src/persistence-typeorm-sqllite/entity-schema/definitions/key-value/value-definition.schema.js';
import {
  ProjectSessionSchema,
  SESSION_MODE,
  SESSION_STATUS,
} from '../../../../src/persistence-typeorm-sqllite/entity-schema/edit-session/project-session.schema.js';

const FILE_ID = 10;

describe('TypeOrmSubgraphRepository — SGKVs', () => {
  beforeAll(setupIntegrationTest);
  afterAll(teardownIntegrationTest);
  beforeEach(setupEachTest);

  /**
   * Subgraphs 200 and 201, key 20 with values 31 and 32, and a committed SGKV
   * 400 = {31} on subgraph 200.
   */
  async function seed() {
    const dataSource = getTestDataSource();
    await dataSource.getRepository(ProjectSchema).save({
      systemId: 1,
      name: 'sgkv-project',
      description: '',
      type: 'Offline',
    });
    await dataSource.getRepository(ArcDbFileSchema).save({
      systemId: FILE_ID,
      projectSystemId: 1,
      fileName: 'sgkv.acdb',
      description: '',
      metadata: '{}',
      isTarget: true,
      lastReservedId: 0,
    });
    await dataSource.getRepository(KeyDefinitionSchema).save({
      systemId: 20,
      fileSystemId: FILE_ID,
      naturalId: 20,
      name: 'sgkv-key',
    });
    await dataSource.getRepository(ValueDefinitionSchema).save(
      [31, 32].map(systemId => ({
        systemId,
        keySystemId: 20,
        naturalId: systemId,
        name: `value-${systemId}`,
      })),
    );
    await dataSource.getRepository(SubgraphSchema).save(
      [200, 201].map(systemId => ({
        systemId,
        naturalId: systemId,
        name: `sg-${systemId}`,
        isImported: false,
        fileSystemId: FILE_ID,
      })),
    );
    await dataSource
      .getRepository(SgkvSchema)
      .save({systemId: 400, subgraphSystemId: 200});
    await dataSource
      .getRepository(SgkvValuesSchema)
      .save({systemId: 401, sgkvSystemId: 400, valueDefSystemId: 31});
    const session = await dataSource.getRepository(ProjectSessionSchema).save({
      fileSystemId: FILE_ID,
      clientId: 'sgkv-client',
      userId: null,
      sessionMode: SESSION_MODE.Designer,
      status: SESSION_STATUS.Active,
      endedAt: null,
    });
    const context = {
      session: {
        sessionId: session.sessionId,
        mode: SESSION_MODE.Designer,
        fileSystemId: FILE_ID,
        projectId: '1',
      },
      groupId: 'sgkv-group',
    };
    let nextId = 1000;
    const repository = new TypeOrmSubgraphRepository(
      new PendingChangeWriter(
        new EditActionsQueryService(dataSource.manager),
        new PendingChangeCache(),
      ),
      dataSource.manager,
      {getWriteContext: () => context} as never,
      {getNextId: () => Promise.resolve(nextId++)} as never,
    );
    const apply = () =>
      new TypeOrmApplyChangesService(
        context,
        dataSource.manager,
        new EditActionsQueryService(dataSource.manager),
        new ApplyEditActionReducer(dataSource.manager),
        new TypeOrmSessionRepository(dataSource.manager),
      ).apply();
    return {dataSource, repository, apply};
  }

  const valuesOf = (
    sgkvs: ReadonlyMap<
      number,
      readonly {valueDefinitionSystemIds: readonly number[]}[]
    >,
    subgraphSystemId: number,
  ) =>
    (sgkvs.get(subgraphSystemId) ?? []).map(sgkv =>
      [...sgkv.valueDefinitionSystemIds].sort((left, right) => left - right),
    );

  it('finds committed and staged SGKVs by subgraph, and stages new ones without writing the tables', async () => {
    const {dataSource, repository} = await seed();

    const staged = await repository.addSgkv(200, [32, 31]);
    await repository.addSgkv(201, [32]);

    const sgkvs = await repository.findSgkvs(FILE_ID, [200, 201]);
    expect(valuesOf(sgkvs, 200)).toEqual([[31], [31, 32]]);
    expect(valuesOf(sgkvs, 201)).toEqual([[32]]);
    expect(sgkvs.get(200)?.map(sgkv => sgkv.systemId)).toContain(staged);
    expect(await dataSource.getRepository(SgkvSchema).count()).toBe(1);
  });

  it('writes the staged SGKVs at apply, on an existing subgraph and on one created in the same session', async () => {
    const {dataSource, repository, apply} = await seed();
    await repository.createSubgraph(
      new Subgraph({
        systemId: 202,
        naturalId: 202,
        name: 'sg-202',
        isImported: false,
        fileSystemId: FILE_ID,
      }),
    );
    const onExisting = await repository.addSgkv(201, [31, 32]);
    const onNew = await repository.addSgkv(202, [32]);

    await apply();

    const rows = await dataSource
      .getRepository(SgkvSchema)
      .find({order: {systemId: 'ASC'}});
    expect(rows.map(row => [row.systemId, row.subgraphSystemId])).toEqual([
      [400, 200],
      [onExisting, 201],
      [onNew, 202],
    ]);
    const values = await dataSource
      .getRepository(SgkvValuesSchema)
      .find({order: {valueDefSystemId: 'ASC'}});
    expect(
      values
        .filter(value => value.sgkvSystemId !== 400)
        .map(value => [value.sgkvSystemId, value.valueDefSystemId]),
    ).toEqual([
      [onExisting, 31],
      [onExisting, 32],
      [onNew, 32],
    ]);
  });
});

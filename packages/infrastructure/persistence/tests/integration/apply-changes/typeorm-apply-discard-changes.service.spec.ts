/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {
  CHANGE_OPERATION,
  CHANGE_STATUS,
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
import {SessionCommitSchema} from '../../../src/persistence-typeorm-sqllite/entity-schema/edit-session/session-commit.schema.js';
import {
  UseCaseSchema,
  UsecaseGkvValuesSchema,
} from '../../../src/persistence-typeorm-sqllite/entity-schema/usecase-data/use-case.js';
import {KeyDefinitionSchema} from '../../../src/persistence-typeorm-sqllite/entity-schema/definitions/key-value/key-definition.schema.js';
import {ValueDefinitionSchema} from '../../../src/persistence-typeorm-sqllite/entity-schema/definitions/key-value/value-definition.schema.js';
import {ENTITY_NAMES} from '../../../src/persistence-typeorm-sqllite/entity-schema/entity-table-names.js';
import {EditActionsQueryService} from '../../../src/persistence-typeorm-sqllite/queries/edit-session/edit-actions-query-service.js';
import {ApplyEditActionReducer} from '../../../src/persistence-typeorm-sqllite/services/apply-changes/apply-edit-action-reducer.js';
import {TypeOrmApplyChangesService} from '../../../src/persistence-typeorm-sqllite/services/apply-changes/typeorm-apply-changes.service.js';
import {TypeOrmDiscardChangesService} from '../../../src/persistence-typeorm-sqllite/services/apply-changes/typeorm-discard-changes.service.js';
import {TypeOrmSessionRepository} from '../../../src/persistence-typeorm-sqllite/repositories/session/typeorm-session.repository.js';
import {jest} from '@jest/globals';

describe('TypeOrm apply/discard changes services', () => {
  beforeAll(setupIntegrationTest);
  afterAll(teardownIntegrationTest);
  beforeEach(setupEachTest);

  async function seedSession() {
    const dataSource = getTestDataSource();
    await dataSource.getRepository(ProjectSchema).save({
      systemId: 1,
      name: 'apply-project',
      description: '',
      type: 'Offline',
    });
    await dataSource.getRepository(ArcDbFileSchema).save({
      systemId: 10,
      projectSystemId: 1,
      fileName: 'apply.acdb',
      description: '',
      metadata: '{}',
      isTarget: true,
      lastReservedId: 0,
    });
    await dataSource.getRepository(KeyDefinitionSchema).save({
      systemId: 20,
      fileSystemId: 10,
      naturalId: 20,
      name: 'apply-key',
    });
    await dataSource.getRepository(ValueDefinitionSchema).save([
      {
        systemId: 31,
        keySystemId: 20,
        naturalId: 31,
        name: 'apply-value-31',
      },
      {
        systemId: 32,
        keySystemId: 20,
        naturalId: 32,
        name: 'apply-value-32',
      },
    ]);
    const session = await dataSource.getRepository(ProjectSessionSchema).save({
      fileSystemId: 10,
      clientId: 'apply-client',
      userId: null,
      sessionMode: SESSION_MODE.Designer,
      status: SESSION_STATUS.Active,
      endedAt: null,
    });
    return {dataSource, session};
  }

  it('applies staged rows and preserves unstaged rows', async () => {
    const {dataSource, session} = await seedSession();
    const editActions = dataSource.getRepository(EditActionSchema);
    await editActions.insert([
      {
        sessionId: session.sessionId,
        aggregateId: 100,
        targetSystemId: 100,
        targetTable: ENTITY_NAMES.UseCase,
        operation: CHANGE_OPERATION.Create,
        fieldPath: '$',
        newValue: {
          aliasId: 1,
          alias: 'committed',
          type: USECASE_TYPE.Linked,
          fileSystemId: 10,
        },
        source: SOURCE.Manual,
        changeStatus: CHANGE_STATUS.Staged,
        linkedEntityGroupId: null,
      },
      {
        sessionId: session.sessionId,
        aggregateId: 100,
        targetSystemId: 1001,
        targetTable: ENTITY_NAMES.UsecaseGkvValues,
        operation: CHANGE_OPERATION.Create,
        fieldPath: '$',
        newValue: {usecaseSystemId: 100, valueDefSystemId: 31},
        source: SOURCE.Manual,
        changeStatus: CHANGE_STATUS.Staged,
        linkedEntityGroupId: null,
      },
      {
        sessionId: session.sessionId,
        aggregateId: 100,
        targetSystemId: 1002,
        targetTable: ENTITY_NAMES.UsecaseGkvValues,
        operation: CHANGE_OPERATION.Create,
        fieldPath: '$',
        newValue: {usecaseSystemId: 100, valueDefSystemId: 32},
        source: SOURCE.Manual,
        changeStatus: CHANGE_STATUS.Staged,
        linkedEntityGroupId: null,
      },
      {
        sessionId: session.sessionId,
        aggregateId: 101,
        targetSystemId: 101,
        targetTable: ENTITY_NAMES.UseCase,
        operation: CHANGE_OPERATION.Create,
        fieldPath: '$',
        newValue: {
          aliasId: 2,
          alias: 'pending',
          type: USECASE_TYPE.Linked,
          fileSystemId: 10,
        },
        source: SOURCE.AutoRouting,
        changeStatus: CHANGE_STATUS.Unstaged,
        linkedEntityGroupId: null,
      },
    ]);

    const manager = dataSource.manager;
    const context = {
      session: {
        sessionId: session.sessionId,
        mode: SESSION_MODE.Designer,
        fileSystemId: 10,
        projectId: '1',
      },
      groupId: 'apply-group',
    };
    await new TypeOrmApplyChangesService(
      context,
      manager,
      new EditActionsQueryService(manager),
      new ApplyEditActionReducer(manager),
      new TypeOrmSessionRepository(manager),
    ).apply();

    expect(
      await manager.getRepository(UseCaseSchema).findOneBy({systemId: 100}),
    ).toEqual(expect.objectContaining({alias: 'committed'}));
    const gkvRows = await manager
      .getRepository(UsecaseGkvValuesSchema)
      .find({where: {usecaseSystemId: 100}});
    expect(gkvRows).toHaveLength(2);
    expect(gkvRows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          systemId: 1001,
          usecaseSystemId: 100,
          valueDefSystemId: 31,
        }),
        expect.objectContaining({
          systemId: 1002,
          usecaseSystemId: 100,
          valueDefSystemId: 32,
        }),
      ]),
    );
    expect(await editActions.find()).toEqual([
      expect.objectContaining({
        targetSystemId: 101,
        changeStatus: CHANGE_STATUS.Unstaged,
      }),
    ]);
    expect(await manager.getRepository(SessionCommitSchema).count()).toBe(0);
  });

  it('consumes a staged confirmation without a physical UPDATE or applying unstaged fields', async () => {
    const {dataSource, session} = await seedSession();
    const manager = dataSource.manager;
    const usecases = manager.getRepository(UseCaseSchema);
    await usecases.save({
      systemId: 100,
      fileSystemId: 10,
      aliasId: 1,
      alias: 'retained',
      type: USECASE_TYPE.Linked,
    });
    const before = await usecases.findOneByOrFail({systemId: 100});
    const editActions = manager.getRepository(EditActionSchema);
    await editActions.insert([
      {
        sessionId: session.sessionId,
        aggregateId: 100,
        targetSystemId: 100,
        targetTable: ENTITY_NAMES.UseCase,
        operation: CHANGE_OPERATION.Update,
        fieldPath: null,
        newValue: {
          referencedComponents: {
            sgSystemIds: [],
            dataLinkSystemIds: [],
            controlLinkSystemIds: [],
          },
        },
        source: SOURCE.Manual,
        changeStatus: CHANGE_STATUS.Staged,
        linkedEntityGroupId: null,
      },
      {
        sessionId: session.sessionId,
        aggregateId: 100,
        targetSystemId: 100,
        targetTable: ENTITY_NAMES.UseCase,
        operation: CHANGE_OPERATION.Update,
        fieldPath: 'type',
        newValue: {type: USECASE_TYPE.Island},
        source: SOURCE.Manual,
        changeStatus: CHANGE_STATUS.Unstaged,
        linkedEntityGroupId: null,
      },
    ]);
    const execute = jest.fn(async () => undefined);
    const applied = await new TypeOrmApplyChangesService(
      {
        session: {
          sessionId: session.sessionId,
          mode: SESSION_MODE.Designer,
          fileSystemId: 10,
          projectId: '1',
        },
        groupId: 'apply-group',
      },
      manager,
      new EditActionsQueryService(manager),
      new ApplyEditActionReducer(manager),
      new TypeOrmSessionRepository(manager),
      execute,
    ).apply();

    expect(applied).toBe(true);
    expect(execute).toHaveBeenCalledWith(manager, []);
    expect(await usecases.findOneByOrFail({systemId: 100})).toEqual(before);
    expect(await editActions.find()).toEqual([
      expect.objectContaining({
        fieldPath: 'type',
        changeStatus: CHANGE_STATUS.Unstaged,
      }),
    ]);
  });

  it('returns false for an empty staged selection and discard clears every status', async () => {
    const {dataSource, session} = await seedSession();
    const manager = dataSource.manager;
    const context = {
      session: {
        sessionId: session.sessionId,
        mode: SESSION_MODE.Designer,
        fileSystemId: 10,
        projectId: '1',
      },
      groupId: 'apply-group',
    };
    const sessionRepository = new TypeOrmSessionRepository(manager);
    const apply = new TypeOrmApplyChangesService(
      context,
      manager,
      new EditActionsQueryService(manager),
      new ApplyEditActionReducer(manager),
      sessionRepository,
    );
    await expect(apply.apply()).resolves.toBe(false);

    await manager.getRepository(EditActionSchema).insert({
      sessionId: session.sessionId,
      aggregateId: 100,
      targetSystemId: 100,
      targetTable: ENTITY_NAMES.UseCase,
      operation: CHANGE_OPERATION.Update,
      fieldPath: null,
      newValue: {alias: 'pending'},
      source: SOURCE.AutoRouting,
      changeStatus: CHANGE_STATUS.Unstaged,
      linkedEntityGroupId: null,
    });
    await new TypeOrmDiscardChangesService(
      context,
      sessionRepository,
    ).discard();

    expect(await manager.getRepository(EditActionSchema).count()).toBe(0);
  });

  it('deletes UseCase GKV rows through the parent cascade', async () => {
    const {dataSource, session} = await seedSession();
    const manager = dataSource.manager;
    await manager.getRepository(UseCaseSchema).save({
      systemId: 100,
      aliasId: 1,
      alias: 'committed',
      type: USECASE_TYPE.Linked,
      fileSystemId: 10,
    });
    await manager.getRepository(UsecaseGkvValuesSchema).save({
      systemId: 1001,
      usecaseSystemId: 100,
      valueDefSystemId: 31,
    });
    await manager.getRepository(EditActionSchema).insert({
      sessionId: session.sessionId,
      aggregateId: 100,
      targetSystemId: 100,
      targetTable: ENTITY_NAMES.UseCase,
      operation: CHANGE_OPERATION.Delete,
      fieldPath: null,
      newValue: {},
      source: SOURCE.Manual,
      changeStatus: CHANGE_STATUS.Staged,
      linkedEntityGroupId: null,
    });

    await new TypeOrmApplyChangesService(
      {
        session: {
          sessionId: session.sessionId,
          mode: SESSION_MODE.Designer,
          fileSystemId: 10,
          projectId: '1',
        },
        groupId: 'apply-group',
      },
      manager,
      new EditActionsQueryService(manager),
      new ApplyEditActionReducer(manager),
      new TypeOrmSessionRepository(manager),
    ).apply();

    expect(await manager.getRepository(UseCaseSchema).count()).toBe(0);
    expect(await manager.getRepository(UsecaseGkvValuesSchema).count()).toBe(0);
  });

  it('commits CkvSupportedParameter creates and deletes (REQ-POL-DB-03)', async () => {
    const {dataSource, session} = await seedSession();
    const manager = dataSource.manager;
    await dataSource.query(
      `INSERT INTO processor_definitions (system_id, processor_definition_id, name, file_system_id) VALUES (1, 1, 'proc', 10)`,
    );
    await dataSource.query(
      `INSERT INTO subgraphs (system_id, name, subgraph_id, is_imported, file_system_id) VALUES (400, 'sg', 1, 0, 10)`,
    );
    await dataSource.query(
      `INSERT INTO containers (system_id, container_id, file_system_id) VALUES (300, 1, 10)`,
    );
    await dataSource.query(
      `INSERT INTO spf_module_definitions (system_id, module_definition_id, name, stack_size, file_system_id, is_loaded_at_bootup, processor_system_id) VALUES (200, 1, 'def', 0, 10, 0, 1)`,
    );
    for (const [systemId, paramId] of [
      [201, 1],
      [202, 2],
    ]) {
      await dataSource.query(
        `INSERT INTO spf_module_parameter_definitions (system_id, param_id, name, max_size, pid_type, is_persistent, elements_structure, is_read_only, spf_module_definition_system_id) VALUES (?, ?, 'p', 64, 'TYPE_A', 1, '[]', 0, 200)`,
        [systemId, paramId],
      );
    }
    await dataSource.query(
      `INSERT INTO nodes (system_id, type, parent_id, file_system_id) VALUES (50, 'module', NULL, 10)`,
    );
    await dataSource.query(
      `INSERT INTO spf_modules (system_id, instance_id, alias, definition_system_id, container_system_id, subgraph_system_id, file_system_id) VALUES (50, 1, 'mod', 200, 300, 400, 10)`,
    );
    await dataSource.query(
      `INSERT INTO ckv_supported_parameter (system_id, spf_module_system_id, parameter_system_id) VALUES (60, 50, 201)`,
    );
    const staged = {
      sessionId: session.sessionId,
      aggregateId: 50,
      targetTable: ENTITY_NAMES.CkvSupportedParameter,
      source: SOURCE.Manual,
      changeStatus: CHANGE_STATUS.Staged,
      linkedEntityGroupId: null,
    };
    await manager.getRepository(EditActionSchema).insert([
      {
        ...staged,
        targetSystemId: 61,
        operation: CHANGE_OPERATION.Create,
        fieldPath: '$',
        newValue: {spfModuleSystemId: 50, parameterSystemId: 202},
      },
      {
        ...staged,
        targetSystemId: 60,
        operation: CHANGE_OPERATION.Delete,
        fieldPath: null,
        newValue: {},
      },
    ]);

    await new TypeOrmApplyChangesService(
      {
        session: {
          sessionId: session.sessionId,
          mode: SESSION_MODE.Designer,
          fileSystemId: 10,
          projectId: '1',
        },
        groupId: 'apply-group',
      },
      manager,
      new EditActionsQueryService(manager),
      new ApplyEditActionReducer(manager),
      new TypeOrmSessionRepository(manager),
    ).apply();

    expect(
      await dataSource.query(
        `SELECT system_id AS systemId, spf_module_system_id AS moduleId, parameter_system_id AS paramId FROM ckv_supported_parameter`,
      ),
    ).toEqual([{systemId: 61, moduleId: 50, paramId: 202}]);
  });
});

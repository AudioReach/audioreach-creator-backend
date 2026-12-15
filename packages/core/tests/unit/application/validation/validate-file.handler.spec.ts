/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {jest} from '@jest/globals';
import {ISSUE_CODE} from '../../../../src/shared/issues/operational-codes.js';
import {ValidateFileQueryHandler} from '../../../../src/application/validation/queries/validate-file.handler.js';
import {
  ValidateFileQuery,
  type ValidateFileResult,
} from '../../../../src/application/validation/queries/validate-file.query.js';
import type {QueryServices} from '../../../../src/application/ports/persistence/query-services/query-services.js';
import {
  RESULT_KIND,
  type Result,
} from '../../../../src/application/shared/result/result.js';
import {SpfModule} from '../../../../src/domain/entities/usecase-data/module/spf-module.js';
import {KvData} from '../../../../src/domain/entities/common/entities/kv-data.js';
import {VALIDATION_RULE_GROUP} from '../../../../src/domain/validation/validation-rule.js';
import {EMPTY_PREFERENCES} from '../../../../src/domain/validation/validation-preferences.js';
import {ResourceNotFoundException} from '../../../../src/application/shared/exceptions/resource-not-found.exception.js';
import type {Issue} from '../../../../src/application/issues/issue.js';
import {
  IssueCategory,
  IssueSeverity,
} from '../../../../src/shared/issues/index.js';
import {DataLink} from '../../../../src/domain/entities/usecase-data/links/data-link.js';
import {DATA_LINK_TYPE} from '../../../../src/domain/entities/usecase-data/links/data-link-type.js';
import {UseCase} from '../../../../src/domain/entities/usecase-data/usecase/usecase.js';
import {USECASE_TYPE} from '../../../../src/domain/entities/usecase-data/usecase/usecase-type.js';

const FILE_SYSTEM_ID = 5;

function makeMixedCkvModule(): SpfModule {
  const module = new SpfModule({
    systemId: 50,
    naturalId: 1,
    alias: 'mod-a',
    definitionSystemId: 200,
    containerSystemId: 300,
    subgraphSystemId: 400,
    fileSystemId: FILE_SYSTEM_ID,
    dataPorts: [],
    controlPorts: [],
  });
  module.addModuleCkv(
    new KvData({
      systemId: 10,
      valueDefinitionSystemIds: [],
      uiPersistence: null,
    }),
  );
  module.addModuleCkv(
    new KvData({
      systemId: 11,
      valueDefinitionSystemIds: [1001],
      uiPersistence: null,
    }),
  );
  return module;
}

function makeServices(
  options: {
    getFileId?: ReturnType<typeof jest.fn>;
    modules?: SpfModule[];
    storedIssues?: Issue[];
    dataLinks?: DataLink[];
    usecases?: UseCase[];
  } = {},
) {
  const {
    getFileId = jest.fn().mockResolvedValue(FILE_SYSTEM_ID),
    modules = [makeMixedCkvModule()],
    storedIssues = [],
    dataLinks = [],
    usecases = [],
  } = options;
  const services = {
    projectQueryService: {getFileIdByProjectId: getFileId},
    validationQueryService: {
      findModulesByFile: jest.fn().mockResolvedValue(modules),
      findUsecasesByFile: jest.fn().mockResolvedValue(usecases),
      findSubgraphsByFile: jest.fn().mockResolvedValue([]),
      findDataLinksByFile: jest.fn().mockResolvedValue(dataLinks),
      findControlLinksByFile: jest.fn().mockResolvedValue([]),
      findDefinitionsByFile: jest.fn().mockResolvedValue([]),
      findContainersByFile: jest.fn().mockResolvedValue([]),
      findContainerPropertyDefinitionsByFile: jest.fn().mockResolvedValue([]),
      getPreferences: jest.fn().mockResolvedValue(EMPTY_PREFERENCES),
      findStoredUploadIssues: jest.fn().mockResolvedValue(storedIssues),
    },
    nodeQueryService: {
      findSpfModuleIdentities: jest.fn().mockResolvedValue({
        entityType: 'SpfModule',
        items: [
          {
            entityType: 'SpfModule',
            systemId: 50,
            identity: {alias: 'mod-a', definitionName: 'MFC', naturalId: 1},
          },
        ],
        failed: [],
      }),
    },
    spfModuleQueryService: {
      findCkvIdentities: jest
        .fn()
        .mockResolvedValue({entityType: 'Ckv', items: [], failed: []}),
    },
    containerQueryService: {
      findContainerIdentities: jest
        .fn()
        .mockResolvedValue({entityType: 'Container', items: [], failed: []}),
    },
    dataLinkQueryService: {
      findDataLinkIdentities: jest
        .fn()
        .mockResolvedValue({entityType: 'DataLink', items: [], failed: []}),
    },
    controlLinkQueryService: {
      findControlLinkIdentities: jest
        .fn()
        .mockResolvedValue({entityType: 'ControlLink', items: [], failed: []}),
    },
    useCaseQueryService: {
      findUseCaseIdentities: jest
        .fn()
        .mockResolvedValue({entityType: 'UseCase', items: [], failed: []}),
    },
  } as unknown as QueryServices;
  return {services, getFileId};
}

function dataOf(result: Result<ValidateFileResult>): ValidateFileResult {
  if (result.kind === RESULT_KIND.Fail) {
    throw new Error('expected an ok result');
  }
  return result.data;
}

describe('ValidateFileQueryHandler', () => {
  it('resolves the file id from the numeric projectId and returns it', async () => {
    const {services, getFileId} = makeServices();
    const handler = new ValidateFileQueryHandler(services);

    const result = await handler.handle(
      new ValidateFileQuery('7', undefined, 'client-1'),
    );

    expect(getFileId).toHaveBeenCalledWith(7);
    expect(dataOf(result).fileSystemId).toBe(String(FILE_SYSTEM_ID));
  });

  it('defaults the group to SAVE_FILE and runs the SAVE_FILE rules', async () => {
    const {services} = makeServices();
    const handler = new ValidateFileQueryHandler(services);

    const result = await handler.handle(
      new ValidateFileQuery('7', undefined, 'client-1'),
    );

    const data = dataOf(result);
    expect(data.group).toBe(VALIDATION_RULE_GROUP.SaveFile);
    expect(result.issues?.map(i => i.code)).toContain(
      ISSUE_CODE.MODULE_ZERO_CKV_MIX,
    );
    expect(data.blockedSave).toBe(true);
    expect(data.summary.blocking).toBe(1);
    expect(Number.isNaN(Date.parse(data.runAt))).toBe(false);
  });

  it(`renders the ${ISSUE_CODE.MODULE_ZERO_CKV_MIX} message and fix option with the module name`, async () => {
    const {services} = makeServices();
    const handler = new ValidateFileQueryHandler(services);

    const result = await handler.handle(
      new ValidateFileQuery('7', undefined, 'client-1'),
    );

    const issue = result.issues?.find(
      i => i.code === ISSUE_CODE.MODULE_ZERO_CKV_MIX,
    );
    expect(issue?.message).toBe(
      "Module 'mod-a' (0x00000001) has a zero-key CKV entry alongside 1 " +
        'non-zero CKV entries.',
    );
    expect(issue?.impactedEntity?.displayName).toBe(
      "Module 'mod-a' (0x00000001)",
    );
    expect(issue?.fixOptions?.map(o => o.description)).toEqual([
      "Remove the zero-key CKV entry from Module 'mod-a' (0x00000001).",
    ]);
  });

  it('runs no rules for UPLOAD_FILE and returns only the stored issues', async () => {
    // The module's definition (200) is not loaded, so the ARC-MOD-001 stub
    // would report it if it still ran in the engine.
    const {services} = makeServices();
    const handler = new ValidateFileQueryHandler(services);

    const result = await handler.handle(
      new ValidateFileQuery('7', VALIDATION_RULE_GROUP.UploadFile, 'client-1'),
    );

    expect(dataOf(result).group).toBe(VALIDATION_RULE_GROUP.UploadFile);
    expect(result.issues).toBeUndefined();
    expect(dataOf(result).summary.total).toBe(0);
  });

  it('returns no issues and a zero summary for a clean file', async () => {
    const {services} = makeServices({modules: []});
    const handler = new ValidateFileQueryHandler(services);

    const result = await handler.handle(
      new ValidateFileQuery('7', undefined, 'client-1'),
    );

    expect(result.issues).toBeUndefined();
    expect(dataOf(result).blockedSave).toBe(false);
    expect(dataOf(result).summary.total).toBe(0);
  });

  it('adds the stored data-loss issues after the rule issues', async () => {
    const stored = {
      code: ISSUE_CODE.INSERT_FAILURE_SPF_MODULE,
      name: ISSUE_CODE.INSERT_FAILURE_SPF_MODULE,
      message: 'Module row was not inserted.',
      defaultSeverity: IssueSeverity.Warning,
      severity: IssueSeverity.Warning,
      category: IssueCategory.DataLoss,
      fixOptions: [],
      impactedEntity: {entityType: 'SpfModule', systemId: 77},
      impactedUsecases: [],
    } as unknown as Issue;
    const {services} = makeServices({modules: [], storedIssues: [stored]});
    const handler = new ValidateFileQueryHandler(services);

    const result = await handler.handle(
      new ValidateFileQuery('7', undefined, 'client-1'),
    );

    expect(result.issues).toEqual([stored]);
    expect(dataOf(result).summary.dataLoss).toBe(1);
    expect(dataOf(result).blockedSave).toBe(false);
  });

  it('UPLOAD_FILE reports only the stored upload issues (FR-REST-001)', async () => {
    const stored = {
      code: ISSUE_CODE.LINK_DATA_DUPLICATE,
      message: `${ISSUE_CODE.LINK_DATA_DUPLICATE} message`,
      severity: IssueSeverity.Error,
      category: IssueCategory.Blocking,
      relatedEntities: {},
      params: {
        uploadIssueKey: `${ISSUE_CODE.LINK_DATA_DUPLICATE}:0x1001:0x2->0x1002:0x1`,
      },
      fixOptions: [],
    } as unknown as Issue;
    const {services} = makeServices({storedIssues: [stored]});
    const handler = new ValidateFileQueryHandler(services);

    const result = await handler.handle(
      new ValidateFileQuery('7', VALIDATION_RULE_GROUP.UploadFile, 'client-1'),
    );

    expect(result.issues).toEqual([stored]);
    expect(dataOf(result).blockedSave).toBe(true);
    expect(dataOf(result).summary.blocking).toBe(1);
    expect(
      (
        services.validationQueryService as unknown as {
          findModulesByFile: jest.Mock;
        }
      ).findModulesByFile,
    ).not.toHaveBeenCalled();
  });

  it(`runs ${ISSUE_CODE.LINK_DANGLING_SAME_USECASE} on the file links and use cases`, async () => {
    const danglingLink = new DataLink({
      systemId: 70,
      sourceNodeSystemId: 50,
      destinationNodeSystemId: 51,
      sourcePortSystemId: 60,
      destinationPortSystemId: 61,
      linkType: DATA_LINK_TYPE.InterUsecase,
      sourceSubgraphSystemId: 400,
      destSubgraphSystemId: 401,
      fileSystemId: FILE_SYSTEM_ID,
    });
    const usecase = new UseCase({
      systemId: 500,
      fileSystemId: FILE_SYSTEM_ID,
      keyVector: {valueSystemIds: []},
      subgraphSystemIds: [400, 401],
      subgraphPairs: [],
      type: USECASE_TYPE.Linked,
    });
    const {services} = makeServices({
      modules: [],
      dataLinks: [danglingLink],
      usecases: [usecase],
    });
    const handler = new ValidateFileQueryHandler(services);

    const result = await handler.handle(
      new ValidateFileQuery('7', undefined, 'client-1'),
    );

    const issue = result.issues?.find(
      i => i.code === ISSUE_CODE.LINK_DANGLING_SAME_USECASE,
    );
    expect(issue).toBeDefined();
    expect(issue?.impactedEntity).toMatchObject({
      entityType: 'DataLink',
      systemId: 70,
    });
    expect(issue?.impactedUsecases?.map(uc => uc.systemId)).toEqual([500]);
    expect(dataOf(result).blockedSave).toBe(true);
  });

  it('propagates ResourceNotFoundException when the project has no file', async () => {
    const {services} = makeServices({
      getFileId: jest
        .fn()
        .mockRejectedValue(new ResourceNotFoundException('no file')),
    });
    const handler = new ValidateFileQueryHandler(services);

    await expect(
      handler.handle(new ValidateFileQuery('7', undefined, 'client-1')),
    ).rejects.toBeInstanceOf(ResourceNotFoundException);
  });
});

/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {afterEach, beforeEach, describe, expect, it, jest} from '@jest/globals';
import {ISSUE_CODE} from '../../../../../src/shared/issues/operational-codes.js';
import {UploadFileHandler} from '../../../../../src/application/file-operations/upload-file/upload-file.handler.js';
import type {UploadFileCommand} from '../../../../../src/application/file-operations/upload-file/upload-file.command.js';
import {UploadFileOrchestrator} from '../../../../../src/application/file-operations/upload-file/services/upload-file-orchestrator.js';
import {IssueRenderer} from '../../../../../src/application/issues/issue-renderer.js';
import type {Issue} from '../../../../../src/application/issues/issue.js';
import type {IssueFact} from '../../../../../src/domain/issues/issue-fact.js';
import {Result} from '../../../../../src/application/shared/result/result.js';
import type {UnitOfWork} from '../../../../../src/application/ports/persistence/unit-of-work.js';
import {FILE_OPEN_STATUS} from '../../../../../src/domain/entities/usecase-data/project/arc-db-file.js';
import {
  IssueCategory,
  IssueSeverity,
} from '../../../../../src/shared/issues/severity.js';
import {insertFailureFact} from '../../../../../src/domain/validation/insert-failures/insert-failure-fact.js';
import {ENTITY_TYPE} from '../../../../../src/shared/entity-type.js';
import {INSERT_FAILURE_REASON} from '../../../../../src/application/ports/persistence/repositories/bulk-import/bulk-insert-result-types.js';
import {INSERT_FAILURE_OUTCOME} from '../../../../../src/domain/validation/insert-failures/insert-failure-reason.js';

const FILE_SYSTEM_ID = 7;

function renderedIssue(
  code: string,
  category: string,
  severity: string,
  uploadIssueKey: string,
): Issue {
  return {
    code,
    severity,
    category,
    message: `${code} message`,
    relatedEntities: {},
    params: {uploadIssueKey},
    fixOptions: [],
  } as unknown as Issue;
}

const ERROR_ISSUE = renderedIssue(
  ISSUE_CODE.LINK_DATA_DUPLICATE,
  IssueCategory.Blocking,
  IssueSeverity.Error,
  `${ISSUE_CODE.LINK_DATA_DUPLICATE}:0x1001:0x2->0x1002:0x1`,
);
const DATA_LOSS_ISSUE = renderedIssue(
  ISSUE_CODE.INSERT_FAILURE_SPF_MODULE,
  IssueCategory.DataLoss,
  IssueSeverity.Fatal,
  `${ISSUE_CODE.INSERT_FAILURE_SPF_MODULE}:0x00004001`,
);
const FACTS = [
  {code: ISSUE_CODE.LINK_DATA_DUPLICATE},
] as unknown as IssueFact[];

describe('UploadFileHandler — stored upload issues', () => {
  let projectRepo: {
    createOfflineProject: jest.Mock;
    updateFileStatus: jest.Mock;
    updateFileHeader: jest.Mock;
    updateFileUiMetadataExtras: jest.Mock;
    deleteProject: jest.Mock;
  };
  let uow: UnitOfWork;
  const command = {
    acdb: {name: 'demo.acdb', path: '/tmp/demo.acdb'},
    awsp: {name: 'demo.awsp', path: '/tmp/demo.awsp'},
  } as unknown as UploadFileCommand;

  function mockUpload(uploadIssueFacts: IssueFact[]): void {
    jest
      .spyOn(UploadFileOrchestrator.prototype, 'orchestrate')
      .mockResolvedValue({
        success: uploadIssueFacts.length === 0,
        issues: [],
        uploadIssueFacts,
        headerData: undefined,
        uiSwitchesJson: undefined,
        uiSrsMetadataJson: undefined,
      } as never);
  }

  function newHandler(): UploadFileHandler {
    return new UploadFileHandler(uow, {} as never, {} as never, {} as never);
  }

  beforeEach(() => {
    projectRepo = {
      createOfflineProject: jest.fn().mockResolvedValue(
        Result.ok({
          project: {systemId: 1, name: 'demo', description: 'd'},
          file: {systemId: FILE_SYSTEM_ID},
        } as never) as never,
      ),
      updateFileStatus: jest.fn().mockResolvedValue(undefined as never),
      updateFileHeader: jest.fn().mockResolvedValue(undefined as never),
      updateFileUiMetadataExtras: jest
        .fn()
        .mockResolvedValue(undefined as never),
      deleteProject: jest.fn().mockResolvedValue(undefined as never),
    };
    uow = {
      startTransaction: jest.fn().mockResolvedValue(undefined as never),
      commit: jest.fn().mockResolvedValue(undefined as never),
      rollback: jest.fn().mockResolvedValue(undefined as never),
      isInTransaction: jest.fn().mockReturnValue(false),
      getProjectRepository: jest.fn().mockReturnValue(projectRepo),
    } as unknown as UnitOfWork;
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('renders the upload issue facts without reads and stores the rendered issues with READY', async () => {
    mockUpload(FACTS);
    const render = jest
      .spyOn(IssueRenderer, 'renderWithoutReads')
      .mockReturnValue([ERROR_ISSUE] as never);

    const result = await newHandler().handle(command);

    expect(render).toHaveBeenCalledWith(FACTS);
    expect(projectRepo.updateFileStatus).toHaveBeenCalledWith(
      FILE_SYSTEM_ID,
      FILE_OPEN_STATUS.Ready,
      [ERROR_ISSUE],
    );
    expect(result.openStatus).toBe(FILE_OPEN_STATUS.Ready);
    expect(result.issues).toEqual([ERROR_ISSUE]);
  });

  it('sets PENDING_DATA_LOSS_ACK when a rendered issue is DATA_LOSS', async () => {
    mockUpload(FACTS);
    jest
      .spyOn(IssueRenderer, 'renderWithoutReads')
      .mockReturnValue([ERROR_ISSUE, DATA_LOSS_ISSUE] as never);

    const result = await newHandler().handle(command);

    expect(projectRepo.updateFileStatus).toHaveBeenCalledWith(
      FILE_SYSTEM_ID,
      FILE_OPEN_STATUS.PendingDataLossAck,
      [ERROR_ISSUE, DATA_LOSS_ISSUE],
    );
    expect(result.openStatus).toBe(FILE_OPEN_STATUS.PendingDataLossAck);
  });

  it('stores nothing and sets READY when the upload found no issues', async () => {
    mockUpload([]);

    const result = await newHandler().handle(command);

    expect(projectRepo.updateFileStatus).toHaveBeenCalledWith(
      FILE_SYSTEM_ID,
      FILE_OPEN_STATUS.Ready,
      [],
    );
    expect(result.issues).toBeUndefined();
  });

  it('stores a refused row as a rendered DATA_LOSS issue and sets PENDING_DATA_LOSS_ACK', async () => {
    mockUpload([
      insertFailureFact(
        ENTITY_TYPE.ProcessorDefinition,
        {
          systemId: 0x4001,
          reason: INSERT_FAILURE_REASON.DUPLICATE,
          outcome: INSERT_FAILURE_OUTCOME.NOT_LOADED,
        },
        {name: 'ADSP', naturalId: 2},
      ),
    ]);

    const result = await newHandler().handle(command);

    const [, status, stored] = projectRepo.updateFileStatus.mock.calls[0] as [
      number,
      string,
      Issue[],
    ];
    expect(status).toBe(FILE_OPEN_STATUS.PendingDataLossAck);
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({
      code: ISSUE_CODE.INSERT_FAILURE_PROCESSOR_DEFINITION,
      severity: IssueSeverity.Fatal,
      category: IssueCategory.DataLoss,
      message:
        "Processor 'ADSP' (0x00000002) was not loaded: it has a duplicate entry.",
      params: {
        reason: INSERT_FAILURE_REASON.DUPLICATE,
        outcome: INSERT_FAILURE_OUTCOME.NOT_LOADED,
        uploadIssueKey: `${ISSUE_CODE.INSERT_FAILURE_PROCESSOR_DEFINITION}:0x00004001`,
      },
    });
    expect(result.issues).toEqual(stored);
  });
});

/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {
  FILE_OPEN_STATUS,
  ISSUE_CODE,
  IssueCategory,
  IssueSeverity,
  RESULT_KIND,
  type Issue,
} from '@arc/core';
import {
  ArcDbFileSchema,
  type ArcDbFileRow,
} from '../../../src/persistence-typeorm-sqllite/entity-schema/project-data/arc-db-file.schema.js';
import {TypeOrmProjectRepository} from '../../../src/persistence-typeorm-sqllite/repositories/project/typeorm-project.repository.js';
import {TypeOrmValidationQueryRepository} from '../../../src/persistence-typeorm-sqllite/repositories/validation/typeorm-validation-query.repository.js';
import {
  setupIntegrationTest,
  teardownIntegrationTest,
  setupEachTest,
  getTestDataSource,
  createTestTransaction,
  commitTestTransaction,
  rollbackTestTransaction,
} from '../helpers/test-database-setup.js';

/** A rendered issue as the upload stores it; the repository does not depend on the code. */
function storedIssue(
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

const DATA_LOSS_ISSUE = storedIssue(
  ISSUE_CODE.INSERT_FAILURE_SPF_MODULE,
  IssueCategory.DataLoss,
  IssueSeverity.Fatal,
  `${ISSUE_CODE.INSERT_FAILURE_SPF_MODULE}:0x00004001`,
);
const ERROR_ISSUE = storedIssue(
  ISSUE_CODE.LINK_DATA_DUPLICATE,
  IssueCategory.Blocking,
  IssueSeverity.Error,
  `${ISSUE_CODE.LINK_DATA_DUPLICATE}:0x1001:0x2->0x1002:0x1`,
);

async function createFile(repo: TypeOrmProjectRepository): Promise<number> {
  const result = await repo.createOfflineProject('p', 'd', {
    description: 'upload',
    metadata: 'upload',
    fileName: 'demo',
    isTarget: true,
    openStatus: FILE_OPEN_STATUS.Loading,
    uploadIssues: [],
  });
  if (result.kind === RESULT_KIND.Fail)
    throw new Error('project creation failed');
  return result.data.file.systemId;
}

async function readFileRow(fileSystemId: number): Promise<ArcDbFileRow> {
  return getTestDataSource()
    .getRepository<ArcDbFileRow>(ArcDbFileSchema)
    .findOneByOrFail({systemId: fileSystemId});
}

describe('TypeOrmProjectRepository', () => {
  beforeAll(async () => {
    await setupIntegrationTest();
  });

  afterAll(async () => {
    await teardownIntegrationTest();
  });

  beforeEach(async () => {
    await setupEachTest();
  });

  describe('createOfflineProject', () => {
    it('returns success with project and file carrying auto-generated systemIds', async () => {
      const queryRunner = await createTestTransaction();
      try {
        const repo = new TypeOrmProjectRepository(queryRunner.manager);

        const result = await repo.createOfflineProject(
          'TestProject',
          'A test project',
          {
            description: 'ACDB: test.acdb, AWSP: test.awsp',
            metadata: 'upload',
            fileName: 'test.acdb',
            isTarget: true,
            openStatus: FILE_OPEN_STATUS.Loading,
            uploadIssues: [],
          },
        );

        expect(result.kind).toBe(RESULT_KIND.Ok);
        if (result.kind !== RESULT_KIND.Ok) return;

        expect(result.data.project.systemId).toBeGreaterThan(0);
        expect(result.data.project.name).toBe('TestProject');
        expect(result.data.project.description).toBe('A test project');

        expect(result.data.file.systemId).toBeGreaterThan(0);
        expect(result.data.file.fileName).toBe('test.acdb');
        expect(result.data.file.openStatus).toBe(FILE_OPEN_STATUS.Loading);
        expect(result.data.file.uploadIssues).toHaveLength(0);

        await commitTestTransaction(queryRunner);
      } catch (e) {
        await rollbackTestTransaction(queryRunner);
        throw e;
      }
    });

    it('returns failResult when project name is duplicated', async () => {
      const qr1 = await createTestTransaction();
      const repo1 = new TypeOrmProjectRepository(qr1.manager);
      const first = await repo1.createOfflineProject('DuplicateName', 'First', {
        description: 'desc',
        metadata: '{}',
        fileName: 'first.acdb',
        isTarget: true,
        openStatus: FILE_OPEN_STATUS.Loading,
        uploadIssues: [],
      });
      expect(first.kind).toBe(RESULT_KIND.Ok);
      await commitTestTransaction(qr1);

      const qr2 = await createTestTransaction();
      try {
        const repo2 = new TypeOrmProjectRepository(qr2.manager);
        const result = await repo2.createOfflineProject(
          'DuplicateName',
          'Second',
          {
            description: 'desc',
            metadata: '{}',
            fileName: 'second.acdb',
            isTarget: true,
            openStatus: FILE_OPEN_STATUS.Loading,
            uploadIssues: [],
          },
        );

        expect(result.kind).toBe(RESULT_KIND.Fail);
        if (result.kind !== RESULT_KIND.Fail) return;
        expect(result.issues).toHaveLength(1);
        expect(result.issues[0].code).toBe('DB_QUERY_FAILED');
        expect(result.issues[0].message).toBeTruthy();
      } finally {
        await rollbackTestTransaction(qr2);
      }
    });
  });

  describe('updateFileStatus', () => {
    it('updates open_status to READY and clears upload_issues', async () => {
      const qr = await createTestTransaction();
      const repo = new TypeOrmProjectRepository(qr.manager);
      const createResult = await repo.createOfflineProject(
        'StatusProject',
        'desc',
        {
          description: 'desc',
          metadata: '{}',
          fileName: 'status.acdb',
          isTarget: true,
          openStatus: FILE_OPEN_STATUS.Loading,
          uploadIssues: [],
        },
      );
      expect(createResult.kind).toBe(RESULT_KIND.Ok);
      if (createResult.kind !== RESULT_KIND.Ok) return;
      const fileSystemId = createResult.data.file.systemId;

      await repo.updateFileStatus(fileSystemId, FILE_OPEN_STATUS.Ready, []);
      await commitTestTransaction(qr);

      const dataSource = getTestDataSource();
      const rows: Pick<ArcDbFileRow, 'openStatus' | 'uploadIssues'>[] =
        await dataSource
          .getRepository<ArcDbFileRow>(ArcDbFileSchema)
          .find({select: ['openStatus', 'uploadIssues']});
      expect(rows[0].openStatus).toBe(FILE_OPEN_STATUS.Ready);
      expect(rows[0].uploadIssues).toBeNull();
    });

    it('stores serialised Issue[] and sets PENDING_DATA_LOSS_ACK status', async () => {
      const qr = await createTestTransaction();
      const repo = new TypeOrmProjectRepository(qr.manager);
      const createResult = await repo.createOfflineProject(
        'DataLossProject',
        'desc',
        {
          description: 'desc',
          metadata: '{}',
          fileName: 'dataloss.acdb',
          isTarget: true,
          openStatus: FILE_OPEN_STATUS.Loading,
          uploadIssues: [],
        },
      );
      expect(createResult.kind).toBe(RESULT_KIND.Ok);
      if (createResult.kind !== RESULT_KIND.Ok) return;
      const fileSystemId = createResult.data.file.systemId;

      await repo.updateFileStatus(
        fileSystemId,
        FILE_OPEN_STATUS.PendingDataLossAck,
        [DATA_LOSS_ISSUE],
      );
      await commitTestTransaction(qr);

      const dataSource = getTestDataSource();
      const rows: Pick<ArcDbFileRow, 'openStatus' | 'uploadIssues'>[] =
        await dataSource
          .getRepository<ArcDbFileRow>(ArcDbFileSchema)
          .find({select: ['openStatus', 'uploadIssues']});
      expect(rows[0].openStatus).toBe(FILE_OPEN_STATUS.PendingDataLossAck);
      const parsed = JSON.parse(rows[0].uploadIssues!) as Issue[];
      expect(parsed).toEqual([DATA_LOSS_ISSUE]);
    });
  });

  describe('deleteProject', () => {
    it('deletes the project and cascades to its file', async () => {
      const qr = await createTestTransaction();
      const repo = new TypeOrmProjectRepository(qr.manager);
      const createResult = await repo.createOfflineProject('ToDelete', 'desc', {
        description: 'desc',
        metadata: '{}',
        fileName: 'delete.acdb',
        isTarget: true,
        openStatus: FILE_OPEN_STATUS.Loading,
        uploadIssues: [],
      });
      expect(createResult.kind).toBe(RESULT_KIND.Ok);
      if (createResult.kind !== RESULT_KIND.Ok) return;
      const projectSystemId = createResult.data.project.systemId;

      await repo.deleteProject(projectSystemId);
      await commitTestTransaction(qr);

      const dataSource = getTestDataSource();
      const projects: unknown[] = await dataSource.query(
        'SELECT * FROM projects',
      );
      const files: unknown[] = await dataSource.query('SELECT * FROM files');
      expect(projects).toHaveLength(0);
      expect(files).toHaveLength(0);
    });
  });

  describe('updateFileHeader', () => {
    it('updates all ACDB header fields when provided', async () => {
      const qr = await createTestTransaction();
      const repo = new TypeOrmProjectRepository(qr.manager);
      const createResult = await repo.createOfflineProject(
        'HeaderProject',
        'desc',
        {
          description: 'desc',
          metadata: '{}',
          fileName: 'header.acdb',
          isTarget: true,
          openStatus: FILE_OPEN_STATUS.Loading,
          uploadIssues: [],
        },
      );
      expect(createResult.kind).toBe(RESULT_KIND.Ok);
      if (createResult.kind !== RESULT_KIND.Ok) return;
      const fileSystemId = createResult.data.file.systemId;

      await repo.updateFileHeader(fileSystemId, {
        headerVersion: 1,
        acdbVersionMajor: 2,
        acdbVersionMinor: 3,
        acdbVersionRevision: 4,
        acdbVersionCplInfo: 5,
        codecInfos: 'codec1,codec2',
        modifiedDate: 1234567890,
        oemInfo: 'OEM Data',
      });
      await commitTestTransaction(qr);

      const dataSource = getTestDataSource();
      const rows: Pick<
        ArcDbFileRow,
        | 'headerVersion'
        | 'acdbVersionMajor'
        | 'acdbVersionMinor'
        | 'acdbVersionRevision'
        | 'acdbVersionCplInfo'
        | 'codecInfos'
        | 'modifiedDate'
        | 'oemInfo'
      >[] = await dataSource.getRepository<ArcDbFileRow>(ArcDbFileSchema).find({
        select: [
          'headerVersion',
          'acdbVersionMajor',
          'acdbVersionMinor',
          'acdbVersionRevision',
          'acdbVersionCplInfo',
          'codecInfos',
          'modifiedDate',
          'oemInfo',
        ],
      });

      expect(rows[0].headerVersion).toBe(1);
      expect(rows[0].acdbVersionMajor).toBe(2);
      expect(rows[0].acdbVersionMinor).toBe(3);
      expect(rows[0].acdbVersionRevision).toBe(4);
      expect(rows[0].acdbVersionCplInfo).toBe(5);
      expect(rows[0].codecInfos).toBe('codec1,codec2');
      expect(rows[0].modifiedDate).toBe(1234567890);
      expect(rows[0].oemInfo).toBe('OEM Data');
    });

    it('updates header fields with specific values', async () => {
      const qr = await createTestTransaction();
      const repo = new TypeOrmProjectRepository(qr.manager);
      const createResult = await repo.createOfflineProject(
        'PartialHeaderProject',
        'desc',
        {
          description: 'desc',
          metadata: '{}',
          fileName: 'partial.acdb',
          isTarget: true,
          openStatus: FILE_OPEN_STATUS.Loading,
          uploadIssues: [],
        },
      );
      expect(createResult.kind).toBe(RESULT_KIND.Ok);
      if (createResult.kind !== RESULT_KIND.Ok) return;
      const fileSystemId = createResult.data.file.systemId;

      await repo.updateFileHeader(fileSystemId, {
        headerVersion: 1,
        acdbVersionMajor: 10,
        acdbVersionMinor: 20,
        acdbVersionRevision: 30,
        acdbVersionCplInfo: 40,
        codecInfos: '[]',
        modifiedDate: 1234567890,
        oemInfo: 'Partial OEM',
      });
      await commitTestTransaction(qr);

      const dataSource = getTestDataSource();
      const rows: Pick<
        ArcDbFileRow,
        | 'headerVersion'
        | 'acdbVersionMajor'
        | 'acdbVersionMinor'
        | 'acdbVersionRevision'
        | 'acdbVersionCplInfo'
        | 'codecInfos'
        | 'modifiedDate'
        | 'oemInfo'
      >[] = await dataSource.getRepository<ArcDbFileRow>(ArcDbFileSchema).find({
        select: [
          'headerVersion',
          'acdbVersionMajor',
          'acdbVersionMinor',
          'acdbVersionRevision',
          'acdbVersionCplInfo',
          'codecInfos',
          'modifiedDate',
          'oemInfo',
        ],
      });

      expect(rows[0].headerVersion).toBe(1);
      expect(rows[0].acdbVersionMajor).toBe(10);
      expect(rows[0].acdbVersionMinor).toBe(20);
      expect(rows[0].acdbVersionRevision).toBe(30);
      expect(rows[0].acdbVersionCplInfo).toBe(40);
      expect(rows[0].codecInfos).toBe('[]');
      expect(rows[0].modifiedDate).toBe(1234567890);
      expect(rows[0].oemInfo).toBe('Partial OEM');
    });

    it('can update header fields multiple times', async () => {
      const qr = await createTestTransaction();
      const repo = new TypeOrmProjectRepository(qr.manager);
      const createResult = await repo.createOfflineProject(
        'MultiUpdateProject',
        'desc',
        {
          description: 'desc',
          metadata: '{}',
          fileName: 'multiupdate.acdb',
          isTarget: true,
          openStatus: FILE_OPEN_STATUS.Loading,
          uploadIssues: [],
        },
      );
      expect(createResult.kind).toBe(RESULT_KIND.Ok);
      if (createResult.kind !== RESULT_KIND.Ok) return;
      const fileSystemId = createResult.data.file.systemId;

      // First update
      await repo.updateFileHeader(fileSystemId, {
        headerVersion: 1,
        acdbVersionMajor: 1,
        acdbVersionMinor: 0,
        acdbVersionRevision: 0,
        acdbVersionCplInfo: 0,
        codecInfos: '[]',
        modifiedDate: 1000000000,
        oemInfo: 'First OEM',
      });

      // Second update
      await repo.updateFileHeader(fileSystemId, {
        headerVersion: 2,
        acdbVersionMajor: 2,
        acdbVersionMinor: 5,
        acdbVersionRevision: 10,
        acdbVersionCplInfo: 15,
        codecInfos: '[{"id":1}]',
        modifiedDate: 2000000000,
        oemInfo: 'Second OEM',
      });

      await commitTestTransaction(qr);

      const dataSource = getTestDataSource();
      const rows: Pick<
        ArcDbFileRow,
        'acdbVersionMajor' | 'acdbVersionMinor' | 'oemInfo'
      >[] = await dataSource.getRepository<ArcDbFileRow>(ArcDbFileSchema).find({
        select: ['acdbVersionMajor', 'acdbVersionMinor', 'oemInfo'],
      });

      expect(rows[0].acdbVersionMajor).toBe(2);
      expect(rows[0].acdbVersionMinor).toBe(5);
      expect(rows[0].oemInfo).toBe('Second OEM');
    });
  });
  describe('stored upload issues', () => {
    it('saves a mix of DATA_LOSS and ERROR issues and reads them back unchanged', async () => {
      const dataSource = getTestDataSource();
      const repo = new TypeOrmProjectRepository(dataSource.manager);
      const fileSystemId = await createFile(repo);

      await repo.updateFileStatus(
        fileSystemId,
        FILE_OPEN_STATUS.PendingDataLossAck,
        [DATA_LOSS_ISSUE, ERROR_ISSUE],
      );

      const stored = await new TypeOrmValidationQueryRepository(
        dataSource,
      ).findStoredUploadIssues(fileSystemId);
      expect(stored).toEqual([DATA_LOSS_ISSUE, ERROR_ISSUE]);
      expect((await readFileRow(fileSystemId)).openStatus).toBe(
        FILE_OPEN_STATUS.PendingDataLossAck,
      );
    });

    it('writes null for an empty list and reads it back as no issues', async () => {
      const dataSource = getTestDataSource();
      const repo = new TypeOrmProjectRepository(dataSource.manager);
      const fileSystemId = await createFile(repo);

      await repo.updateFileStatus(fileSystemId, FILE_OPEN_STATUS.Ready, []);

      expect((await readFileRow(fileSystemId)).uploadIssues).toBeNull();
      expect(
        await new TypeOrmValidationQueryRepository(
          dataSource,
        ).findStoredUploadIssues(fileSystemId),
      ).toEqual([]);
    });
  });

  describe('removeUploadIssue', () => {
    const SECOND_ERROR_ISSUE = storedIssue(
      ISSUE_CODE.LINK_DATA_DUPLICATE,
      IssueCategory.Blocking,
      IssueSeverity.Error,
      `${ISSUE_CODE.LINK_DATA_DUPLICATE}:0x1003:0x2->0x1004:0x1`,
    );

    async function fileWith(issues: Issue[]): Promise<{
      repo: TypeOrmProjectRepository;
      fileSystemId: number;
    }> {
      const repo = new TypeOrmProjectRepository(getTestDataSource().manager);
      const fileSystemId = await createFile(repo);
      const hasDataLoss = issues.some(
        issue => issue.category === IssueCategory.DataLoss,
      );
      await repo.updateFileStatus(
        fileSystemId,
        hasDataLoss
          ? FILE_OPEN_STATUS.PendingDataLossAck
          : FILE_OPEN_STATUS.Ready,
        issues,
      );
      return {repo, fileSystemId};
    }

    async function storedOf(fileSystemId: number): Promise<Issue[]> {
      return new TypeOrmValidationQueryRepository(
        getTestDataSource(),
      ).findStoredUploadIssues(fileSystemId);
    }

    it('removes only the issue with the matching key, even when another issue has the same code', async () => {
      const {repo, fileSystemId} = await fileWith([
        ERROR_ISSUE,
        SECOND_ERROR_ISSUE,
      ]);

      await repo.removeUploadIssue(
        fileSystemId,
        `${ISSUE_CODE.LINK_DATA_DUPLICATE}:0x1001:0x2->0x1002:0x1`,
      );

      expect(await storedOf(fileSystemId)).toEqual([SECOND_ERROR_ISSUE]);
    });

    it('writes null when the last issue is removed', async () => {
      const {repo, fileSystemId} = await fileWith([ERROR_ISSUE]);

      await repo.removeUploadIssue(
        fileSystemId,
        `${ISSUE_CODE.LINK_DATA_DUPLICATE}:0x1001:0x2->0x1002:0x1`,
      );

      expect((await readFileRow(fileSystemId)).uploadIssues).toBeNull();
      expect((await readFileRow(fileSystemId)).openStatus).toBe(
        FILE_OPEN_STATUS.Ready,
      );
    });

    it('sets READY when the last DATA_LOSS issue is removed and other issues remain', async () => {
      const {repo, fileSystemId} = await fileWith([
        DATA_LOSS_ISSUE,
        ERROR_ISSUE,
      ]);

      await repo.removeUploadIssue(
        fileSystemId,
        `${ISSUE_CODE.INSERT_FAILURE_SPF_MODULE}:0x00004001`,
      );

      expect(await storedOf(fileSystemId)).toEqual([ERROR_ISSUE]);
      expect((await readFileRow(fileSystemId)).openStatus).toBe(
        FILE_OPEN_STATUS.Ready,
      );
    });

    it('keeps PENDING_DATA_LOSS_ACK while another DATA_LOSS issue remains', async () => {
      const OTHER_DATA_LOSS = storedIssue(
        ISSUE_CODE.INSERT_FAILURE_SPF_MODULE,
        IssueCategory.DataLoss,
        IssueSeverity.Fatal,
        `${ISSUE_CODE.INSERT_FAILURE_SPF_MODULE}:0x00004002`,
      );
      const {repo, fileSystemId} = await fileWith([
        DATA_LOSS_ISSUE,
        OTHER_DATA_LOSS,
      ]);

      await repo.removeUploadIssue(
        fileSystemId,
        `${ISSUE_CODE.INSERT_FAILURE_SPF_MODULE}:0x00004001`,
      );

      expect(await storedOf(fileSystemId)).toEqual([OTHER_DATA_LOSS]);
      expect((await readFileRow(fileSystemId)).openStatus).toBe(
        FILE_OPEN_STATUS.PendingDataLossAck,
      );
    });

    it('changes nothing for a key that no stored issue has', async () => {
      const {repo, fileSystemId} = await fileWith([DATA_LOSS_ISSUE]);

      await repo.removeUploadIssue(
        fileSystemId,
        `${ISSUE_CODE.LINK_DATA_DUPLICATE}:0x9999:0x1->0x9998:0x1`,
      );

      expect(await storedOf(fileSystemId)).toEqual([DATA_LOSS_ISSUE]);
      expect((await readFileRow(fileSystemId)).openStatus).toBe(
        FILE_OPEN_STATUS.PendingDataLossAck,
      );
    });
  });
});

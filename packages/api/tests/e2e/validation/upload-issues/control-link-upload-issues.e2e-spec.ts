/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {INestApplication} from '@nestjs/common';
import {ISSUE_CODE} from '@arc/core';
import {setupE2ETest, teardownE2ETest} from '../../helpers/e2e-test-setup.js';
import {repeatInternalControlLink} from '../../helpers/acdb-patch.helper.js';
import {
  type UploadIssueApi,
  type WireFixOption,
  type WireIssue,
  controlLinkIssueKey,
  controlLinkRows,
  describeInProcess,
  fixOptionWithId,
  issueWithKey,
  readFileRow,
  uploadIssueApi,
  uploadIssueKeys,
  uploadPatchedFixture,
} from '../../helpers/upload-issues.helper.js';

describeInProcess(
  `${ISSUE_CODE.LINK_CONTROL_DUPLICATE} upload issues end to end`,
  () => {
    let app: INestApplication;
    let projectId: string;
    let fileSystemId: number;
    let api: UploadIssueApi;
    let responseIssues: WireIssue[];
    let key: string;
    let insertOnce: WireFixOption;

    beforeAll(async () => {
      const setup = await setupE2ETest();
      app = setup.app;
      const upload = await uploadPatchedFixture(
        setup.httpServer,
        setup.authToken,
        parsed => repeatInternalControlLink(parsed),
      );
      projectId = upload.projectId;
      responseIssues = upload.body.issues ?? [];
      fileSystemId = (await readFileRow(app, projectId)).fileSystemId;
      key = controlLinkIssueKey(
        ISSUE_CODE.LINK_CONTROL_DUPLICATE,
        upload.patched,
      );
      api = uploadIssueApi(setup.httpServer, setup.authToken, projectId);
    }, 350000);

    afterAll(async () => {
      await teardownE2ETest(app);
    });

    const rowsOfLink = () =>
      controlLinkRows(
        app,
        fileSystemId,
        insertOnce.commandPayload.nodeAPortSystemId,
        insertOnce.commandPayload.nodeBPortSystemId,
      );

    it(`returns one ${ISSUE_CODE.LINK_CONTROL_DUPLICATE} issue in the upload response`, () => {
      expect(
        responseIssues.filter(
          i => i.code === ISSUE_CODE.LINK_CONTROL_DUPLICATE,
        ),
      ).toHaveLength(1);
      const issue = issueWithKey(responseIssues, key)!;
      expect(issue).toBeDefined();
      expect(issue.severity).toBe('ERROR');
      expect(issue.category).toBe('BLOCKING');
      expect(issue.fixOptions!.map(o => o.id)).toEqual(['insert-link-once']);
      insertOnce = fixOptionWithId(issue, 'insert-link-once');
      expect(insertOnce.kind).toBe('INSERT_ONCE');
      expect(insertOnce.commandType).toBe('CreateControlLinkCommand');
    });

    it('stores the issue, keeps the project READY and holds the link back from control_links', async () => {
      const row = await readFileRow(app, projectId);

      expect(row.openStatus).toBe('READY');
      expect(uploadIssueKeys(row.uploadIssues)).toContain(key);
      expect(await rowsOfLink()).toHaveLength(0);
    });

    it.each(['SAVE_FILE', 'UPLOAD_FILE'] as const)(
      'POST /validate (%s) returns the stored issue with blockedSave: true',
      async group => {
        const res = await api.validate(group);

        expect(res.status).toBe(200);
        expect(res.body.data.blockedSave).toBe(true);
        expect(issueWithKey(res.body.issues, key)).toBeDefined();
      },
    );

    it('POST /upload-issues/fix removes the issue and writes the link at once — no external session', async () => {
      const res = await api.fix(key, 'insert-link-once');
      expect(res.status).toBe(200);

      const validate = await api.validate('SAVE_FILE');
      expect(validate.status).toBe(200);
      expect(issueWithKey(validate.body.issues, key)).toBeUndefined();
      expect(
        issueWithKey((await readFileRow(app, projectId)).uploadIssues, key),
      ).toBeUndefined();

      expect(await rowsOfLink()).toEqual([
        {
          linkType: insertOnce.commandPayload.linkType,
          heapId: Number(insertOnce.commandPayload.heapId),
        },
      ]);
      expect((await readFileRow(app, projectId)).openStatus).toBe('READY');
    });
  },
);

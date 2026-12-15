/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {INestApplication} from '@nestjs/common';
import {ISSUE_CODE} from '@arc/core';
import {setupE2ETest, teardownE2ETest} from '../../helpers/e2e-test-setup.js';
import {
  UNKNOWN_DEFINITION_MODULE,
  addControlLinkToMissingModule,
  addDataLinkFromMissingModule,
  addModuleWithUnknownDefinition,
} from '../../helpers/acdb-patch.helper.js';
import {
  type UploadIssueApi,
  type WireIssue,
  controlLinkIssueKey,
  dataLinkIssueKey,
  describeInProcess,
  hexId,
  issueWithKey,
  moduleIssueKey,
  readFileRow,
  uploadIssueApi,
  uploadIssueKeys,
  uploadPatchedFixture,
} from '../../helpers/upload-issues.helper.js';

describeInProcess(
  `${ISSUE_CODE.MOD_DEFINITION_NOT_FOUND}, ${ISSUE_CODE.LINK_DATA_ENDPOINT_NOT_FOUND}, ${ISSUE_CODE.LINK_CONTROL_ENDPOINT_NOT_FOUND} upload issues end to end`,
  () => {
    let app: INestApplication;
    let projectId: string;
    let api: UploadIssueApi;
    let responseIssues: WireIssue[];
    let keys: {module: string; dataLink: string; controlLink: string};

    beforeAll(async () => {
      const setup = await setupE2ETest();
      app = setup.app;
      const upload = await uploadPatchedFixture(
        setup.httpServer,
        setup.authToken,
        parsed => {
          addModuleWithUnknownDefinition(parsed);
          return {
            dataLink: addDataLinkFromMissingModule(parsed),
            controlLink: addControlLinkToMissingModule(parsed),
          };
        },
      );
      projectId = upload.projectId;
      responseIssues = upload.body.issues ?? [];
      keys = {
        module: moduleIssueKey(
          ISSUE_CODE.MOD_DEFINITION_NOT_FOUND,
          UNKNOWN_DEFINITION_MODULE.instanceId,
        ),
        dataLink: dataLinkIssueKey(
          ISSUE_CODE.LINK_DATA_ENDPOINT_NOT_FOUND,
          upload.patched.dataLink,
        ),
        controlLink: controlLinkIssueKey(
          ISSUE_CODE.LINK_CONTROL_ENDPOINT_NOT_FOUND,
          upload.patched.controlLink,
        ),
      };
      api = uploadIssueApi(setup.httpServer, setup.authToken, projectId);
    }, 350000);

    afterAll(async () => {
      await teardownE2ETest(app);
    });

    const allKeys = (): string[] => [
      keys.module,
      keys.dataLink,
      keys.controlLink,
    ];

    it('returns each issue in the upload response with a resolve fix option', () => {
      for (const key of allKeys()) {
        const issue = issueWithKey(responseIssues, key);
        expect(issue).toBeDefined();
        expect(issue!.code).toBe(key.slice(0, key.indexOf(':')));
        expect(issue!.severity).toBe('ERROR');
        expect(issue!.category).toBe('BLOCKING');
        expect(issue!.fixOptions).toHaveLength(1);
        expect(issue!.fixOptions![0]).toMatchObject({
          id: 'resolve-upload-issue',
          kind: 'RESOLVE',
          commandType: 'ResolveUploadIssueCommand',
          commandPayload: {uploadIssueKey: key},
        });
      }
      expect(issueWithKey(responseIssues, keys.dataLink)!.params?.missing).toBe(
        'SOURCE_MODULE',
      );
      expect(
        issueWithKey(responseIssues, keys.controlLink)!.params?.missing,
      ).toBe('PEER2_MODULE');
    });

    it('stores the issues in files.upload_issues and keeps the project READY', async () => {
      const row = await readFileRow(app, projectId);

      expect(row.openStatus).toBe('READY');
      expect(uploadIssueKeys(row.uploadIssues)).toEqual(
        expect.arrayContaining(allKeys()),
      );
      for (const key of allKeys()) {
        expect(issueWithKey(row.uploadIssues, key)!.category).toBe('BLOCKING');
      }
    });

    it(`stores the ${ISSUE_CODE.MOD_DEFINITION_NOT_FOUND} issue with its rendered message (§5.8)`, async () => {
      const row = await readFileRow(app, projectId);
      const stored = issueWithKey(row.uploadIssues, keys.module)!;

      expect(stored.message).toMatch(
        new RegExp(
          `^Module instance ${hexId(UNKNOWN_DEFINITION_MODULE.instanceId)} ` +
            `\\(module ID ${hexId(UNKNOWN_DEFINITION_MODULE.moduleId)}\\) was not loaded: ` +
            'its module definition cannot be found for processor 0x[0-9A-F]{8}\\.$',
        ),
      );
      expect(stored.message).toBe(
        issueWithKey(responseIssues, keys.module)!.message,
      );
    });

    it.each(['SAVE_FILE', 'UPLOAD_FILE'] as const)(
      'POST /validate (%s) returns the stored issues with blockedSave: true',
      async group => {
        const res = await api.validate(group);
        const row = await readFileRow(app, projectId);

        expect(res.status).toBe(200);
        expect(res.body.data.blockedSave).toBe(true);
        for (const key of allKeys()) {
          const issue = issueWithKey(res.body.issues, key);
          expect(issue).toBeDefined();
          expect(issue!.message).toBe(
            issueWithKey(row.uploadIssues, key)!.message,
          );
        }
      },
    );

    it('rejects POST /upload-issues/fix with an unknown upload issue key — returns 404 and changes nothing', async () => {
      const before = uploadIssueKeys(
        (await readFileRow(app, projectId)).uploadIssues,
      );

      const res = await api.fix(
        `${ISSUE_CODE.MOD_DEFINITION_NOT_FOUND}:0x7FFFFFFF`,
        'resolve-upload-issue',
      );

      expect(res.status).toBe(404);
      expect(
        uploadIssueKeys((await readFileRow(app, projectId)).uploadIssues),
      ).toEqual(before);
    });

    it.each(['module', 'dataLink', 'controlLink'] as const)(
      'POST /upload-issues/fix with the resolve option removes the %s issue at once — no session opened',
      async name => {
        const key = keys[name];
        // Issues resolved by earlier iterations are already gone; the later ones stay.
        const later = allKeys().slice(allKeys().indexOf(key) + 1);

        const res = await api.fix(key, 'resolve-upload-issue');
        expect(res.status).toBe(200);

        const validate = await api.validate('SAVE_FILE');
        expect(validate.status).toBe(200);
        expect(issueWithKey(validate.body.issues, key)).toBeUndefined();

        const row = await readFileRow(app, projectId);
        expect(issueWithKey(row.uploadIssues, key)).toBeUndefined();
        expect(row.openStatus).toBe('READY');
        expect(uploadIssueKeys(row.uploadIssues)).toEqual(
          expect.arrayContaining(later),
        );
      },
    );
  },
);

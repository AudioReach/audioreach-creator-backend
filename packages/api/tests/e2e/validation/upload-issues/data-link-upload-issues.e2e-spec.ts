/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {jest} from '@jest/globals';
import type {INestApplication} from '@nestjs/common';
import {ISSUE_CODE} from '@arc/core';
import {TypeOrmProjectRepository} from '@arc/persistence';
import {setupE2ETest, teardownE2ETest} from '../../helpers/e2e-test-setup.js';
import {
  addDanglingCopyOfSgPairLink,
  dropDestinationCopiesOfDanglingLinks,
  repeatInternalDataLink,
} from '../../helpers/acdb-patch.helper.js';
import {
  type UploadIssueApi,
  type WireIssue,
  dataLinkIssueKey,
  dataLinkRows,
  describeInProcess,
  fixOptionWithId,
  issueWithKey,
  readFileRow,
  uploadIssueApi,
  uploadIssueKeys,
  uploadPatchedFixture,
} from '../../helpers/upload-issues.helper.js';

/** One flagged link: its key and how the test resolves it. */
interface FlaggedLink {
  /** Expected uploadIssueKey. */
  key: string;
  /** Expected fix option IDs in order. */
  optionIds: string[];
  /** The fix option the test applies. */
  applyOptionId: string;
  /**
   * Expected `linkType` after the fix commits. null = link must stay out
   * ('dont-load-dangling-link'). 'FROM_PAYLOAD' = use the linkType from the
   * fix option's commandPayload (ARC-LINK-003 SG-pair fix, ARC-LINK-006).
   */
  expectedLinkType: string | null;
}

describeInProcess(
  `${ISSUE_CODE.LINK_DANGLING_AND_SG_PAIR}, ${ISSUE_CODE.LINK_DATA_DUPLICATE}, ${ISSUE_CODE.LINK_DANGLING_MISSING_COPY} upload issues end to end`,
  () => {
    let app: INestApplication;
    let projectId: string;
    let fileSystemId: number;
    let api: UploadIssueApi;
    let responseIssues: WireIssue[];
    let flagged: Record<
      'sgPair' | 'repeated' | 'insertDangling' | 'dontLoad',
      FlaggedLink
    >;

    beforeAll(async () => {
      const setup = await setupE2ETest();
      app = setup.app;
      const upload = await uploadPatchedFixture(
        setup.httpServer,
        setup.authToken,
        parsed => {
          const missingCopy = dropDestinationCopiesOfDanglingLinks(parsed);
          return {
            missingCopy,
            sgPair: addDanglingCopyOfSgPairLink(parsed),
            repeated: repeatInternalDataLink(parsed),
          };
        },
      );
      projectId = upload.projectId;
      responseIssues = upload.body.issues ?? [];
      fileSystemId = (await readFileRow(app, projectId)).fileSystemId;
      const {sgPair, repeated, missingCopy} = upload.patched;
      flagged = {
        sgPair: {
          key: dataLinkIssueKey(ISSUE_CODE.LINK_DANGLING_AND_SG_PAIR, sgPair),
          optionIds: ['keep-as-dangling-link', 'keep-as-sg-pair-link'],
          applyOptionId: 'keep-as-sg-pair-link',
          // NORMAL, or EC when the link is an EC link; the fixture's is EC.
          expectedLinkType: 'FROM_PAYLOAD',
        },
        repeated: {
          key: dataLinkIssueKey(ISSUE_CODE.LINK_DATA_DUPLICATE, repeated),
          optionIds: ['insert-link-once'],
          applyOptionId: 'insert-link-once',
          expectedLinkType: 'FROM_PAYLOAD',
        },
        insertDangling: {
          key: dataLinkIssueKey(
            ISSUE_CODE.LINK_DANGLING_MISSING_COPY,
            missingCopy[0],
          ),
          optionIds: ['insert-dangling-link', 'dont-load-dangling-link'],
          applyOptionId: 'insert-dangling-link',
          expectedLinkType: 'INTER_USECASE',
        },
        dontLoad: {
          key: dataLinkIssueKey(
            ISSUE_CODE.LINK_DANGLING_MISSING_COPY,
            missingCopy[1],
          ),
          optionIds: ['insert-dangling-link', 'dont-load-dangling-link'],
          applyOptionId: 'dont-load-dangling-link',
          expectedLinkType: null,
        },
      };
      api = uploadIssueApi(setup.httpServer, setup.authToken, projectId);
    }, 350000);

    afterAll(async () => {
      await teardownE2ETest(app);
    });

    const allFlagged = (): FlaggedLink[] => Object.values(flagged);

    /** Port system IDs from the fix option's commandPayload for DB queries. */
    const portsOf = (link: FlaggedLink): Record<string, string> =>
      fixOptionWithId(
        issueWithKey(responseIssues, link.key)!,
        link.applyOptionId,
      ).commandPayload;

    it('returns one issue per flagged link in the upload response', () => {
      for (const link of allFlagged()) {
        const code = link.key.slice(0, link.key.indexOf(':'));
        expect(
          responseIssues.filter(i => i.params?.uploadIssueKey === link.key),
        ).toHaveLength(1);
        const issue = issueWithKey(responseIssues, link.key)!;
        expect(issue.code).toBe(code);
        expect(issue.severity).toBe('ERROR');
        expect(issue.category).toBe('BLOCKING');
        expect(issue.fixOptions!.map(o => o.id)).toEqual(link.optionIds);
      }
      expect(
        responseIssues.filter(i => i.code === ISSUE_CODE.LINK_DATA_DUPLICATE),
      ).toHaveLength(1);
      expect(
        responseIssues.filter(
          i => i.code === ISSUE_CODE.LINK_DANGLING_AND_SG_PAIR,
        ),
      ).toHaveLength(1);
      expect(
        responseIssues.filter(
          i => i.code === ISSUE_CODE.LINK_DANGLING_MISSING_COPY,
        ),
      ).toHaveLength(2);
    });

    it('stores the issues in files.upload_issues and keeps the project READY', async () => {
      const row = await readFileRow(app, projectId);

      expect(row.openStatus).toBe('READY');
      expect(uploadIssueKeys(row.uploadIssues)).toEqual(
        expect.arrayContaining(allFlagged().map(link => link.key)),
      );
    });

    it('holds the flagged links back from data_links', async () => {
      for (const link of allFlagged()) {
        const payload = portsOf(link);
        expect(
          await dataLinkRows(
            app,
            fileSystemId,
            payload.sourcePortSystemId,
            payload.destinationPortSystemId,
          ),
        ).toHaveLength(0);
      }
    });

    it.each(['SAVE_FILE', 'UPLOAD_FILE'] as const)(
      'POST /validate (%s) returns the stored issues with blockedSave: true',
      async group => {
        const res = await api.validate(group);

        expect(res.status).toBe(200);
        expect(res.body.data.blockedSave).toBe(true);
        for (const link of allFlagged()) {
          expect(issueWithKey(res.body.issues, link.key)).toBeDefined();
        }
      },
    );

    it('POST /upload-issues/fix with an open edit session and an insert option returns 409 and changes nothing', async () => {
      const link = flagged.sgPair; // insert fix
      const before = uploadIssueKeys(
        (await readFileRow(app, projectId)).uploadIssues,
      );

      await api.startSession();
      const res = await api.fix(link.key, link.applyOptionId);
      await api.endSession();

      expect(res.status).toBe(409);
      expect(
        uploadIssueKeys((await readFileRow(app, projectId)).uploadIssues),
      ).toEqual(before);
    });

    it('POST /upload-issues/fix saves nothing when removing the issue fails: no link, issue kept, no session left', async () => {
      const link = flagged.repeated; // insert fix
      const payload = portsOf(link);
      const spy = jest
        .spyOn(TypeOrmProjectRepository.prototype, 'removeUploadIssue')
        .mockRejectedValueOnce(new Error('injected removeUploadIssue failure'));

      let res;
      try {
        res = await api.fix(link.key, link.applyOptionId);
      } finally {
        spy.mockRestore();
      }

      expect(res.status).toBe(500);
      expect(
        await dataLinkRows(
          app,
          fileSystemId,
          payload.sourcePortSystemId,
          payload.destinationPortSystemId,
        ),
      ).toHaveLength(0);
      expect(
        issueWithKey(
          (await readFileRow(app, projectId)).uploadIssues,
          link.key,
        ),
      ).toBeDefined();
      // A session left open would make this start fail.
      await api.startSession();
      await api.endSession();
    });

    it.each(['sgPair', 'repeated', 'insertDangling', 'dontLoad'] as const)(
      'POST /upload-issues/fix removes the %s issue and updates data_links at once — no external session',
      async name => {
        const link = flagged[name];
        const payload = portsOf(link);

        const res = await api.fix(link.key, link.applyOptionId);
        expect(res.status).toBe(200);

        const validate = await api.validate('SAVE_FILE');
        expect(validate.status).toBe(200);
        expect(issueWithKey(validate.body.issues, link.key)).toBeUndefined();
        expect(
          issueWithKey(
            (await readFileRow(app, projectId)).uploadIssues,
            link.key,
          ),
        ).toBeUndefined();

        const rows = await dataLinkRows(
          app,
          fileSystemId,
          payload.sourcePortSystemId,
          payload.destinationPortSystemId,
        );
        if (link.expectedLinkType === null) {
          expect(rows).toHaveLength(0); // 'dont-load' — link stays out
        } else if (link.expectedLinkType === 'FROM_PAYLOAD') {
          expect(rows).toEqual([{linkType: payload.linkType}]);
        } else {
          expect(rows).toEqual([{linkType: link.expectedLinkType}]);
        }
      },
    );

    it('status is READY after all fixes are applied', async () => {
      expect((await readFileRow(app, projectId)).openStatus).toBe('READY');
    });
  },
);

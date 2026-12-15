/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import request from 'supertest';
import {join, dirname} from 'path';
import {fileURLToPath} from 'url';
import type {INestApplication} from '@nestjs/common';
import type {DataSource} from 'typeorm';
import {ISSUE_CODE} from '@arc/core';
import {setupE2ETest, teardownE2ETest} from '../helpers/e2e-test-setup.js';
import {DataSourceProvider} from '../../../src/infrastructure-wrapper/database/providers/data-source-provider.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

type LinkTable = 'data_links' | 'control_links';

/**
 * A NORMAL cross-subgraph link of the project's file whose two subgraphs
 * are in the same use case. Setting it to INTER_USECASE makes it an
 * ARC-LINK-008 case (design §9.7).
 */
async function findLinkInOneUsecase(
  dataSource: DataSource,
  table: LinkTable,
  projectId: string,
): Promise<number> {
  const rows = (await dataSource.manager.query(
    `SELECT l.system_id AS linkId
       FROM ${table} l
       JOIN files f ON f.system_id = l.file_system_id
      WHERE f.project_system_id = ?
        AND l.link_type = 'NORMAL'
        AND l.source_subgraph_system_id <> l.dest_subgraph_system_id
        AND EXISTS (
              SELECT 1
                FROM use_case_subgraphs a
                JOIN use_case_subgraphs b
                  ON b.usecase_system_id = a.usecase_system_id
               WHERE a.subgraph_system_id = l.source_subgraph_system_id
                 AND b.subgraph_system_id = l.dest_subgraph_system_id)
      ORDER BY l.system_id
      LIMIT 1`,
    [Number(projectId)],
  )) as {linkId: number}[];
  if (rows.length === 0) {
    throw new Error(
      `Fixture has no NORMAL cross-subgraph row in ${table} whose subgraphs share a use case`,
    );
  }
  return rows[0].linkId;
}

describe('POST /arc-api/v1/projects/:projectId/validate — ARC-LINK-008 end to end', () => {
  let app: INestApplication;
  let httpServer: any;
  let authToken: string;
  let projectId: string;
  let dataLinkSystemId: number;
  let controlLinkSystemId: number;

  beforeAll(async () => {
    const setup = await setupE2ETest();
    app = setup.app;
    httpServer = setup.httpServer;
    authToken = setup.authToken;

    const uploadResponse = await request(httpServer)
      .post('/arc-api/v1/projects/offline/upload-files')
      .set('Authorization', `Bearer ${authToken}`)
      .attach('acdbFile', join(__dirname, '../fixtures/acdb_cal.acdb'))
      .attach(
        'workspaceFile',
        join(__dirname, '../fixtures/workspaceFileXml.awsp'),
      )
      .timeout(300000);

    if (!uploadResponse.body?.data?.projectId) {
      throw new Error(
        `Upload failed: ${uploadResponse.status} ${JSON.stringify(uploadResponse.body)}`,
      );
    }
    projectId = String(uploadResponse.body.data.projectId);

    const dataSource = await app.get(DataSourceProvider).getDataSource();
    dataLinkSystemId = await findLinkInOneUsecase(
      dataSource,
      'data_links',
      projectId,
    );
    controlLinkSystemId = await findLinkInOneUsecase(
      dataSource,
      'control_links',
      projectId,
    );
  }, 350000);

  afterAll(async () => {
    await teardownE2ETest(app);
  });

  const validate = (body: object) =>
    request(httpServer)
      .post(`/arc-api/v1/projects/${projectId}/validate`)
      .set('Authorization', `Bearer ${authToken}`)
      .timeout(60000)
      .send(body);

  const danglingIssuesFor = (
    res: request.Response,
    entityType: 'DataLink' | 'ControlLink',
    systemId: number,
  ): any[] =>
    (res.body.issues ?? []).filter(
      (issue: any) =>
        issue.code === ISSUE_CODE.LINK_DANGLING_SAME_USECASE &&
        issue.impactedEntity?.entityType === entityType &&
        issue.impactedEntity?.systemId === String(systemId),
    );

  it('does not flag the chosen links while they are NORMAL', async () => {
    const res = await validate({group: 'SAVE_FILE'});

    expect(res.status).toBe(200);
    expect(danglingIssuesFor(res, 'DataLink', dataLinkSystemId)).toHaveLength(
      0,
    );
    expect(
      danglingIssuesFor(res, 'ControlLink', controlLinkSystemId),
    ).toHaveLength(0);
  });

  it('reports one ARC-LINK-008 issue for each link once both are INTER_USECASE', async () => {
    const dataSource = await app.get(DataSourceProvider).getDataSource();
    await dataSource.manager.query(
      `UPDATE data_links SET link_type = 'INTER_USECASE' WHERE system_id = ?`,
      [dataLinkSystemId],
    );
    await dataSource.manager.query(
      `UPDATE control_links SET link_type = 'INTER_USECASE' WHERE system_id = ?`,
      [controlLinkSystemId],
    );

    const res = await validate({group: 'SAVE_FILE'});

    expect(res.status).toBe(200);
    expect(res.body.data.blockedSave).toBe(true);

    const cases = [
      {entityType: 'DataLink', systemId: dataLinkSystemId, label: /^DataLink /},
      {
        entityType: 'ControlLink',
        systemId: controlLinkSystemId,
        label: /^ControlLink /,
      },
    ] as const;
    for (const {entityType, systemId, label} of cases) {
      const issues = danglingIssuesFor(res, entityType, systemId);
      expect(issues).toHaveLength(1);
      const [issue] = issues;
      expect(issue.severity).toBe('ERROR');
      expect(issue.fixOptions ?? []).toHaveLength(0);

      // The use cases that hold both subgraphs, named by the query renderer.
      const shared = issue.relatedEntities.sharedUsecases as any[];
      expect(shared.length).toBeGreaterThanOrEqual(1);
      for (const uc of shared) {
        expect(uc.entityType).toBe('UseCase');
        expect(typeof uc.systemId).toBe('string');
      }
      expect(issue.impactedUsecases.map((uc: any) => uc.systemId)).toEqual(
        shared.map(uc => uc.systemId),
      );

      // Rendered with the link's real name, not the systemId fallback (§5.8).
      const linkName = issue.impactedEntity.displayName as string;
      expect(linkName).toMatch(label);
      expect(linkName).not.toContain('with systemId');
      const usecasePart =
        shared.length === 1
          ? shared[0].displayName
          : `${shared.length} use cases`;
      expect(issue.message).toBe(
        `${linkName} is a dangling link, but both of its subgraphs are in ` +
          `${usecasePart}. It should be an SG-pair link.`,
      );
    }
  });

  it('does not run ARC-LINK-008 for the UPLOAD_FILE group', async () => {
    const res = await validate({group: 'UPLOAD_FILE'});

    expect(res.status).toBe(200);
    expect(
      (res.body.issues ?? []).filter(
        (issue: any) => issue.code === ISSUE_CODE.LINK_DANGLING_SAME_USECASE,
      ),
    ).toHaveLength(0);
  });
});

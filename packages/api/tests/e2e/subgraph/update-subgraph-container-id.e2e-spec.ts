/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {afterAll, beforeAll, describe, expect, it} from '@jest/globals';
import type {INestApplication} from '@nestjs/common';
import request from 'supertest';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {DataSourceProvider} from '../../../src/infrastructure-wrapper/database/providers/data-source-provider.js';
import {setupE2ETest, teardownE2ETest} from '../helpers/e2e-test-setup.js';
import {parseMultipartResponse} from '../helpers/multipart-parser.helper.js';

const fixtureDirectory = join(
  dirname(fileURLToPath(import.meta.url)),
  '../fixtures',
);
const newContainerNaturalId = 0xe0fffffd;

type ModuleAssignment = {
  systemId: string;
  containerSystemId: string;
};

describe('PATCH subgraph container ID', () => {
  let app: INestApplication;
  let server: Parameters<typeof request>[0];
  let authToken: string;

  beforeAll(async () => {
    const setup = await setupE2ETest();
    app = setup.app;
    server = setup.httpServer;
    authToken = setup.authToken;
  }, 120_000);

  afterAll(async () => teardownE2ETest(app));

  it('validates requests and exposes staged, discarded, and applied assignments', async () => {
    const auth = () => ({Authorization: `Bearer ${authToken}`});
    const upload = await request(server)
      .post('/arc-api/v1/projects/offline/upload-files')
      .set(auth())
      .attach('acdbFile', join(fixtureDirectory, 'acdb_cal.acdb'))
      .attach('workspaceFile', join(fixtureDirectory, 'workspaceFileXml.awsp'))
      .expect(201);
    const projectId = upload.body.data.projectId as string;
    const projectUrl = `/arc-api/v1/projects/${projectId}`;
    const db = await app.get(DataSourceProvider).getDataSource();
    const [source] = await db.query<
      {
        subgraphSystemId: number;
        containerSystemId: number;
        naturalId: number;
        fileId: number;
      }[]
    >(
      `SELECT m.subgraph_system_id AS subgraphSystemId,
              c.system_id AS containerSystemId, c.container_id AS naturalId,
              c.file_system_id AS fileId
         FROM spf_modules m
         JOIN containers c ON c.system_id = m.container_system_id
         JOIN files f ON f.system_id = c.file_system_id
        WHERE f.project_system_id = ? AND c.container_id BETWEEN ? AND ?
        ORDER BY m.subgraph_system_id, c.system_id LIMIT 1`,
      [projectId, 0xe0000001, 0xe0ffffff],
    );
    if (!source) throw new Error('Expected a module in the uploaded fixture');
    const subgraphUrl = `${projectUrl}/subgraphs/${source.subgraphSystemId}`;
    const patch = (body: object) =>
      request(server)
        .patch(`${subgraphUrl}/container-id`)
        .set(auth())
        .send(body);
    const body = {
      oldContainerNaturalId: source.naturalId,
      newContainerNaturalId,
    };

    await patch(body).expect(403);
    await request(server)
      .post(`${projectUrl}/start-session`)
      .set(auth())
      .send({mode: 'DESIGNER'})
      .expect(201);
    await patch({oldContainerNaturalId: source.naturalId}).expect(400);
    await patch({...body, newContainerNaturalId: 0x100000000}).expect(400);
    await patch({
      ...body,
      oldContainerNaturalId: newContainerNaturalId,
      newContainerNaturalId: source.naturalId,
    }).expect(404);

    const assignments = async (): Promise<ModuleAssignment[]> => {
      const response = await request(server)
        .get(`${subgraphUrl}/components`)
        .set(auth())
        .expect(200);
      return (response.body.data.spfModules as ModuleAssignment[])
        .map(({systemId, containerSystemId}) => ({systemId, containerSystemId}))
        .toSorted((left, right) => left.systemId.localeCompare(right.systemId));
    };
    const original = await assignments();
    const selected = original.filter(
      module => module.containerSystemId === String(source.containerSystemId),
    );
    expect(selected.length).toBeGreaterThan(0);
    const targetIds = await db.query<{naturalId: number}[]>(
      `WITH properties AS (
          SELECT p.container_system_id AS systemId, d.property_id AS propertyId, p.payload AS payload
            FROM container_property_data p
            JOIN container_property_definitions d ON d.system_id = p.property_system_id
          WHERE d.file_system_id = ?
        )
        SELECT c.container_id AS naturalId
          FROM containers c
          LEFT JOIN properties old_cap ON old_cap.systemId = ? AND old_cap.propertyId = 0x08001011
          LEFT JOIN properties new_cap ON new_cap.systemId = c.system_id AND new_cap.propertyId = 0x08001011
          LEFT JOIN properties old_domain ON old_domain.systemId = ? AND old_domain.propertyId = 0x08001014
          LEFT JOIN properties new_domain ON new_domain.systemId = c.system_id AND new_domain.propertyId = 0x08001014
         WHERE c.file_system_id = ? AND c.container_id BETWEEN ? AND ? AND (
           old_cap.payload <> new_cap.payload OR
           COALESCE(substr(old_domain.payload, 1, 4), X'00000000') <>
             COALESCE(substr(new_domain.payload, 1, 4), X'00000000')
         ) LIMIT 1`,
      [
        source.fileId,
        source.containerSystemId,
        source.containerSystemId,
        source.fileId,
        0xe0000001,
        0xe0ffffff,
      ],
    );
    expect(targetIds).toHaveLength(1);
    await patch({
      ...body,
      newContainerNaturalId: targetIds[0].naturalId,
    }).expect(422);
    expect(await assignments()).toEqual(original);

    const stagedMove = async () => {
      await patch(body).expect(204);
      const staged = await assignments();
      const [first] = selected;
      const destination = staged.find(
        module => module.systemId === first.systemId,
      )?.containerSystemId;
      expect(destination).toBeDefined();
      expect(destination).not.toBe(String(source.containerSystemId));
      expect(staged).toEqual(
        original.map(module =>
          module.containerSystemId === String(source.containerSystemId)
            ? {...module, containerSystemId: destination}
            : module,
        ),
      );
      return staged;
    };
    await stagedMove();
    await request(server)
      .post(`${projectUrl}/discard-changes`)
      .set(auth())
      .send({})
      .expect(200);
    expect(await assignments()).toEqual(original);

    const staged = await stagedMove();
    await request(server)
      .post(`${projectUrl}/commit-changes`)
      .set(auth())
      .send({})
      .expect(response => {
        if (response.status !== 200) {
          throw new Error(`Apply Changes failed: ${response.body.message}`);
        }
      });
    expect(await assignments()).toEqual(staged);

    const download = await request(server)
      .get(`${projectUrl}/download-files`)
      .set(auth())
      .buffer(true)
      .parse((response, callback) => {
        const chunks: Buffer[] = [];
        response.on('data', chunk => chunks.push(chunk));
        response.on('error', error => callback(error, null));
        response.on('end', () => {
          const boundary =
            response.headers['content-type']?.match(/boundary=(.+)/)?.[1];
          if (!boundary)
            return callback(new Error('Missing multipart boundary'), null);
          callback(
            null,
            parseMultipartResponse(Buffer.concat(chunks), boundary),
          );
        });
      })
      .expect(200);
    const reopened = await request(server)
      .post('/arc-api/v1/projects/offline/upload-files')
      .set(auth())
      .attach('acdbFile', download.body.acdbFile as Buffer, 'reopened.acdb')
      .attach(
        'workspaceFile',
        download.body.workspaceFile as Buffer,
        'reopened.awsp',
      )
      .expect(201);
    const [reopenedMove] = await db.query<{moduleCount: number}[]>(
      `SELECT COUNT(*) AS moduleCount
         FROM spf_modules m
         JOIN containers c ON c.system_id = m.container_system_id
         JOIN files f ON f.system_id = c.file_system_id
        WHERE f.project_system_id = ? AND c.container_id = ?`,
      [reopened.body.data.projectId, newContainerNaturalId],
    );
    expect(reopenedMove.moduleCount).toBe(selected.length);

    await patch({
      oldContainerNaturalId: newContainerNaturalId,
      newContainerNaturalId: source.naturalId,
    }).expect(204);
    expect(await assignments()).toEqual(original);
  }, 120_000);
});

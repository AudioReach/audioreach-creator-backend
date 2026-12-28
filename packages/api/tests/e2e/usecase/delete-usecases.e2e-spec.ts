/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {afterAll, beforeAll, describe, expect, it} from '@jest/globals';
import type {INestApplication} from '@nestjs/common';
import request from 'supertest';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import type {DataSource} from 'typeorm';
import {DATA_LINK_TYPE} from '@arc/core';
import {DataSourceProvider} from '../../../src/infrastructure-wrapper/database/providers/data-source-provider.js';
import {setupE2ETest, teardownE2ETest} from '../helpers/e2e-test-setup.js';

const currentDirectory = dirname(fileURLToPath(import.meta.url));

type Id = {systemId: string};
type DeletedLink = {systemId: string; subsystemLinks?: Id[]};

/** A use case to delete, and one subgraph only it contains. */
type Target = {
  usecaseSystemId: number;
  subgraphSystemId: number;
  moduleSystemIds: number[];
};

describe('E2E: POST /arc-api/v1/projects/:projectId/usecases/delete', () => {
  let app: INestApplication;
  let httpServer: Parameters<typeof request>[0];
  let authToken: string;
  let dataSource: DataSource;

  beforeAll(async () => {
    const setup = await setupE2ETest();
    app = setup.app;
    httpServer = setup.httpServer as Parameters<typeof request>[0];
    authToken = setup.authToken;
    dataSource = await app
      .get<DataSourceProvider>(DataSourceProvider)
      .getDataSource();
  }, 120_000);

  afterAll(async () => teardownE2ETest(app));

  const post = (path: string, body: object = {}) =>
    request(httpServer)
      .post(`/arc-api/v1/projects/${path}`)
      .set('Authorization', `Bearer ${authToken}`)
      .send(body)
      .timeout(60_000);

  const deleteUsecases = (projectId: string, body: object) =>
    post(`${projectId}/usecases/delete`, body);

  const startSession = (
    projectId: string,
    mode: 'DESIGNER' | 'DIFF_MERGE' = 'DESIGNER',
  ) => post(`${projectId}/start-session`, {mode}).expect(201);

  const endSession = (projectId: string) => post(`${projectId}/end-session`);

  async function listedUsecaseIds(projectId: string): Promise<string[]> {
    const response = await request(httpServer)
      .get(`/arc-api/v1/projects/${projectId}/usecases`)
      .set('Authorization', `Bearer ${authToken}`)
      .timeout(60_000)
      .expect(200);
    return (response.body.data as Id[]).map(usecase =>
      String(usecase.systemId),
    );
  }

  const count = (entity: string, where: object | object[]) =>
    dataSource.getRepository(entity).count({where});

  async function uploadProject(): Promise<{
    projectId: string;
    target: Target;
  }> {
    const uploaded = await request(httpServer)
      .post('/arc-api/v1/projects/offline/upload-files')
      .set('Authorization', `Bearer ${authToken}`)
      .attach('acdbFile', join(currentDirectory, '../fixtures/acdb_cal.acdb'))
      .attach(
        'workspaceFile',
        join(currentDirectory, '../fixtures/workspaceFileXml.awsp'),
      )
      .timeout(120_000)
      .expect(201);
    const projectId = String(uploaded.body.data.projectId);
    const file = (await dataSource.getRepository('ArcDbFile').findOneOrFail({
      where: {projectSystemId: Number(projectId), isTarget: true},
    })) as {systemId: number};
    return {projectId, target: await findTarget(file.systemId)};
  }

  /**
   * A committed use case with a subgraph that no other use case contains.
   * That subgraph has modules and a NORMAL data link to another subgraph, so
   * moving it into a subsystem routes the link through the subsystem's
   * ports. None of the use case's own subgraphs has an INTER_USECASE link,
   * so deleting it leaves every other use case intact and the commit can
   * succeed.
   */
  async function findTarget(fileSystemId: number): Promise<Target> {
    const usecases = (await dataSource
      .getRepository('UseCase')
      .find({where: {fileSystemId}})) as {systemId: number}[];
    const inFile = new Set(usecases.map(usecase => usecase.systemId));
    const memberships = (
      (await dataSource
        .getRepository('UseCaseSubgraph')
        .find({order: {systemId: 'ASC'}})) as {
        usecaseSystemId: number;
        subgraphSystemId: number;
      }[]
    ).filter(member => inFile.has(member.usecaseSystemId));
    const modules = (await dataSource
      .getRepository('SpfModule')
      .find({where: {fileSystemId}})) as {
      systemId: number;
      subgraphSystemId: number;
    }[];
    const links = (await dataSource
      .getRepository('DataLink')
      .find({where: {fileSystemId}})) as {
      linkType: string;
      sourceSubgraphSystemId: number;
      destSubgraphSystemId: number;
    }[];

    const ownersOf = (subgraphSystemId: number) =>
      new Set(
        memberships
          .filter(member => member.subgraphSystemId === subgraphSystemId)
          .map(member => member.usecaseSystemId),
      );
    const linksOf = (subgraphSystemId: number) =>
      links.filter(
        link =>
          link.sourceSubgraphSystemId === subgraphSystemId ||
          link.destSubgraphSystemId === subgraphSystemId,
      );
    const modulesOf = (subgraphSystemId: number) =>
      modules
        .filter(module => module.subgraphSystemId === subgraphSystemId)
        .map(module => module.systemId);

    for (const usecaseSystemId of inFile) {
      const exclusive = memberships
        .filter(member => member.usecaseSystemId === usecaseSystemId)
        .map(member => member.subgraphSystemId)
        .filter(subgraphSystemId => ownersOf(subgraphSystemId).size === 1);
      const touchesOtherUsecases = exclusive.some(subgraphSystemId =>
        linksOf(subgraphSystemId).some(
          link => link.linkType === DATA_LINK_TYPE.InterUsecase,
        ),
      );
      if (touchesOtherUsecases) continue;
      const subgraphSystemId = exclusive.find(
        candidate =>
          modulesOf(candidate).length > 0 &&
          linksOf(candidate).some(
            link =>
              link.linkType === DATA_LINK_TYPE.Normal &&
              link.sourceSubgraphSystemId !== link.destSubgraphSystemId,
          ),
      );
      if (subgraphSystemId !== undefined) {
        return {
          usecaseSystemId,
          subgraphSystemId,
          moduleSystemIds: modulesOf(subgraphSystemId),
        };
      }
    }
    throw new Error('The fixture has no use case with a suitable subgraph');
  }

  describe('requests that change nothing', () => {
    let projectId: string;
    let target: Target;

    beforeAll(async () => {
      ({projectId, target} = await uploadProject());
    }, 180_000);

    it('returns 403 without an active session', async () => {
      const response = await deleteUsecases(projectId, {
        usecaseSystemIds: [String(target.usecaseSystemId)],
      });

      expect(response.status).toBe(403);
    });

    it('returns 403 in a DIFF_MERGE session', async () => {
      await startSession(projectId, 'DIFF_MERGE');
      try {
        const response = await deleteUsecases(projectId, {
          usecaseSystemIds: [String(target.usecaseSystemId)],
        });

        expect(response.status).toBe(403);
      } finally {
        await endSession(projectId);
      }
    }, 60_000);

    describe('in a DESIGNER session', () => {
      beforeAll(async () => {
        await startSession(projectId);
      }, 30_000);

      afterAll(async () => {
        await endSession(projectId);
      }, 30_000);

      it.each([
        ['an empty usecaseSystemIds', {usecaseSystemIds: []}],
        ['an ID that is not a decimal integer', {usecaseSystemIds: ['0x10']}],
      ])('returns 400 for %s', async (_case, body) => {
        const response = await deleteUsecases(projectId, body);

        expect(response.status).toBe(400);
        expect(response.body.message).toContain('usecaseSystemIds');
      });

      it('returns 404 for an unknown ID, and deletes none of the requested use cases', async () => {
        const response = await deleteUsecases(projectId, {
          usecaseSystemIds: [String(target.usecaseSystemId), '99999999'],
        });

        expect(response.status).toBe(404);
        expect(response.body).toMatchObject({errorCode: 'RESOURCE_NOT_FOUND'});
        expect(response.body.issues).toEqual([
          expect.objectContaining({
            code: 'ENTITY_NOT_FOUND',
            impactedEntity: expect.objectContaining({
              entityType: 'UseCase',
              systemId: '99999999',
            }),
          }),
        ]);
        expect(await listedUsecaseIds(projectId)).toContain(
          String(target.usecaseSystemId),
        );
      }, 60_000);
    });
  });

  // Each test below deletes, so it uploads its own project; the staged
  // deletes of one test never reach another.

  it('returns 200 with everything the deleted use case used alone, in a file without subsystems', async () => {
    const {projectId, target} = await uploadProject();
    await startSession(projectId);

    const response = await deleteUsecases(projectId, {
      usecaseSystemIds: [String(target.usecaseSystemId)],
    });

    expect(response.status).toBe(200);
    const summary = response.body.data;
    expect(summary.deleted.usecases).toEqual([
      {systemId: String(target.usecaseSystemId)},
    ]);
    expect(summary.deleted.subgraphs).toContainEqual({
      systemId: String(target.subgraphSystemId),
    });
    expect(summary.deleted.spfModules).toEqual(
      expect.arrayContaining(
        target.moduleSystemIds.map(systemId => ({systemId: String(systemId)})),
      ),
    );
    expect(summary.deleted.dataLinks.length).toBeGreaterThan(0);
    // The fixture has no subsystems, so the summary has no subsystem fields.
    expect(summary.deleted).not.toHaveProperty('subsystems');
    expect(summary.deleted).not.toHaveProperty('unresolvedSubsystemDataLinks');
    expect(summary.updated).not.toHaveProperty('subsystems');
    expect(summary).not.toHaveProperty('groupId');

    expect(await listedUsecaseIds(projectId)).not.toContain(
      String(target.usecaseSystemId),
    );
    const again = await deleteUsecases(projectId, {
      usecaseSystemIds: [String(target.usecaseSystemId)],
    });
    expect(again.status).toBe(404);
  }, 240_000);

  it('returns 422 for an unconfirmed imported subgraph, and 200 once the request confirms it', async () => {
    const {projectId, target} = await uploadProject();
    await dataSource.query(
      'UPDATE subgraphs SET is_imported = 1 WHERE system_id = ?',
      [target.subgraphSystemId],
    );
    await startSession(projectId);

    const unconfirmed = await deleteUsecases(projectId, {
      usecaseSystemIds: [String(target.usecaseSystemId)],
    });

    expect(unconfirmed.status).toBe(422);
    expect(unconfirmed.body).toMatchObject({
      errorCode: 'DOMAIN_RULE_VIOLATION',
      details: {
        requiredConfirmations: {
          confirmedImportedSubgraphSystemIds: [String(target.subgraphSystemId)],
        },
      },
    });
    expect(unconfirmed.body.issues).toEqual([
      expect.objectContaining({
        code: 'ARC-UC-IMPORTED-SUBGRAPH-REMOVAL-UNCONFIRMED',
        impactedEntity: expect.objectContaining({
          entityType: 'Subgraph',
          systemId: String(target.subgraphSystemId),
        }),
        impactedUsecases: [
          expect.objectContaining({
            entityType: 'UseCase',
            systemId: String(target.usecaseSystemId),
          }),
        ],
      }),
    ]);
    expect(await listedUsecaseIds(projectId)).toContain(
      String(target.usecaseSystemId),
    );

    const confirmed = await deleteUsecases(projectId, {
      usecaseSystemIds: [String(target.usecaseSystemId)],
      // The confirmations are merged into the request unchanged.
      ...unconfirmed.body.details.requiredConfirmations,
    });

    expect(confirmed.status).toBe(200);
    expect(confirmed.body.data).toEqual(unconfirmed.body.details.wouldDelete);
    expect(confirmed.body.data.deleted.subgraphs).toContainEqual({
      systemId: String(target.subgraphSystemId),
    });
  }, 240_000);

  it('deletes a subsystem the request empties, with the segments at its ports, and the commit succeeds', async () => {
    const {projectId, target} = await uploadProject();
    await startSession(projectId);
    const subsystem = (
      await post(`${projectId}/subsystems`, {
        name: `delete-usecases-${Date.now()}`,
      }).expect(201)
    ).body.data as Id;
    const moved = await post(`${projectId}/subsystems/components/move`, {
      subgraphSystemIds: [String(target.subgraphSystemId)],
      targetSubsystemSystemId: subsystem.systemId,
    }).expect(201);
    // The move routes the subgraph's links through the subsystem's ports.
    expect(moved.body.data.addedDataLinks.length).toBeGreaterThan(0);

    const response = await deleteUsecases(projectId, {
      usecaseSystemIds: [String(target.usecaseSystemId)],
    });

    expect(response.status).toBe(200);
    const summary = response.body.data;
    expect(summary.deleted.subsystems).toEqual([
      {systemId: subsystem.systemId},
    ]);
    expect(summary.updated.subsystems).not.toContainEqual(
      expect.objectContaining({systemId: subsystem.systemId}),
    );
    expect(
      (summary.deleted.dataLinks as DeletedLink[]).some(
        link => (link.subsystemLinks ?? []).length > 0,
      ),
    ).toBe(true);

    const commit = await post(`${projectId}/commit-changes`);

    expect(commit.body.issues ?? []).toEqual([]);
    expect(commit.status).toBe(200);
    expect(await count('UseCase', {systemId: target.usecaseSystemId})).toBe(0);
    expect(await count('Subgraph', {systemId: target.subgraphSystemId})).toBe(
      0,
    );
    const subsystemSystemId = Number(subsystem.systemId);
    expect(await count('Subsystem', {systemId: subsystemSystemId})).toBe(0);
    expect(
      await count('SubsystemDataLink', [
        {sourceNodeSystemId: subsystemSystemId},
        {destinationNodeSystemId: subsystemSystemId},
      ]),
    ).toBe(0);
    expect(
      await count('SubsystemControlLink', [
        {peerNodeASystemId: subsystemSystemId},
        {peerNodeBSystemId: subsystemSystemId},
      ]),
    ).toBe(0);
  }, 240_000);
});

/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {INestApplication} from '@nestjs/common';
import request from 'supertest';
import {setupE2ETest, teardownE2ETest} from '../helpers/e2e-test-setup.js';
import {DataSourceProvider} from '../../../src/infrastructure-wrapper/database/providers/data-source-provider.js';

describe('Link query validation E2E', () => {
  let app: INestApplication;
  let httpServer: any;
  let authToken: string;

  beforeAll(async () => {
    const testSetup = await setupE2ETest();
    app = testSetup.app;
    httpServer = testSetup.httpServer;
    authToken = testSetup.authToken;

    // Valid requests use the real handlers against an empty project file.
    const dataSource = await app.get(DataSourceProvider).getDataSource();
    await dataSource.getRepository('Project').insert({
      systemId: 1,
      name: 'Link query validation',
      description: '',
      type: 'Offline',
    });
    await dataSource.getRepository('ArcDbFile').insert({
      systemId: 55,
      projectSystemId: 1,
      fileName: 'link-query-validation.acdb',
      description: '',
      metadata: '{}',
      isTarget: true,
      lastReservedId: 0,
    });
  });

  afterAll(async () => {
    await teardownE2ETest(app);
  });

  describe.each(['data-links', 'control-links'])('%s', linkType => {
    const path = `/arc-api/v1/projects/1/spf-modules/101/${linkType}`;

    it('rejects a non-numeric project ID', async () => {
      await request(httpServer)
        .get(`/arc-api/v1/projects/invalid/spf-modules/101/${linkType}`)
        .set('Authorization', `Bearer ${authToken}`)
        .expect(400);
    });

    it('rejects a non-numeric SPF module ID', async () => {
      await request(httpServer)
        .get(`/arc-api/v1/projects/1/spf-modules/invalid/${linkType}`)
        .set('Authorization', `Bearer ${authToken}`)
        .expect(400);
    });

    it.each([
      'invalid',
      '201,invalid',
      '201,',
      '201,,202',
      '',
      '9007199254740992',
    ])('rejects malformed portSystemIds "%s"', async portSystemIds => {
      await request(httpServer)
        .get(path)
        .set('Authorization', `Bearer ${authToken}`)
        .query({portSystemIds})
        .expect(400);
    });

    it('accepts omitted portSystemIds', async () => {
      const response = await request(httpServer)
        .get(path)
        .set('Authorization', `Bearer ${authToken}`)
        .expect(200);
      expect(response.body.data).toEqual([]);
    });

    it('accepts comma-separated portSystemIds', async () => {
      const response = await request(httpServer)
        .get(path)
        .set('Authorization', `Bearer ${authToken}`)
        .query({portSystemIds: '201,202'})
        .expect(200);
      expect(response.body.data).toEqual([]);
    });

    it('trims whitespace in comma-separated portSystemIds', async () => {
      const response = await request(httpServer)
        .get(path)
        .set('Authorization', `Bearer ${authToken}`)
        .query({portSystemIds: ' 201, 202 '})
        .expect(200);
      expect(response.body.data).toEqual([]);
    });
  });
});

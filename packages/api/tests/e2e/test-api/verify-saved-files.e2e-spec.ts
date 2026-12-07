/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import request from 'supertest';
import {join, dirname} from 'path';
import {fileURLToPath} from 'url';
import {INestApplication} from '@nestjs/common';
import {setupE2ETest, teardownE2ETest} from '../helpers/e2e-test-setup.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const acdbPath = join(__dirname, '../fixtures/acdb_cal.acdb');
const awspPath = join(__dirname, '../fixtures/workspaceFileXml.awsp');
const ENDPOINT = '/arc-api/v1/__test__/verify-saved-files';
const TEST_API_ENV = 'ARC_ENABLE_TEST_API';

describe('Test API verify-saved-files (e2e)', () => {
  let app: INestApplication;
  let httpServer: any;
  let authToken: string;
  let previousFlag: string | undefined;

  beforeAll(async () => {
    previousFlag = process.env[TEST_API_ENV];
    const testSetup = await setupE2ETest();
    app = testSetup.app;
    httpServer = testSetup.httpServer;
    authToken = testSetup.authToken;
  }, 350000);

  afterAll(async () => {
    if (previousFlag === undefined) delete process.env[TEST_API_ENV];
    else process.env[TEST_API_ENV] = previousFlag;
    await teardownE2ETest(app);
  });

  const post = () =>
    request(httpServer)
      .post(ENDPOINT)
      .set('Authorization', `Bearer ${authToken}`)
      .timeout(300000);

  /** The fixture as both the original and the saved pair. */
  const postSelfCompare = () =>
    post()
      .attach('originalAcdbFile', acdbPath)
      .attach('originalWorkspaceFile', awspPath)
      .attach('savedAcdbFile', acdbPath)
      .attach('savedWorkspaceFile', awspPath);

  it('returns 404 when the test API is disabled', async () => {
    delete process.env[TEST_API_ENV];
    await postSelfCompare().expect(404);
  });

  describe('with ARC_ENABLE_TEST_API=1', () => {
    beforeAll(() => {
      process.env[TEST_API_ENV] = '1';
    });

    it('passes a fixture verified against itself', async () => {
      const response = await postSelfCompare().expect(200);

      const data = response.body.data;
      for (const file of [data.acdb, data.awsp]) {
        expect(file.differences).toEqual([]);
        expect(file.unexpected).toEqual([]);
        expect(file.unmatchedExpectations).toEqual([]);
        expect(file.summary).toEqual({});
        expect(file.passed).toBe(true);
      }
      expect(data.passed).toBe(true);
    }, 300000);

    it('reports an expected difference that is not in the saved file', async () => {
      const expectation = {
        domain: 'subgraphData',
        path: 'subgraph[*].moduleProperties[instance=*].property[0x08001015]',
        kind: 'modified',
        saved: '0x00000000',
      };
      const response = await postSelfCompare()
        .field('expectedDifferences', JSON.stringify({acdb: [expectation]}))
        .expect(200);

      const data = response.body.data;
      expect(data.acdb.unmatchedExpectations).toEqual([expectation]);
      expect(data.acdb.unexpected).toEqual([]);
      expect(data.acdb.passed).toBe(false);
      expect(data.awsp.passed).toBe(true);
      expect(data.passed).toBe(false);
    }, 300000);

    it.each([
      ['not JSON', '{acdb:'],
      ['not an expectation', JSON.stringify({acdb: [{path: 'x'}]})],
      [
        'an unknown kind',
        JSON.stringify({awsp: [{domain: 'd', path: 'p', kind: 'changed'}]}),
      ],
    ])('rejects expectedDifferences that is %s', async (_, field) => {
      const response = await postSelfCompare()
        .field('expectedDifferences', field)
        .expect(400);
      expect(JSON.stringify(response.body)).toContain('expectedDifferences');
    });

    it('rejects a missing file', async () => {
      await post()
        .attach('originalAcdbFile', acdbPath)
        .attach('originalWorkspaceFile', awspPath)
        .attach('savedAcdbFile', acdbPath)
        .expect(400);
    });

    it('rejects a wrong file extension', async () => {
      await post()
        .attach('originalAcdbFile', acdbPath)
        .attach('originalWorkspaceFile', acdbPath)
        .attach('savedAcdbFile', acdbPath)
        .attach('savedWorkspaceFile', awspPath)
        .expect(400);
    });

    it('requires authentication', async () => {
      await request(httpServer)
        .post(ENDPOINT)
        .attach('originalAcdbFile', acdbPath)
        .expect(401);
    });
  });
});

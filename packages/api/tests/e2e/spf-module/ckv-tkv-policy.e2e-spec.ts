/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {describe, it, expect, beforeAll, afterAll} from '@jest/globals';
import request from 'supertest';
import {join, dirname} from 'path';
import {fileURLToPath} from 'url';
import type {INestApplication} from '@nestjs/common';
import {setupE2ETest, teardownE2ETest} from '../helpers/e2e-test-setup.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

type Server = Parameters<typeof request>[0];

interface ParamInfo {
  systemId: string;
  naturalId: number;
  name: string;
}

interface CkvDto {
  systemId: string;
  keyValuePairs: unknown[];
  supportedParameters: ParamInfo[];
}

interface ModuleDto {
  systemId: string;
  ckvs: CkvDto[];
}

function paramIds(params: readonly ParamInfo[]): string[] {
  return params.map(p => p.systemId).sort();
}

describe('CKV / TKV parameter policy E2E (REQ-POL-GET-*, REQ-POL-CKV-*)', () => {
  let app: INestApplication;
  let httpServer: Server;
  let authToken: string;
  let projectId: string;
  let modules: ModuleDto[];

  const base = () => `/arc-api/v1/projects/${projectId}/spf-modules`;
  const auth = () => ({Authorization: `Bearer ${authToken}`});

  async function getModules(systemIds: string[]): Promise<ModuleDto[]> {
    const res = await request(httpServer)
      .get(`${base()}?include=ckvs`)
      .set(auth())
      .query({systemId: systemIds.join(',')})
      .timeout(30_000)
      .expect(200);
    return res.body.data as ModuleDto[];
  }

  async function getCkvPolicy(moduleSystemId: string): Promise<string[]> {
    const res = await request(httpServer)
      .get(`${base()}/${moduleSystemId}/ckv-parameters`)
      .set(auth())
      .timeout(30_000)
      .expect(200);
    return paramIds(res.body.data.parameters as ParamInfo[]);
  }

  beforeAll(async () => {
    const setup = await setupE2ETest();
    app = setup.app;
    httpServer = setup.httpServer;
    authToken = setup.authToken;

    const upload = await request(httpServer)
      .post('/arc-api/v1/projects/offline/upload-files')
      .set(auth())
      .attach('acdbFile', join(__dirname, '../fixtures/acdb_cal.acdb'))
      .attach(
        'workspaceFile',
        join(__dirname, '../fixtures/workspaceFileXml.awsp'),
      )
      .timeout(300_000)
      .expect(201);
    projectId = upload.body.data.projectId as string;

    const usecases = await request(httpServer)
      .get(`/arc-api/v1/projects/${projectId}/usecases/`)
      .set(auth())
      .timeout(30_000)
      .expect(200);
    const usecaseIds: string[] = [];
    for (const group of usecases.body.data ?? []) {
      const inner: Array<{systemId: unknown}> = group.usecases ?? [];
      for (const uc of inner) usecaseIds.push(String(uc.systemId));
      if (inner.length === 0 && group.systemId) {
        usecaseIds.push(String(group.systemId));
      }
    }
    expect(usecaseIds.length).toBeGreaterThan(0);
    const components = await request(httpServer)
      .post(`/arc-api/v1/projects/${projectId}/usecases/components/query`)
      .set(auth())
      .send({systemIds: [usecaseIds[0]]})
      .timeout(60_000)
      .expect(200);
    const moduleIds = (components.body.data?.spfModules ?? []).map(
      (m: {systemId: unknown}) => String(m.systemId),
    );
    modules = await getModules([...new Set<string>(moduleIds)]);

    await request(httpServer)
      .post(`/arc-api/v1/projects/${projectId}/start-session`)
      .set(auth())
      .send({mode: 'DESIGNER'})
      .timeout(30_000)
      .expect(201);
  }, 600_000);

  afterAll(async () => {
    if (projectId) {
      await request(httpServer)
        .post(`/arc-api/v1/projects/${projectId}/discard-changes`)
        .set(auth())
        .send({});
      await request(httpServer)
        .post(`/arc-api/v1/projects/${projectId}/end-session`)
        .set(auth());
    }
    await teardownE2ETest(app);
  });

  it('every CKV of a module reports the module policy, matching GET ckv-parameters (REQ-POL-GET-01, REQ-POL-GET-03)', async () => {
    const withPolicy = modules.filter(
      m => m.ckvs.length > 0 && m.ckvs[0].supportedParameters.length > 0,
    );
    expect(withPolicy.length).toBeGreaterThan(0);

    for (const module of withPolicy.slice(0, 5)) {
      const policy = paramIds(module.ckvs[0].supportedParameters);
      for (const ckv of module.ckvs) {
        expect(paramIds(ckv.supportedParameters)).toEqual(policy);
      }
      expect(await getCkvPolicy(module.systemId)).toEqual(policy);
    }
  });

  it('GET ckv-parameters and tkv-parameters return 404 for an unknown module (REQ-POL-GET-03, REQ-POL-GET-04)', async () => {
    for (const path of ['ckv-parameters', 'tkv-parameters']) {
      await request(httpServer)
        .get(`${base()}/999999999/${path}`)
        .set(auth())
        .timeout(30_000)
        .expect(404);
    }
  });

  it('GET tkv-parameters lists every TKV with its parameters (REQ-POL-GET-04, REQ-POL-TKV-01)', async () => {
    const res = await request(httpServer)
      .get(`${base()}/${modules[0].systemId}/tkv-parameters`)
      .set(auth())
      .timeout(30_000)
      .expect(200);
    const tkvParameters = res.body.data.tkvParameters as Array<{
      tkvSystemId: string;
      parameters: ParamInfo[];
    }>;
    expect(Array.isArray(tkvParameters)).toBe(true);
    for (const tkv of tkvParameters) {
      expect(typeof tkv.tkvSystemId).toBe('string');
      expect(Array.isArray(tkv.parameters)).toBe(true);
    }
  });

  it('removing and re-adding a parameter updates the policy and every CKV, then commits (REQ-POL-CKV-05, REQ-POL-CKV-06, REQ-POL-XC-01)', async () => {
    const module = modules.find(
      m => m.ckvs.length > 0 && m.ckvs[0].supportedParameters.length >= 2,
    );
    expect(module).toBeDefined();
    const moduleId = module!.systemId;
    const policy = await getCkvPolicy(moduleId);
    const [target] = policy;

    const removed = await request(httpServer)
      .put(`${base()}/${moduleId}/ckv-parameters`)
      .set(auth())
      .send({parameterSystemIds: policy.filter(id => id !== target)})
      .timeout(30_000)
      .expect(200);
    expect(removed.body.data.removedParameterSystemIds).toEqual([target]);
    expect(removed.body.data.addedParameterSystemIds).toEqual([]);
    expect(removed.body.data.removedCkvSystemIds).toEqual([]);

    expect(await getCkvPolicy(moduleId)).toEqual(
      policy.filter(id => id !== target),
    );
    const [afterRemove] = await getModules([moduleId]);
    expect(afterRemove.ckvs).toHaveLength(module!.ckvs.length);
    for (const ckv of afterRemove.ckvs) {
      expect(paramIds(ckv.supportedParameters)).not.toContain(target);
    }

    const reAdded = await request(httpServer)
      .put(`${base()}/${moduleId}/ckv-parameters`)
      .set(auth())
      .send({parameterSystemIds: policy})
      .timeout(30_000)
      .expect(200);
    expect(reAdded.body.data.addedParameterSystemIds).toEqual([target]);
    expect(await getCkvPolicy(moduleId)).toEqual(policy);

    await request(httpServer)
      .post(`/arc-api/v1/projects/${projectId}/commit-changes`)
      .set(auth())
      .send({})
      .timeout(60_000)
      .expect(200);
    expect(await getCkvPolicy(moduleId)).toEqual(policy);
    const [afterCommit] = await getModules([moduleId]);
    for (const ckv of afterCommit.ckvs) {
      expect(paramIds(ckv.supportedParameters)).toEqual(policy);
    }
  }, 120_000);

  it('emptying the policy deletes every CKV; re-adding a parameter recreates the zero CKV (REQ-POL-CKV-07, REQ-POL-CKV-05)', async () => {
    const module = modules.find(
      m => m.ckvs.length > 0 && m.ckvs[0].supportedParameters.length > 0,
    );
    expect(module).toBeDefined();
    const moduleId = module!.systemId;
    const policy = await getCkvPolicy(moduleId);

    const removed = await request(httpServer)
      .put(`${base()}/${moduleId}/ckv-parameters`)
      .set(auth())
      .send({parameterSystemIds: []})
      .timeout(30_000)
      .expect(200);
    expect(
      [...(removed.body.data.removedParameterSystemIds as string[])].sort(),
    ).toEqual([...policy].sort());
    expect(removed.body.data.removedCkvSystemIds).toHaveLength(
      module!.ckvs.length,
    );
    expect(await getCkvPolicy(moduleId)).toEqual([]);
    const [afterRemove] = await getModules([moduleId]);
    expect(afterRemove.ckvs).toHaveLength(0);

    const added = await request(httpServer)
      .put(`${base()}/${moduleId}/ckv-parameters`)
      .set(auth())
      .send({parameterSystemIds: [policy[0]]})
      .timeout(30_000)
      .expect(200);
    expect(added.body.data.addedZeroCkvSystemId).toEqual(expect.any(String));
    const [afterAdd] = await getModules([moduleId]);
    expect(afterAdd.ckvs).toHaveLength(1);
    expect(afterAdd.ckvs[0].systemId).toBe(
      added.body.data.addedZeroCkvSystemId,
    );
    expect(paramIds(afterAdd.ckvs[0].supportedParameters)).toEqual([policy[0]]);
    expect(afterAdd.ckvs[0].keyValuePairs).toEqual([]);
  }, 120_000);
});

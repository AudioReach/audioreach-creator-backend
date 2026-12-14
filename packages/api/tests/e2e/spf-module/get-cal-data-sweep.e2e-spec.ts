/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

/**
 * Sweeps every valid GET cal-data combination present in the e2e fixture
 * (acdb_cal.acdb + workspaceFileXml.awsp):
 *   - SPF module CKV cal-data:   every module × every CKV
 *   - SPF module TKV tag-data:   every module × every tag × every TKV
 *   - Subgraph VCPM cal-data:    every subgraph × every VCPM CKV
 *
 * Failures are collected (not fail-fast) and printed grouped by cause so a
 * single run shows every broken scenario.
 */

import {describe, it, expect, beforeAll, afterAll} from '@jest/globals';
import request from 'supertest';
import type {INestApplication} from '@nestjs/common';
import {setupE2ETest, teardownE2ETest} from '../helpers/e2e-test-setup.js';
import {join, dirname} from 'path';
import {fileURLToPath} from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const CONCURRENCY = 8;
const MODULE_BATCH_SIZE = 50;
const PARSE_FAILURE_NAME = 'Failed to parse payload';

interface Combination {
  label: string;
  url: string;
}

interface Failure {
  label: string;
  url: string;
  status: number;
  reason: string;
}

async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  const workers = Array.from(
    {length: Math.min(limit, items.length)},
    async () => {
      while (next < items.length) {
        const index = next++;
        results[index] = await fn(items[index]);
      }
    },
  );
  await Promise.all(workers);
  return results;
}

function errorMessageOf(body: any): string {
  const errors: any[] = body?.errors ?? body?.issues ?? [];
  if (Array.isArray(errors) && errors.length > 0) {
    return errors
      .map(e => `${e.code ?? ''} ${e.message ?? JSON.stringify(e)}`.trim())
      .join(' | ');
  }
  return body?.message
    ? String(body.message)
    : JSON.stringify(body).slice(0, 300);
}

function reportFailures(family: string, total: number, failures: Failure[]) {
  console.log(
    `[Cal-Data Sweep] ${family}: ${total - failures.length}/${total} OK`,
  );
  if (failures.length === 0) return;
  const groups = new Map<string, Failure[]>();
  for (const f of failures) {
    const key = `${f.status} ${f.reason}`;
    groups.set(key, [...(groups.get(key) ?? []), f]);
  }
  const lines = [...groups.entries()]
    .sort((a, b) => b[1].length - a[1].length)
    .map(
      ([key, list]) =>
        `  [${list.length}x] ${key}\n` +
        list
          .slice(0, 5)
          .map(f => `      e.g. ${f.label} -> ${f.url}`)
          .join('\n'),
    );
  console.error(
    `[Cal-Data Sweep] ${family}: ${failures.length} failures\n${lines.join('\n')}`,
  );
}

describe('GET cal-data sweep over all fixture combinations', () => {
  let app: INestApplication;
  let httpServer: any;
  let authToken: string;
  let projectId: string;
  const ckvCombos: Combination[] = [];
  const tkvCombos: Combination[] = [];
  const vcpmCombos: Combination[] = [];
  /** Non-2xx responses from the listing calls used to discover combinations. */
  const discoveryFailures: string[] = [];

  const get = (url: string) =>
    request(httpServer)
      .get(url)
      .set('Authorization', `Bearer ${authToken}`)
      .timeout(60000);

  beforeAll(async () => {
    const setup = await setupE2ETest();
    app = setup.app;
    httpServer = setup.httpServer;
    authToken = setup.authToken;

    // The embedded app is init()-ed but not listening; supertest would then
    // re-listen the same http.Server per request, which breaks under
    // concurrency. Bind once so all requests share one port.
    if (typeof httpServer !== 'string' && !httpServer.listening) {
      await new Promise<void>(resolve => httpServer.listen(0, resolve));
    }

    const uploadResponse = await request(httpServer)
      .post('/arc-api/v1/projects/offline/upload-files')
      .set('Authorization', `Bearer ${authToken}`)
      .attach('acdbFile', join(__dirname, '../fixtures/acdb_cal.acdb'))
      .attach(
        'workspaceFile',
        join(__dirname, '../fixtures/workspaceFileXml.awsp'),
      )
      .timeout(300000);
    projectId = uploadResponse.body?.data?.projectId;
    if (!projectId) {
      throw new Error(
        `Upload failed: ${uploadResponse.status} ${JSON.stringify(uploadResponse.body)}`,
      );
    }
    const base = `/arc-api/v1/projects/${projectId}`;

    // Subgraphs
    const subgraphsResponse = await get(`${base}/subgraphs`);
    const subgraphs: any[] = subgraphsResponse.body?.data ?? [];
    const subgraphIds = subgraphs.map(s => String(s.systemId));

    // Modules (per subgraph) + VCPM CKVs (per subgraph)
    const moduleIds = new Set<string>();
    await mapWithConcurrency(subgraphIds, CONCURRENCY, async sgId => {
      const components = await get(`${base}/subgraphs/${sgId}/components`);
      if (components.status !== 200) {
        discoveryFailures.push(
          `components subgraph=${sgId}: ${components.status} ${errorMessageOf(components.body)}`,
        );
      }
      for (const m of components.body?.data?.spfModules ?? []) {
        if (m?.systemId !== undefined) moduleIds.add(String(m.systemId));
      }

      const vcpm = await get(`${base}/subgraphs/${sgId}/vcpm-ckv`);
      if (vcpm.status !== 200) {
        discoveryFailures.push(
          `vcpm-ckv subgraph=${sgId}: ${vcpm.status} ${errorMessageOf(vcpm.body)}`,
        );
      }
      const ckvIds = new Set<string>();
      for (const p of vcpm.body?.data?.configuredParams ?? []) {
        for (const c of p.associatedCkvs ?? []) ckvIds.add(c.ckvSystemId);
      }
      for (const ckvId of ckvIds) {
        vcpmCombos.push({
          label: `subgraph=${sgId} vcpmCkv=${ckvId}`,
          url: `${base}/subgraphs/${sgId}/vcpm-ckv/${ckvId}/cal-data`,
        });
      }
    });

    // CKVs and tags/TKVs per module
    const allModuleIds = [...moduleIds];
    for (let i = 0; i < allModuleIds.length; i += MODULE_BATCH_SIZE) {
      const batch = allModuleIds.slice(i, i + MODULE_BATCH_SIZE);
      const modulesResponse = await get(`${base}/spf-modules`).query({
        systemId: batch.join(','),
        include: 'ckvs,tags',
      });
      if (modulesResponse.status !== 200) {
        throw new Error(
          `spf-modules query failed: ${modulesResponse.status} ${JSON.stringify(modulesResponse.body).slice(0, 500)}`,
        );
      }
      for (const m of modulesResponse.body?.data ?? []) {
        const moduleLabel = `module=${m.systemId}(${m.name}, 0x${Number(m.naturalId).toString(16)})`;
        for (const ckv of m.ckvs ?? []) {
          ckvCombos.push({
            label: `${moduleLabel} ckv=${ckv.systemId}`,
            url: `${base}/spf-modules/${m.systemId}/cal-data/${ckv.systemId}`,
          });
        }
        for (const tag of m.tags ?? []) {
          for (const tkv of tag.tkvs ?? []) {
            tkvCombos.push({
              label: `${moduleLabel} tag=${tag.systemId}(${tag.tagName}) tkv=${tkv.systemId}`,
              url: `${base}/spf-modules/${m.systemId}/tag-data/${tag.systemId}/${tkv.systemId}`,
            });
          }
        }
      }
    }

    console.log(
      `[Cal-Data Sweep] subgraphs=${subgraphIds.length} modules=${moduleIds.size} ` +
        `ckvCombos=${ckvCombos.length} tkvCombos=${tkvCombos.length} vcpmCombos=${vcpmCombos.length}`,
    );
  }, 600000);

  afterAll(async () => {
    await teardownE2ETest(app);
  });

  async function sweep(family: string, combos: Combination[]) {
    let emptyCount = 0;
    const results = await mapWithConcurrency(
      combos,
      CONCURRENCY,
      async (combo): Promise<Failure | null> => {
        const res = await get(combo.url);
        const fail = (reason: string): Failure => ({
          label: combo.label,
          url: combo.url,
          status: res.status,
          reason,
        });
        if (res.status !== 200) return fail(errorMessageOf(res.body));
        const data = res.body?.data;
        if (!data) return fail('response has no data');
        const params: any[] = data.parameters ?? [];
        if (params.length === 0) emptyCount++;
        const unparsed = params.filter(
          p =>
            p.elements?.length === 1 &&
            p.elements[0].name === PARSE_FAILURE_NAME,
        );
        if (unparsed.length > 0) {
          return fail(
            `${PARSE_FAILURE_NAME} for params [${unparsed.map(p => p.name ?? p.systemId).join(', ')}]`,
          );
        }
        return null;
      },
    );
    const failures = results.filter((r): r is Failure => r !== null);
    if (emptyCount > 0) {
      console.log(
        `[Cal-Data Sweep] ${family}: ${emptyCount} combinations returned no parameters`,
      );
    }
    reportFailures(family, combos.length, failures);
    return failures;
  }

  it('discovers combinations without listing errors', () => {
    expect(discoveryFailures).toEqual([]);
  });

  it('SPF module CKV cal-data succeeds for every module × CKV', async () => {
    expect(ckvCombos.length).toBeGreaterThan(0);
    const failures = await sweep('CKV cal-data', ckvCombos);
    expect(failures).toEqual([]);
  }, 600000);

  it('SPF module TKV tag-data succeeds for every module × tag × TKV', async () => {
    expect(tkvCombos.length).toBeGreaterThan(0);
    const failures = await sweep('TKV tag-data', tkvCombos);
    expect(failures).toEqual([]);
  }, 600000);

  // The current fixture has no VCPM calibration (no VCCD/VCMK/VCKT/VCLU/VCDE
  // chunks in acdb_cal.acdb), so zero combinations is expected here; the
  // vcpm-ckv listing itself is still checked in the discovery test above.
  it('subgraph VCPM cal-data succeeds for every subgraph × VCPM CKV', async () => {
    if (vcpmCombos.length === 0) {
      console.log(
        '[Cal-Data Sweep] VCPM cal-data: fixture has no VCPM CKVs, nothing to sweep',
      );
      return;
    }
    const failures = await sweep('VCPM cal-data', vcpmCombos);
    expect(failures).toEqual([]);
  }, 600000);
});

/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import request from 'supertest';
import {join, dirname} from 'path';
import {fileURLToPath} from 'url';
import {jest} from '@jest/globals';
import type {INestApplication} from '@nestjs/common';
import {AcdbFileOrchestrator, type ParsedAcdb} from '@arc/core';
import {DataSourceProvider} from '../../../src/infrastructure-wrapper/database/providers/data-source-provider.js';
import type {ControlLinkFileIds, DataLinkFileIds} from './acdb-patch.helper.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ACDB_FIXTURE = join(__dirname, '../fixtures/acdb_cal.acdb');
const AWSP_FIXTURE = join(__dirname, '../fixtures/workspaceFileXml.awsp');

type HttpServer = Parameters<typeof request>[0];

/**
 * `describe` for specs that patch the parsed ACDB. The parser spy only
 * reaches an app running in this Jest process, so these specs are skipped
 * when USE_EXTERNAL_SERVER=true.
 */
export const describeInProcess =
  process.env.USE_EXTERNAL_SERVER === 'true' ? describe.skip : describe;

/** A fix option as the API sends it. */
export interface WireFixOption {
  /** Fix option ID, e.g. `resolve-upload-issue`. */
  id: string;
  /** Fix option kind from the code's context row, e.g. `RESOLVE`. */
  kind: string;
  /** Command type stored in the fix option, e.g. `CreateDataLinkCommand`. */
  commandType: string;
  /** Command payload stored in the fix option; IDs are strings. */
  commandPayload: Record<string, string>;
  /** Rendered fix option text. */
  description: string;
}

/** An issue as the API sends it, and as `files.upload_issues` stores it. */
export interface WireIssue {
  /** Issue code, e.g. `ARC-LINK-006`. */
  code: string;
  /** Severity, e.g. `ERROR` or `FATAL`. */
  severity: string;
  /** Category, e.g. `BLOCKING` or `DATA_LOSS`. */
  category?: string;
  /** Rendered message. */
  message: string;
  /** Issue params; upload issues carry `uploadIssueKey`. */
  params?: Record<string, string | number>;
  /** The impacted entity, when the issue names one through a reference. */
  impactedEntity?: {entityType: string; systemId: string; displayName: string};
  /** Fix options of the issue. */
  fixOptions?: WireFixOption[];
}

/** The result of `uploadPatchedFixture()`. */
export interface PatchedUpload<T> {
  /** The new project's ID. */
  projectId: string;
  /** The upload response body. */
  body: {data: {projectId: string | number}; issues?: WireIssue[]};
  /** What the patch returned. */
  patched: T;
}

/**
 * Uploads the fixture pair. The real ACDB parser runs; `patch` then changes
 * the parsed chunks before the upload uses them. The spy is removed after
 * the upload.
 */
export async function uploadPatchedFixture<T>(
  httpServer: HttpServer,
  authToken: string,
  patch: (parsed: ParsedAcdb) => T,
): Promise<PatchedUpload<T>> {
  const original = AcdbFileOrchestrator.prototype.parseACDB;
  let patched: {value: T} | undefined;
  const spy = jest
    .spyOn(AcdbFileOrchestrator.prototype, 'parseACDB')
    .mockImplementation(async function (
      this: AcdbFileOrchestrator,
      acdbRef: Parameters<AcdbFileOrchestrator['parseACDB']>[0],
    ): Promise<ParsedAcdb> {
      const parsed = await original.call(this, acdbRef);
      patched = {value: patch(parsed)};
      return parsed;
    });
  try {
    const response = await request(httpServer)
      .post('/arc-api/v1/projects/offline/upload-files')
      .set('Authorization', `Bearer ${authToken}`)
      .attach('acdbFile', ACDB_FIXTURE)
      .attach('workspaceFile', AWSP_FIXTURE)
      .timeout(300000);
    if (!response.body?.data?.projectId) {
      throw new Error(
        `Upload failed: ${response.status} ${JSON.stringify(response.body)}`,
      );
    }
    if (spy.mock.calls.length !== 1 || !patched) {
      throw new Error(
        `Expected one patched ACDB parse, got ${spy.mock.calls.length}`,
      );
    }
    return {
      projectId: String(response.body.data.projectId),
      body: response.body,
      patched: patched.value,
    };
  } finally {
    spy.mockRestore();
  }
}

/** The HTTP calls the upload issue specs make for one project. */
export interface UploadIssueApi {
  /** `POST /validate` with the given group. */
  validate(group: 'SAVE_FILE' | 'UPLOAD_FILE'): Promise<request.Response>;
  /**
   * `POST /upload-issues/fix` with the given key and fix option ID.
   * The runner resolves the command from the stored fix option; no session
   * management is needed from the caller (§5.9.7, MN-1).
   */
  fix(uploadIssueKey: string, fixOptionId: string): Promise<request.Response>;
  /**
   * `POST /start-session` in DESIGNER mode; expects 201. Used only to set up
   * the "open session blocks insert fix → 409" test case.
   */
  startSession(): Promise<void>;
  /**
   * `POST /end-session`; ends the session opened by `startSession()` so the
   * insert fixes after the 409 edge-case test can open their own.
   */
  endSession(): Promise<void>;
}

export function uploadIssueApi(
  httpServer: HttpServer,
  authToken: string,
  projectId: string,
): UploadIssueApi {
  const post = (path: string) =>
    request(httpServer)
      .post(`/arc-api/v1/projects/${projectId}/${path}`)
      .set('Authorization', `Bearer ${authToken}`)
      .timeout(120000);
  return {
    validate: group => post('validate').send({group}),
    fix: (uploadIssueKey, fixOptionId) =>
      post('upload-issues/fix').send({uploadIssueKey, fixOptionId}),
    startSession: async () => {
      await post('start-session').send({mode: 'DESIGNER'}).expect(201);
    },
    endSession: async () => {
      await post('end-session').send({}).expect(200);
    },
  };
}

/** The project's `files` row: status and stored upload issues. */
export interface StoredFileRow {
  /** systemId of the file. */
  fileSystemId: number;
  /** `files.open_status`, e.g. `READY`. */
  openStatus: string;
  /** `files.upload_issues` parsed; `[]` when the column is null. */
  uploadIssues: WireIssue[];
}

async function query<T>(
  app: INestApplication,
  sql: string,
  params: unknown[],
): Promise<T[]> {
  const dataSource = await app.get(DataSourceProvider).getDataSource();
  return (await dataSource.manager.query(sql, params)) as T[];
}

export async function readFileRow(
  app: INestApplication,
  projectId: string,
): Promise<StoredFileRow> {
  const rows = await query<{
    fileSystemId: number;
    openStatus: string;
    uploadIssues: string | null;
  }>(
    app,
    `SELECT system_id AS fileSystemId, open_status AS openStatus,
            upload_issues AS uploadIssues
       FROM files WHERE project_system_id = ?`,
    [Number(projectId)],
  );
  if (rows.length !== 1) {
    throw new Error(
      `Expected one file for project ${projectId}, got ${rows.length}`,
    );
  }
  const [row] = rows;
  return {
    fileSystemId: row.fileSystemId,
    openStatus: row.openStatus,
    uploadIssues: row.uploadIssues
      ? (JSON.parse(row.uploadIssues) as WireIssue[])
      : [],
  };
}

/** `data_links` rows of the file between the two ports. */
export function dataLinkRows(
  app: INestApplication,
  fileSystemId: number,
  sourcePortSystemId: string,
  destinationPortSystemId: string,
): Promise<{linkType: string}[]> {
  return query(
    app,
    `SELECT link_type AS linkType FROM data_links
      WHERE file_system_id = ? AND source_port_system_id = ?
        AND destination_port_system_id = ?`,
    [fileSystemId, Number(sourcePortSystemId), Number(destinationPortSystemId)],
  );
}

/** `control_links` rows of the file between the two control ports, in either order. */
export function controlLinkRows(
  app: INestApplication,
  fileSystemId: number,
  portASystemId: string,
  portBSystemId: string,
): Promise<{linkType: string; heapId: number}[]> {
  const a = Number(portASystemId);
  const b = Number(portBSystemId);
  return query(
    app,
    `SELECT link_type AS linkType, heap_id AS heapId FROM control_links
      WHERE file_system_id = ?
        AND ((nodeA_port_system_id = ? AND nodeB_port_system_id = ?)
          OR (nodeA_port_system_id = ? AND nodeB_port_system_id = ?))`,
    [fileSystemId, a, b, b, a],
  );
}

/** The one issue whose `params.uploadIssueKey` is `key`, if any. */
export function issueWithKey(
  issues: WireIssue[] | undefined,
  key: string,
): WireIssue | undefined {
  return (issues ?? []).find(issue => issue.params?.uploadIssueKey === key);
}

/** The `params.uploadIssueKey` values of the issues that have one. */
export function uploadIssueKeys(issues: WireIssue[] | undefined): string[] {
  return (issues ?? [])
    .map(issue => issue.params?.uploadIssueKey)
    .filter((key): key is string => typeof key === 'string');
}

/** The issue's fix option with this ID; throws when there is none. */
export function fixOptionWithId(issue: WireIssue, id: string): WireFixOption {
  const option = (issue.fixOptions ?? []).find(o => o.id === id);
  if (!option) {
    throw new Error(
      `${issue.code} has no fix option ${id}; has ${(issue.fixOptions ?? []).map(o => o.id).join(', ')}`,
    );
  }
  return option;
}

/** A file ID in hex as the record keys write it, e.g. `0x00001001`. */
export function hexId(value: number): string {
  return '0x' + value.toString(16).toUpperCase().padStart(8, '0');
}

/** `uploadIssueKey` of a module instance issue (`moduleRecordKey`). */
export function moduleIssueKey(code: string, instanceId: number): string {
  return `${code}:${hexId(instanceId)}`;
}

/** `uploadIssueKey` of a data link issue (`dataLinkRecordKey`). */
export function dataLinkIssueKey(code: string, ids: DataLinkFileIds): string {
  return (
    `${code}:${hexId(ids.sourceInstanceId)}:${hexId(ids.sourcePortId)}` +
    `->${hexId(ids.destinationInstanceId)}:${hexId(ids.destinationPortId)}`
  );
}

/**
 * `uploadIssueKey` of a control link issue (`controlLinkRecordKey`): the
 * smaller peer instance first; the smaller port first when both peers are
 * the same instance.
 */
export function controlLinkIssueKey(
  code: string,
  ids: ControlLinkFileIds,
): string {
  const one = {instance: ids.peer1InstanceId, port: ids.peer1PortId};
  const two = {instance: ids.peer2InstanceId, port: ids.peer2PortId};
  const oneFirst =
    one.instance < two.instance ||
    (one.instance === two.instance && one.port <= two.port);
  const [first, second] = oneFirst ? [one, two] : [two, one];
  return (
    `${code}:${hexId(first.instance)}:${hexId(first.port)}` +
    `<->${hexId(second.instance)}:${hexId(second.port)}`
  );
}

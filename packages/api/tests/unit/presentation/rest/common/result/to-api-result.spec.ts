/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {LegacyIssue, Result} from '@arc/core';
import {ISSUE_CODE, IssueSeverity, RESULT_KIND} from '@arc/core';
import {toApiResult} from '../../../../../../src/presentation/rest/common/result/to-api-result.js';

describe('toApiResult', () => {
  it("projects an 'ok' result without issues to {data} only (no issues field)", () => {
    const result: Result<number> = {kind: RESULT_KIND.Ok, data: 42};
    const api = toApiResult(result);
    expect(api).toEqual({data: 42});
    expect('success' in api).toBe(false);
    expect('message' in api).toBe(false);
    expect('issues' in api).toBe(false);
  });

  it("projects an 'ok' result with WARNING issues to {data, issues[]}", () => {
    const warning: LegacyIssue = {
      code: ISSUE_CODE.INSERT_FAILURE_SPF_MODULE,
      message: 'Module dropped',
      severity: IssueSeverity.Warning,
    };
    const result: Result<number> = {
      kind: RESULT_KIND.Ok,
      data: 7,
      issues: [warning],
    };
    const api = toApiResult(result);
    expect(api.data).toBe(7);
    expect(api.issues).toBeDefined();
    expect(api.issues).toHaveLength(1);
    expect(api.issues![0].code).toBe(ISSUE_CODE.INSERT_FAILURE_SPF_MODULE);
    expect(api.issues![0].severity).toBe(IssueSeverity.Warning);
  });

  it("projects a 'partial' result with ERROR issues to {data, issues[]}", () => {
    const errorIssue: LegacyIssue = {
      code: 'ENTITY_NOT_FOUND',
      message: 'Module 9 not found',
      severity: IssueSeverity.Error,
    };
    const result: Result<number[]> = {
      kind: RESULT_KIND.Partial,
      data: [1, 2, 3],
      issues: [errorIssue],
    };
    const api = toApiResult(result);
    expect(api.data).toEqual([1, 2, 3]);
    expect(api.issues).toHaveLength(1);
    expect(api.issues![0].code).toBe('ENTITY_NOT_FOUND');
  });

  it("projects an 'ok' result with an empty issues array to {data} only", () => {
    const result: Result<string> = {
      kind: RESULT_KIND.Ok,
      data: 'hello',
      issues: [],
    };
    const api = toApiResult(result);
    expect(api).toEqual({data: 'hello'});
    expect('issues' in api).toBe(false);
  });

  it("throws when given a 'fail' result — programming contract violation", () => {
    const failIssue: LegacyIssue = {
      code: 'ENTITY_NOT_FOUND',
      message: 'Project not found',
      severity: IssueSeverity.Error,
    };
    const result: Result<number> = {
      kind: RESULT_KIND.Fail,
      issues: [failIssue],
    };
    expect(() => toApiResult(result)).toThrow(
      'toApiResult received a fail Result',
    );
  });
});

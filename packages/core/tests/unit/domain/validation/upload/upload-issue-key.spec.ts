/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {describe, expect, it} from '@jest/globals';
import {
  buildUploadIssueKey,
  insertFailureRecordKey,
  recordKeyOf,
} from '../../../../../src/domain/validation/upload/upload-issue-key.js';

describe('upload issue key', () => {
  it('joins the code and the record key with a colon', () => {
    expect(buildUploadIssueKey('ARC-LINK-006', '0x1001:0x2->0x1002:0x1')).toBe(
      'ARC-LINK-006:0x1001:0x2->0x1002:0x1',
    );
  });

  it('returns everything after the first colon as the record key', () => {
    expect(recordKeyOf('ARC-LINK-006:0x1001:0x2->0x1002:0x1')).toBe(
      '0x1001:0x2->0x1002:0x1',
    );
  });

  it('gives back the record key it was built from', () => {
    const recordKey = '0x00004001';
    expect(
      recordKeyOf(buildUploadIssueKey('ARC-INSERT-MOD-001', recordKey)),
    ).toBe(recordKey);
  });

  it('returns an empty record key when the key has no colon', () => {
    expect(recordKeyOf('ARC-LINK-006')).toBe('');
  });

  it('keys a refused row by its systemId in hex', () => {
    expect(
      buildUploadIssueKey('ARC-INSERT-MOD-001', insertFailureRecordKey(0x4001)),
    ).toBe('ARC-INSERT-MOD-001:0x00004001');
  });
});

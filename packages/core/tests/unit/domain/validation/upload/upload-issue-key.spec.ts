/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {describe, expect, it} from '@jest/globals';
import {ISSUE_CODE} from '../../../../../src/shared/issues/operational-codes.js';
import {
  buildUploadIssueKey,
  controlLinkRecordKey,
  dataLinkRecordKey,
  insertFailureRecordKey,
  moduleRecordKey,
  recordKeyOf,
} from '../../../../../src/domain/validation/upload/upload-issue-key.js';

describe('upload issue key', () => {
  it('joins the code and the record key with a colon', () => {
    expect(
      buildUploadIssueKey(
        ISSUE_CODE.LINK_DATA_DUPLICATE,
        '0x1001:0x2->0x1002:0x1',
      ),
    ).toBe(`${ISSUE_CODE.LINK_DATA_DUPLICATE}:0x1001:0x2->0x1002:0x1`);
  });

  it('returns everything after the first colon as the record key', () => {
    expect(
      recordKeyOf(`${ISSUE_CODE.LINK_DATA_DUPLICATE}:0x1001:0x2->0x1002:0x1`),
    ).toBe('0x1001:0x2->0x1002:0x1');
  });

  it('gives back the record key it was built from', () => {
    const recordKey = '0x00004001';
    expect(
      recordKeyOf(
        buildUploadIssueKey(ISSUE_CODE.INSERT_FAILURE_SPF_MODULE, recordKey),
      ),
    ).toBe(recordKey);
  });

  it('returns an empty record key when the key has no colon', () => {
    expect(recordKeyOf(ISSUE_CODE.LINK_DATA_DUPLICATE)).toBe('');
  });

  it('keys a refused row by its systemId in hex', () => {
    expect(
      buildUploadIssueKey(
        ISSUE_CODE.INSERT_FAILURE_SPF_MODULE,
        insertFailureRecordKey(0x4001),
      ),
    ).toBe(`${ISSUE_CODE.INSERT_FAILURE_SPF_MODULE}:0x00004001`);
  });
});

describe('moduleRecordKey', () => {
  it('is the module instance ID in hex', () => {
    expect(moduleRecordKey(0x1001)).toBe('0x00001001');
  });
});

describe('dataLinkRecordKey', () => {
  it('names the source and destination instance and port in hex', () => {
    expect(
      dataLinkRecordKey({
        sourceInstanceId: 0x1001,
        sourcePortId: 0x2,
        destinationInstanceId: 0x1002,
        destinationPortId: 0x1,
      }),
    ).toBe('0x00001001:0x00000002->0x00001002:0x00000001');
  });

  it('gives different keys for the two directions of a link', () => {
    const forward = dataLinkRecordKey({
      sourceInstanceId: 0x1001,
      sourcePortId: 0x2,
      destinationInstanceId: 0x1002,
      destinationPortId: 0x1,
    });
    const backward = dataLinkRecordKey({
      sourceInstanceId: 0x1002,
      sourcePortId: 0x1,
      destinationInstanceId: 0x1001,
      destinationPortId: 0x2,
    });
    expect(forward).not.toBe(backward);
  });
});

describe('controlLinkRecordKey', () => {
  it('puts the smaller peer instance first', () => {
    expect(
      controlLinkRecordKey({
        peer1InstanceId: 0x405,
        peer1PortId: 0x5,
        peer2InstanceId: 0x102,
        peer2PortId: 0x1,
      }),
    ).toBe('0x00000102:0x00000001<->0x00000405:0x00000005');
  });

  it('gives the same key whichever peer comes first', () => {
    const oneWay = controlLinkRecordKey({
      peer1InstanceId: 0x102,
      peer1PortId: 0x1,
      peer2InstanceId: 0x405,
      peer2PortId: 0x5,
    });
    const otherWay = controlLinkRecordKey({
      peer1InstanceId: 0x405,
      peer1PortId: 0x5,
      peer2InstanceId: 0x102,
      peer2PortId: 0x1,
    });
    expect(oneWay).toBe(otherWay);
  });

  it('puts the smaller port first when both peers are the same instance', () => {
    expect(
      controlLinkRecordKey({
        peer1InstanceId: 0x102,
        peer1PortId: 0x7,
        peer2InstanceId: 0x102,
        peer2PortId: 0x3,
      }),
    ).toBe('0x00000102:0x00000003<->0x00000102:0x00000007');
  });

  it('gives back the record key through an upload issue key', () => {
    const recordKey = controlLinkRecordKey({
      peer1InstanceId: 0x102,
      peer1PortId: 0x1,
      peer2InstanceId: 0x405,
      peer2PortId: 0x5,
    });
    expect(
      recordKeyOf(
        buildUploadIssueKey(ISSUE_CODE.LINK_CONTROL_DUPLICATE, recordKey),
      ),
    ).toBe(recordKey);
  });
});

/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {BinaryUtils} from '../../../shared/utilities/binary-utils.js';

/**
 * Keys that link a stored upload issue to its fix (§5.9.3).
 *
 * An upload issue key is `${code}:${recordKey}`. The record key is built from
 * the file's own IDs for the record, so it is the same in the stored issue's
 * `params.uploadIssueKey` and in its fix option's payload. Record key
 * functions are added here by the sections that use them (type 3: §5.9.6;
 * modules: §7.1; data and control links: §9).
 */

/** Builds the upload issue key for one record: the code, a colon, the record key. */
export function buildUploadIssueKey(code: string, recordKey: string): string {
  return `${code}:${recordKey}`;
}

/** The record key part of an upload issue key: everything after the first colon ('' when there is none). */
export function recordKeyOf(uploadIssueKey: string): string {
  const separator = uploadIssueKey.indexOf(':');
  return separator === -1 ? '' : uploadIssueKey.slice(separator + 1);
}

/**
 * Record key of a row the DB refused during upload (§5.9.6): the systemId the
 * builder gave the row, in hex. The systemId is unique in the file, and no DB
 * row has it, because the row was never inserted.
 */
export function insertFailureRecordKey(systemId: number): string {
  return BinaryUtils.toHexString(systemId);
}

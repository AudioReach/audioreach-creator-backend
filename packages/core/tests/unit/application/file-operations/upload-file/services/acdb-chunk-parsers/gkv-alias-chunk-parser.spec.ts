/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {describe, it, expect} from '@jest/globals';
import {GkvAliasChunkParser} from '../../../../../../../src/application/file-operations/upload-file/services/acdb-chunk-parsers/gkv-alias-chunk-parser.js';
import {DatapoolChunk} from '../../../../../../../src/application/file-operations/shared/acdb-chunks/datapool-chunk.js';
import {
  ACDB_RAW_CHUNK_TYPES,
  PARSED_CHUNK_TYPES,
} from '../../../../../../../src/application/file-operations/shared/constants/chunk-types.js';
import type {ChunkParseContext} from '../../../../../../../src/application/file-operations/upload-file/models/chunk-parse-context.js';
import type {ValidationIssue} from '../../../../../../../src/domain/validation/issue.js';
import {IssueSeverity} from '../../../../../../../src/shared/issues/index.js';
import {
  KeyValue,
  KeyValuePairList,
} from '../../../../../../../src/shared/types/key-value-pair.js';

/** Datapool payload for one alias: [uint32 innerLen][ASCII + NUL]. */
function aliasPayload(alias: string): Uint8Array {
  const text = new TextEncoder().encode(`${alias}\0`);
  const payload = new Uint8Array(4 + text.length);
  new DataView(payload.buffer).setUint32(0, text.length, true);
  payload.set(text, 4);
  return payload;
}

/** One key table with a single key; each GKV is [keyId, value, offset]. */
function galsChunk(gkvs: Array<[number, number, number]>): Uint8Array {
  const view = new DataView(new ArrayBuffer(12 + gkvs.length * 12));
  view.setUint32(0, 1, true);
  view.setUint32(4, 1, true);
  view.setUint32(8, gkvs.length, true);
  gkvs.forEach(([keyId, value, offset], i) => {
    view.setUint32(12 + i * 12, keyId, true);
    view.setUint32(16 + i * 12, value, true);
    view.setUint32(20 + i * 12, offset, true);
  });
  return new Uint8Array(view.buffer);
}

function parse(
  gkvs: Array<[number, number, number]>,
  aliases: string[],
): {
  chunk: ReturnType<GkvAliasChunkParser['parse']>;
  issues: ValidationIssue[];
} {
  const datapool = new DatapoolChunk();
  aliases.forEach((alias, i) => {
    datapool.payloads.push(aliasPayload(alias));
    datapool.offsets.push(i * 0x100);
  });
  const issues: ValidationIssue[] = [];
  const context: ChunkParseContext = {
    rawChunks: new Map([[ACDB_RAW_CHUNK_TYPES.GKV_ALIAS, galsChunk(gkvs)]]),
    parsedChunks: new Map([[PARSED_CHUNK_TYPES.DATAPOOL, datapool]]),
    dataLossIssues: issues,
  };
  return {chunk: new GkvAliasChunkParser().parse(context), issues};
}

const gkv = (keyId: number, value: number) =>
  new KeyValuePairList([new KeyValue(keyId, value)]);

describe('GkvAliasChunkParser', () => {
  it('parses distinct GKVs without data-loss issues', () => {
    const {chunk, issues} = parse(
      [
        [0xa1, 1, 0x000],
        [0xa1, 2, 0x100],
      ],
      ['10 | Playback', '11'],
    );

    expect(issues).toHaveLength(0);
    expect(chunk.getAlias(gkv(0xa1, 1))).toEqual({
      usecaseId: 10,
      usecaseName: 'Playback',
    });
    expect(chunk.getAlias(gkv(0xa1, 2))).toEqual({usecaseId: 11});
    expect(chunk.entries()).toHaveLength(2);
  });

  it('warns on a repeated GKV and keeps the last alias', () => {
    const {chunk, issues} = parse(
      [
        [0xa1, 1, 0x000],
        [0xa1, 1, 0x100],
      ],
      ['10 | Playback', '12 | Record'],
    );

    expect(chunk.entries()).toHaveLength(1);
    expect(chunk.getAlias(gkv(0xa1, 1))).toEqual({
      usecaseId: 12,
      usecaseName: 'Record',
    });
    expect(issues).toHaveLength(1);
    expect(issues[0].code).toBe('ARC-INSERT-UC-003');
    expect(issues[0].severity).toBe(IssueSeverity.Warning);
    expect(issues[0].message).toContain('"10 | Playback"');
    expect(issues[0].message).toContain('"12 | Record"');
  });
});

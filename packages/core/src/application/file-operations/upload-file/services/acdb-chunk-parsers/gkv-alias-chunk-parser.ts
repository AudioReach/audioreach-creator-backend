/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {
  ACDB_RAW_CHUNK_TYPES,
  PARSED_CHUNK_TYPES,
} from '../../../shared/constants/chunk-types.js';
import {BaseChunkParser} from './base-chunk-parser.js';
import {
  GkvAliasChunk,
  type GkvAliasEntry,
} from '../../../shared/acdb-chunks/gkv-alias-chunk.js';
import type {ChunkParseContext} from '../../models/chunk-parse-context.js';
import {BinaryUtils} from '../../../../../shared/utilities/binary-utils.js';
import {
  KeyValue,
  KeyValuePairList,
} from '../../../../../shared/types/key-value-pair.js';
import type {DatapoolChunk} from '../../../shared/acdb-chunks/datapool-chunk.js';
import type {ValidationIssue} from '../../../../../domain/validation/issue.js';
import {newInsertFailureIssue} from '../../../../../domain/validation/insert-failures/insert-failure.factory.js';

const TEXT_DECODER = new TextDecoder('ascii');
const ALIAS_SEPARATOR = ' | ';

function describeAlias(entry: GkvAliasEntry): string {
  return entry.usecaseName === undefined
    ? `${entry.usecaseId}`
    : `${entry.usecaseId}${ALIAS_SEPARATOR}${entry.usecaseName}`;
}

/**
 * DATA_LOSS issue for a GKV listed twice in GALS: only one alias per GKV
 * can be stored, so the earlier one is replaced by the repeat.
 */
export function duplicateGkvAliasIssue(
  kvpl: KeyValuePairList,
  previous: GkvAliasEntry,
  repeated: GkvAliasEntry,
): ValidationIssue {
  const gkv = kvpl.keyValueList
    .map(
      kv =>
        `${BinaryUtils.toHexString(kv.keyId)}:${BinaryUtils.toHexString(kv.value)}`,
    )
    .join(', ');
  return newInsertFailureIssue(
    'DuplicateUseCaseAliasNotImported',
    repeated.usecaseId,
    `GKV [${gkv}]: alias "${describeAlias(previous)}" is replaced by repeated alias "${describeAlias(repeated)}"; only the last occurrence is kept`,
  );
}

/**
 * Parser for the GKV alias chunk (GALS).
 * Maps each key-vector (KeyValuePairList) to a GkvAliasEntry containing
 * a usecaseId and optional usecaseName.
 *
 * The chunk is optional — returns an empty GkvAliasChunk when absent.
 *
 * Chunk format:
 *   GkvAliasChunk = NumKeyTables GkvAliasTable+
 *   GkvAliasTable = NumKeys NumGkvs GkvTable+
 *   GkvTable = (numKeys × [keyId uint32, keyVal uint32]) datapoolOffset uint32
 *
 * Datapool payload at datapoolOffset (outer size header already stripped by DatapoolChunk):
 *   [uint32 innerStringLen][ASCII string bytes]
 *   ASCII string format: "usecaseId" or "usecaseId | usecaseName\0"
 */
export class GkvAliasChunkParser extends BaseChunkParser<GkvAliasChunk> {
  readonly chunkType = PARSED_CHUNK_TYPES.GKV_ALIAS_DATA;

  parse(context: ChunkParseContext): GkvAliasChunk {
    const chunk = new GkvAliasChunk();

    const rawData = context.rawChunks?.get(ACDB_RAW_CHUNK_TYPES.GKV_ALIAS);
    if (!rawData) {
      return chunk;
    }

    const datapoolChunk = context.parsedChunks?.get(
      PARSED_CHUNK_TYPES.DATAPOOL,
    ) as DatapoolChunk | undefined;

    if (!datapoolChunk) {
      throw new Error(
        'DATAPOOL chunk not found in context for GKV alias parsing',
      );
    }

    const view = new DataView(
      rawData.buffer,
      rawData.byteOffset,
      rawData.byteLength,
    );
    let pos = 0;
    const dataLossIssues = context.dataLossIssues ?? [];

    try {
      const numKeyTables = BinaryUtils.readUint32(view, pos);
      pos += BinaryUtils.SIZEOF_UINT32;

      for (let t = 0; t < numKeyTables; t++) {
        const numKeys = BinaryUtils.readUint32(view, pos);
        pos += BinaryUtils.SIZEOF_UINT32;

        const numGkvs = BinaryUtils.readUint32(view, pos);
        pos += BinaryUtils.SIZEOF_UINT32;

        for (let g = 0; g < numGkvs; g++) {
          const keyValues = this.readKeyValues(view, pos, numKeys);
          pos += numKeys * 2 * BinaryUtils.SIZEOF_UINT32;

          const datapoolOffset = BinaryUtils.readUint32(view, pos);
          pos += BinaryUtils.SIZEOF_UINT32;

          const kvpl = new KeyValuePairList(keyValues);
          const payload = datapoolChunk.getDataAtOffset(datapoolOffset);
          if (!payload) {
            throw new Error(
              `GKV alias: no datapool entry at offset 0x${datapoolOffset.toString(16)}`,
            );
          }
          const entry = this.resolveAlias(payload, datapoolOffset);
          const previous = chunk.getAlias(kvpl);
          if (previous) {
            dataLossIssues.push(duplicateGkvAliasIssue(kvpl, previous, entry));
          }
          chunk.setAlias(kvpl, entry);
        }
      }
    } catch (error) {
      throw new Error(
        `Failed to parse GALS chunk: ${error instanceof Error ? error.message : 'Unknown error'}`,
      );
    }

    return chunk;
  }

  private readKeyValues(
    view: DataView,
    pos: number,
    numKeys: number,
  ): KeyValue[] {
    const keyValues: KeyValue[] = [];
    for (let k = 0; k < numKeys; k++) {
      const keyId = BinaryUtils.readUint32(view, pos);
      pos += BinaryUtils.SIZEOF_UINT32;
      const keyVal = BinaryUtils.readUint32(view, pos);
      pos += BinaryUtils.SIZEOF_UINT32;
      keyValues.push(new KeyValue(keyId, keyVal));
    }
    return keyValues;
  }

  private resolveAlias(
    payload: Uint8Array,
    datapoolOffset: number,
  ): GkvAliasEntry {
    if (payload.length < BinaryUtils.SIZEOF_UINT32) {
      throw new Error(
        `GKV alias at datapool offset 0x${datapoolOffset.toString(16)} is ${payload.length} bytes, too short for its string length`,
      );
    }

    // Skip inner string-length uint32, decode remainder as ASCII
    const raw = TEXT_DECODER.decode(
      payload.subarray(BinaryUtils.SIZEOF_UINT32),
    );
    const alias = raw.split('\0')[0];

    const sepIdx = alias.indexOf(ALIAS_SEPARATOR);
    const rawId = sepIdx === -1 ? alias : alias.slice(0, sepIdx);
    const usecaseId = Number.parseInt(rawId, 10);
    if (Number.isNaN(usecaseId)) {
      throw new Error(
        `GKV alias "${alias}" at datapool offset 0x${datapoolOffset.toString(16)} does not start with a numeric use case id`,
      );
    }

    if (sepIdx === -1) {
      return {usecaseId};
    }

    return {
      usecaseId,
      usecaseName: alias.slice(sepIdx + ALIAS_SEPARATOR.length),
    };
  }
}

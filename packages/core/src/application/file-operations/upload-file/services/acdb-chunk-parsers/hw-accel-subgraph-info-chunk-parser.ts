/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {BaseChunkParser} from './base-chunk-parser.js';
import type {ChunkParseContext} from '../../models/chunk-parse-context.js';
import type {DatapoolChunk} from '../../../shared/acdb-chunks/datapool-chunk.js';
import {
  decodeHwAccelSubgraphInfo,
  type HwAccelSubgraphInfoChunk,
} from '../../../shared/acdb-chunks/hw-accel-subgraph-info-chunk.js';
import {
  PARSED_CHUNK_TYPES,
  ACDB_RAW_CHUNK_TYPES,
} from '../../../shared/constants/chunk-types.js';

/**
 * Parses HASI (hardware-accelerated params per subgraph) through the
 * datapool. Nothing from it is stored: save derives HASI from the module
 * definitions, and upload reports what the derivation does not reproduce.
 */
export class HwAccelSubgraphInfoChunkParser extends BaseChunkParser<HwAccelSubgraphInfoChunk> {
  readonly chunkType = PARSED_CHUNK_TYPES.HW_ACCEL_SUBGRAPH_INFO;

  parse(context: ChunkParseContext): HwAccelSubgraphInfoChunk {
    const hasi = context.rawChunks?.get(
      ACDB_RAW_CHUNK_TYPES.HW_ACCEL_SUBGRAPH_INFO,
    );
    const datapool = context.parsedChunks?.get(PARSED_CHUNK_TYPES.DATAPOOL) as
      | DatapoolChunk
      | undefined;
    if (!hasi || !datapool) {
      throw new Error(
        'HASI: the HASI chunk and the parsed datapool are required',
      );
    }
    return decodeHwAccelSubgraphInfo(hasi, datapool);
  }
}

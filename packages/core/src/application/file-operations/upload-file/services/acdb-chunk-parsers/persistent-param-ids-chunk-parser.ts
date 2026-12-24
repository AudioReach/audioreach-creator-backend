/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {BinaryUtils} from '../../../../../shared/utilities/binary-utils.js';
import {BaseChunkParser} from './base-chunk-parser.js';
import type {ChunkParseContext} from '../../models/chunk-parse-context.js';
import type {DatapoolChunk} from '../../../shared/acdb-chunks/datapool-chunk.js';
import {
  PARSED_CHUNK_TYPES,
  ACDB_RAW_CHUNK_TYPES,
} from '../../../shared/constants/chunk-types.js';
import {GLOBAL_PROPERTY_ID_PERSISTENT_PIDS} from '../../../shared/constants/global-property-ids.js';

export interface PersistentParamIdsChunk {
  chunkType: 'PERSISTENT_PARAM_IDS';
  /** Persistent parameter ids, in file order. */
  paramIds: number[];
}

/**
 * Parses PPTC (persistent parameter id table) together with GPRO (global
 * properties).
 *
 * PPTC = NumPids Pid+ (uint32 LE).
 * GPRO = NumProperties (PropertyId DatapoolOffset)+ (uint32 LE).
 *
 * The only known global property is the persistent pid list
 * ({@link GLOBAL_PROPERTY_ID_PERSISTENT_PIDS}), whose datapool payload is a
 * byte copy of the PPTC payload. Save regenerates GPRO from the PPTC list,
 * so this parser throws on any other property, on a repeated property, or
 * on a GPRO payload that differs from PPTC.
 */
export class PersistentParamIdsChunkParser extends BaseChunkParser<PersistentParamIdsChunk> {
  readonly chunkType = PARSED_CHUNK_TYPES.PERSISTENT_PARAM_IDS;

  parse(context: ChunkParseContext): PersistentParamIdsChunk {
    const pptc = context.rawChunks?.get(ACDB_RAW_CHUNK_TYPES.PERSISTENT_PIDS);
    const gpro = context.rawChunks?.get(ACDB_RAW_CHUNK_TYPES.GLOBAL_PROPERTIES);
    const datapool = context.parsedChunks?.get(PARSED_CHUNK_TYPES.DATAPOOL) as
      | DatapoolChunk
      | undefined;
    if (!pptc || !gpro || !datapool) {
      throw new Error(
        'PERSISTENT_PARAM_IDS: PPTC, GPRO and the parsed datapool are required',
      );
    }

    const paramIds = this.parsePptc(pptc);
    this.checkGlobalProperties(gpro, pptc, datapool);
    return {chunkType: 'PERSISTENT_PARAM_IDS', paramIds};
  }

  private parsePptc(pptc: Uint8Array): number[] {
    const view = new DataView(pptc.buffer, pptc.byteOffset, pptc.byteLength);
    if (pptc.length < BinaryUtils.SIZEOF_UINT32) {
      throw new Error(`PPTC: chunk is ${pptc.length} bytes, too short`);
    }
    const count = BinaryUtils.readUint32(view, 0);
    const expected = (count + 1) * BinaryUtils.SIZEOF_UINT32;
    if (pptc.length !== expected) {
      throw new Error(
        `PPTC: ${count} pids need ${expected} bytes, chunk has ${pptc.length}`,
      );
    }
    const paramIds: number[] = [];
    for (let i = 1; i <= count; i++) {
      paramIds.push(
        BinaryUtils.readUint32(view, i * BinaryUtils.SIZEOF_UINT32),
      );
    }
    if (new Set(paramIds).size !== paramIds.length) {
      throw new Error('PPTC: the persistent pid list has duplicates');
    }
    return paramIds;
  }

  private checkGlobalProperties(
    gpro: Uint8Array,
    pptc: Uint8Array,
    datapool: DatapoolChunk,
  ): void {
    const view = new DataView(gpro.buffer, gpro.byteOffset, gpro.byteLength);
    if (gpro.length < BinaryUtils.SIZEOF_UINT32) {
      throw new Error(`GPRO: chunk is ${gpro.length} bytes, too short`);
    }
    const count = BinaryUtils.readUint32(view, 0);
    const expected = (1 + count * 2) * BinaryUtils.SIZEOF_UINT32;
    if (gpro.length !== expected) {
      throw new Error(
        `GPRO: ${count} properties need ${expected} bytes, chunk has ${gpro.length}`,
      );
    }
    if (count !== 1) {
      throw new Error(
        `GPRO: expected exactly the persistent pid property, found ${count} properties`,
      );
    }
    const propertyId = BinaryUtils.readUint32(view, 4);
    const offset = BinaryUtils.readUint32(view, 8);
    if (propertyId !== GLOBAL_PROPERTY_ID_PERSISTENT_PIDS) {
      throw new Error(
        `GPRO: unsupported global property 0x${propertyId.toString(16)}`,
      );
    }
    const payload = datapool.getDataAtOffset(offset);
    if (!payload) {
      throw new Error(
        `GPRO: no datapool entry at offset 0x${offset.toString(16)}`,
      );
    }
    if (
      payload.length !== pptc.length ||
      payload.some((byte, i) => byte !== pptc[i])
    ) {
      throw new Error(
        'GPRO: the persistent pid property payload differs from the PPTC chunk',
      );
    }
  }
}

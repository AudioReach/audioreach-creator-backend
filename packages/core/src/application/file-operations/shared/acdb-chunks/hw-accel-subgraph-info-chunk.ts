/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {BinaryUtils} from '../../../../shared/utilities/binary-utils.js';
import type {DatapoolChunk} from './datapool-chunk.js';

/**
 * HASI memory types. The file stores one per subgraph; save always writes
 * {@link HW_ACCEL_MEM_TYPE_BOTH}, which is the default for a new subgraph.
 */
export const HW_ACCEL_MEM_TYPE_DEFAULT = 0;
export const HW_ACCEL_MEM_TYPE_CMA = 1;
export const HW_ACCEL_MEM_TYPE_BOTH = 2;
const HW_ACCEL_MEM_TYPES = new Set([
  HW_ACCEL_MEM_TYPE_DEFAULT,
  HW_ACCEL_MEM_TYPE_CMA,
  HW_ACCEL_MEM_TYPE_BOTH,
]);

/** One hardware-accelerated parameter of one module instance. */
export interface HwAccelPair {
  instanceId: number;
  paramId: number;
}

export interface HwAccelSubgraphEntry {
  subgraphId: number;
  memType: number;
  pairs: HwAccelPair[];
}

export interface HwAccelSubgraphInfoChunk {
  chunkType: 'HW_ACCEL_SUBGRAPH_INFO';
  /** Subgraph entries, in file order. */
  subgraphs: HwAccelSubgraphEntry[];
}

/** A subgraph's module instances, as input to the derivation. */
export interface HwAccelSubgraphModules {
  subgraphId: number;
  instances: readonly {instanceId: number; moduleId: number}[];
}

const ENTRY_WORDS = 3;

/**
 * HASI = NumSubgraphs (SubgraphId MemType DatapoolOffset)+ (uint32 LE).
 * Each datapool entry = NumPairs (InstanceId ParamId)+ (uint32 LE).
 *
 * Throws on a size mismatch, an unknown memory type, a repeated subgraph,
 * a missing datapool entry or a repeated pair.
 */
export function decodeHwAccelSubgraphInfo(
  hasi: Uint8Array,
  datapool: DatapoolChunk,
): HwAccelSubgraphInfoChunk {
  const view = new DataView(hasi.buffer, hasi.byteOffset, hasi.byteLength);
  if (hasi.length < BinaryUtils.SIZEOF_UINT32) {
    throw new Error(`HASI: chunk is ${hasi.length} bytes, too short`);
  }
  const count = BinaryUtils.readUint32(view, 0);
  const expected = (1 + count * ENTRY_WORDS) * BinaryUtils.SIZEOF_UINT32;
  if (hasi.length !== expected) {
    throw new Error(
      `HASI: ${count} subgraphs need ${expected} bytes, chunk has ${hasi.length}`,
    );
  }

  const subgraphs: HwAccelSubgraphEntry[] = [];
  const seen = new Set<number>();
  for (let i = 0; i < count; i++) {
    const base = (1 + i * ENTRY_WORDS) * BinaryUtils.SIZEOF_UINT32;
    const subgraphId = BinaryUtils.readUint32(view, base);
    const memType = BinaryUtils.readUint32(view, base + 4);
    const offset = BinaryUtils.readUint32(view, base + 8);
    const sg = BinaryUtils.toHexString(subgraphId);
    if (seen.has(subgraphId)) {
      throw new Error(`HASI: subgraph ${sg} appears twice`);
    }
    seen.add(subgraphId);
    if (!HW_ACCEL_MEM_TYPES.has(memType)) {
      throw new Error(
        `HASI: subgraph ${sg} has unknown memory type ${memType}`,
      );
    }
    const payload = datapool.getDataAtOffset(offset);
    if (!payload) {
      throw new Error(
        `HASI: subgraph ${sg} has no datapool entry at offset ${BinaryUtils.toHexString(offset)}`,
      );
    }
    subgraphs.push({subgraphId, memType, pairs: decodePairs(payload, sg)});
  }
  return {chunkType: 'HW_ACCEL_SUBGRAPH_INFO', subgraphs};
}

function decodePairs(payload: Uint8Array, sg: string): HwAccelPair[] {
  const view = new DataView(
    payload.buffer,
    payload.byteOffset,
    payload.byteLength,
  );
  if (payload.length < BinaryUtils.SIZEOF_UINT32) {
    throw new Error(`HASI: subgraph ${sg} has a ${payload.length}-byte entry`);
  }
  const count = BinaryUtils.readUint32(view, 0);
  const expected = (1 + count * 2) * BinaryUtils.SIZEOF_UINT32;
  if (payload.length !== expected) {
    throw new Error(
      `HASI: subgraph ${sg} lists ${count} pairs in ${payload.length} bytes, expected ${expected}`,
    );
  }
  const pairs: HwAccelPair[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < count; i++) {
    const instanceId = BinaryUtils.readUint32(view, 4 + i * 8);
    const paramId = BinaryUtils.readUint32(view, 8 + i * 8);
    const key = hwAccelPairKey({instanceId, paramId});
    if (seen.has(key)) {
      throw new Error(`HASI: subgraph ${sg} lists pair ${key} twice`);
    }
    seen.add(key);
    pairs.push({instanceId, paramId});
  }
  return pairs;
}

export function hwAccelPairKey(pair: HwAccelPair): string {
  return `${BinaryUtils.toHexString(pair.instanceId)}:${BinaryUtils.toHexString(pair.paramId)}`;
}

/**
 * Derives HASI from the module definitions: each module instance of a
 * subgraph contributes one pair per parameter its definition flags as
 * hardware accelerated. Subgraphs without pairs are left out. Subgraphs
 * ascend by id, pairs by instance id then param id, and the memory type is
 * {@link HW_ACCEL_MEM_TYPE_BOTH}.
 *
 * @param hwAccelParamIds module id → ids of its hardware-accelerated params
 */
export function deriveHwAccelSubgraphInfo(
  subgraphs: readonly HwAccelSubgraphModules[],
  hwAccelParamIds: ReadonlyMap<number, readonly number[]>,
): HwAccelSubgraphEntry[] {
  const seen = new Set<number>();
  const entries: HwAccelSubgraphEntry[] = [];
  for (const {subgraphId, instances} of subgraphs) {
    if (seen.has(subgraphId)) {
      throw new Error(
        `HASI: subgraph ${BinaryUtils.toHexString(subgraphId)} appears twice`,
      );
    }
    seen.add(subgraphId);
    const pairs = instances.flatMap(({instanceId, moduleId}) =>
      (hwAccelParamIds.get(moduleId) ?? []).map(paramId => ({
        instanceId,
        paramId,
      })),
    );
    if (pairs.length === 0) continue;
    pairs.sort((a, b) => a.instanceId - b.instanceId || a.paramId - b.paramId);
    entries.push({subgraphId, memType: HW_ACCEL_MEM_TYPE_BOTH, pairs});
  }
  return entries.sort((a, b) => a.subgraphId - b.subgraphId);
}

/** Writes HASI, adding each subgraph's pair list to the datapool. */
export function encodeHwAccelSubgraphInfo(
  entries: readonly HwAccelSubgraphEntry[],
  datapool: DatapoolChunk,
): Uint8Array {
  const words: number[] = [entries.length];
  for (const entry of entries) {
    const pairWords = [
      entry.pairs.length,
      ...entry.pairs.flatMap(p => [p.instanceId, p.paramId]),
    ];
    words.push(
      entry.subgraphId,
      entry.memType,
      datapool.addOrReuse(uint32Bytes(pairWords)),
    );
  }
  return uint32Bytes(words);
}

function uint32Bytes(words: readonly number[]): Uint8Array {
  const buffer = new Uint8Array(words.length * BinaryUtils.SIZEOF_UINT32);
  const view = new DataView(buffer.buffer);
  for (const [i, word] of words.entries()) {
    BinaryUtils.writeUint32(view, i * BinaryUtils.SIZEOF_UINT32, word);
  }
  return buffer;
}

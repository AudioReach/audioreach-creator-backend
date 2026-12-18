/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {PARAM_ID_VOICE_SG_TAGGED_MODULES} from '../../../../../domain/entities/definitions/spf-ids.js';

/** A voice-tagged module listed in an SG's VCPM config. */
export interface VcpmConfigTaggedModule {
  tagId: number;
  moduleInstanceId: number;
}

/** Decoded PARAM_ID_VOICE_SG_CONFIG payload for one subgraph. */
export interface DecodedVcpmConfig {
  subgraphId: number;
  taggedModules: VcpmConfigTaggedModule[];
}

const U32 = 4;
/** NumSG, SGID, NumParams, PID, ParamSize, NumTaggedModules */
const VCPM_CONFIG_HEADER_SIZE = 6 * U32;

/**
 * Handles parsing of VCPM (Voice Call Processing Manager) configuration properties from binary data.
 */
export class VcpmConfigProperty {
  /** Raw VCPM configuration data */
  readonly configData: Uint8Array;

  private constructor(configData: Uint8Array) {
    this.configData = configData;
  }

  /**
   * Create VcpmConfigProperty from binary payload
   */
  static fromPayload(payload: Uint8Array): VcpmConfigProperty {
    // For VCPM config, we store the raw payload as-is
    // eslint-disable-next-line unicorn/prefer-spread -- Uint8Array.slice() is more efficient than spread for typed arrays
    return new VcpmConfigProperty(payload.slice());
  }

  /**
   * Get the raw configuration data
   */
  getRawData(): Uint8Array {
    // eslint-disable-next-line unicorn/prefer-spread -- Uint8Array.slice() is more efficient than spread for typed arrays
    return this.configData.slice();
  }

  /**
   * Get the size of the configuration data
   */
  getDataSize(): number {
    return this.configData.length;
  }

  /**
   * Check if configuration data is empty
   */
  isEmpty(): boolean {
    return this.configData.length === 0;
  }

  /**
   * Decode the payload. Layout (all u32 LE):
   * NumSG=1, SGID, NumParams=1, PID=PARAM_ID_VOICE_SG_TAGGED_MODULES,
   * ParamSize=4+8N, N, {tagId, moduleInstanceId}×N.
   * Throws when the payload does not match this layout exactly.
   */
  decode(): DecodedVcpmConfig {
    const data = this.configData;
    if (data.length < VCPM_CONFIG_HEADER_SIZE) {
      throw new Error(
        `VCPM config payload is ${data.length} bytes; at least ${VCPM_CONFIG_HEADER_SIZE} are required`,
      );
    }
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    const u32 = (index: number) => view.getUint32(index * U32, true);
    const [numSubgraphs, subgraphId, numParams, paramId, paramSize, count] = [
      u32(0),
      u32(1),
      u32(2),
      u32(3),
      u32(4),
      u32(5),
    ];
    if (numSubgraphs !== 1) {
      throw new Error(
        `VCPM config lists ${numSubgraphs} subgraphs; exactly 1 is supported`,
      );
    }
    if (numParams !== 1) {
      throw new Error(
        `VCPM config for subgraph 0x${subgraphId.toString(16)} has ${numParams} params; exactly 1 is supported`,
      );
    }
    if (paramId !== PARAM_ID_VOICE_SG_TAGGED_MODULES) {
      throw new Error(
        `VCPM config for subgraph 0x${subgraphId.toString(16)} has param 0x${paramId.toString(16)}; expected 0x${PARAM_ID_VOICE_SG_TAGGED_MODULES.toString(16)}`,
      );
    }
    const expectedParamSize = U32 + count * 2 * U32;
    if (
      paramSize !== expectedParamSize ||
      data.length !== VCPM_CONFIG_HEADER_SIZE - U32 + paramSize
    ) {
      throw new Error(
        `VCPM config for subgraph 0x${subgraphId.toString(16)} has ${count} tagged modules, param size ${paramSize} and payload size ${data.length}; they do not match`,
      );
    }
    const taggedModules: VcpmConfigTaggedModule[] = [];
    for (let i = 0; i < count; i++) {
      const base = VCPM_CONFIG_HEADER_SIZE / U32 + i * 2;
      taggedModules.push({tagId: u32(base), moduleInstanceId: u32(base + 1)});
    }
    return {subgraphId, taggedModules};
  }

  /** Encode a VCPM config payload for one subgraph (inverse of decode). */
  static encode(config: DecodedVcpmConfig): Uint8Array {
    const count = config.taggedModules.length;
    const data = new Uint8Array(VCPM_CONFIG_HEADER_SIZE + count * 2 * U32);
    const view = new DataView(data.buffer);
    const words = [
      1,
      config.subgraphId,
      1,
      PARAM_ID_VOICE_SG_TAGGED_MODULES,
      U32 + count * 2 * U32,
      count,
      ...config.taggedModules.flatMap(m => [m.tagId, m.moduleInstanceId]),
    ];
    for (const [index, word] of words.entries()) {
      view.setUint32(index * U32, word, true);
    }
    return data;
  }
}

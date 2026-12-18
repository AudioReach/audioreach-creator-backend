/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {BinaryUtils} from '../../../../../shared/utilities/binary-utils.js';
import {BaseChunkParser} from './base-chunk-parser.js';
import type {ChunkParseContext} from '../../models/chunk-parse-context.js';
import {
  PARSED_CHUNK_TYPES,
  ACDB_RAW_CHUNK_TYPES,
} from '../../../shared/constants/chunk-types.js';

/** The only MODM structure version the save path writes. */
export const MODULE_MANAGER_STRUCT_VERSION = 1;

export interface ModuleManagerCapi {
  moduleType: number;
  moduleId: number;
  fileNameLen: number;
  tagLen: number;
  errorCode: number;
  fileName: string;
  tag: string;
}

export interface ModuleManagerRegistration {
  interfaceType: number;
  interfaceVersion: number;
  capi: ModuleManagerCapi;
}

export interface ModuleManagerChunk {
  chunkType: 'MODULE_MANAGER';
  registrations: Map<number, Map<number, ModuleManagerRegistration>>;
}

/** Fixed bytes of one registration entry before its file name and tag. */
const REG_FIXED_SIZE = 20;
/** ProcIDModRegDataSize ProcID NumMIDs StructVersion. */
const PROC_HEADER_SIZE = 16;

type Registrations = Map<number, ModuleManagerRegistration>;

/**
 * Parses MODM.
 *
 * MODM = NumProcIDs ProcIDModRegDataEntry+
 *   ProcIDModRegDataEntry = ProcIDModRegDataSize ProcID NumMIDs StructVersion
 *                           ModRegDataEntry+
 *   ModRegDataEntry = ModRegDataSize InterfaceType(u16) InterfaceVersion(u16)
 *                     ModuleType(u32) ModuleId(u32) FileNameLen(u16)
 *                     TagLen(u16) ErrorCode(u32) FileName Tag Padding
 *
 * A ProcIDModRegDataEntry may carry trailing padding after its last
 * registration (ProcIDModRegDataSize covers it); the parser skips it. Save
 * writes no such padding, so a file that has it does not round-trip byte for
 * byte.
 */
export class ModuleManagerChunkParser extends BaseChunkParser<ModuleManagerChunk> {
  readonly chunkType = PARSED_CHUNK_TYPES.MODULE_MANAGER;

  private readonly decoder = new TextDecoder('utf8', {fatal: true});

  parse(context: ChunkParseContext): ModuleManagerChunk {
    if (!context.rawChunks) {
      throw new Error('rawChunks not found in context');
    }

    const data = context.rawChunks.get(ACDB_RAW_CHUNK_TYPES.MODULE_MANAGER);
    if (!data) {
      throw new Error('MODULE_MANAGER raw chunk not found in context');
    }

    const registrations = new Map<number, Registrations>();
    if (data.length === 0) {
      return {chunkType: 'MODULE_MANAGER', registrations};
    }

    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    const numProcIds = view.getUint32(0, true);
    let pos = BinaryUtils.SIZEOF_UINT32;
    for (let i = 0; i < numProcIds; i++) {
      pos = this.parseProcessor(view, data, pos, registrations);
    }

    if (pos !== data.length) {
      throw new Error(
        `MODULE_MANAGER: parsed ${pos} of ${data.length} bytes, the chunk has trailing data`,
      );
    }

    return {chunkType: 'MODULE_MANAGER', registrations};
  }

  /** Parses one ProcIDModRegDataEntry and returns the position after it. */
  private parseProcessor(
    view: DataView,
    data: Uint8Array,
    start: number,
    registrations: Map<number, Registrations>,
  ): number {
    if (start + PROC_HEADER_SIZE > data.length) {
      throw new Error(
        `MODULE_MANAGER: processor entry at byte ${start} is truncated, the chunk has ${data.length} bytes`,
      );
    }
    const procSize = view.getUint32(start, true);
    const procId = view.getUint32(start + 4, true);
    const payloadEnd = start + BinaryUtils.SIZEOF_UINT32 + procSize;
    if (payloadEnd > data.length) {
      throw new Error(
        `MODULE_MANAGER: processor 0x${procId.toString(16)} declares ${procSize} payload bytes, past the end of the ${data.length}-byte chunk`,
      );
    }
    const numMIds = view.getUint32(start + 8, true);
    const structVersion = view.getUint32(start + 12, true);
    if (structVersion !== MODULE_MANAGER_STRUCT_VERSION) {
      throw new Error(
        `MODULE_MANAGER: processor 0x${procId.toString(16)} has structure version ${structVersion}, only ${MODULE_MANAGER_STRUCT_VERSION} is supported`,
      );
    }
    if (registrations.has(procId)) {
      throw new Error(
        `MODULE_MANAGER: processor 0x${procId.toString(16)} appears twice`,
      );
    }

    const modules: Registrations = new Map();
    let pos = start + PROC_HEADER_SIZE;
    if (pos > payloadEnd) {
      throw new Error(
        `MODULE_MANAGER: processor 0x${procId.toString(16)} declares ${procSize} payload bytes, too few for its header`,
      );
    }
    for (let j = 0; j < numMIds; j++) {
      pos = this.parseRegistration(
        view,
        data,
        pos,
        payloadEnd,
        procId,
        modules,
      );
    }

    // Any bytes left before payloadEnd are trailing padding.
    registrations.set(procId, modules);
    return payloadEnd;
  }

  /** Parses one ModRegDataEntry and returns the position after it. */
  private parseRegistration(
    view: DataView,
    data: Uint8Array,
    start: number,
    payloadEnd: number,
    procId: number,
    modules: Registrations,
  ): number {
    const owner = `processor 0x${procId.toString(16)}`;
    if (start + BinaryUtils.SIZEOF_UINT32 > payloadEnd) {
      throw new Error(
        `MODULE_MANAGER: a registration on ${owner} starts past the processor's declared payload`,
      );
    }
    const regSize = view.getUint32(start, true);
    const reg = start + BinaryUtils.SIZEOF_UINT32;
    if (regSize < REG_FIXED_SIZE || reg + regSize > payloadEnd) {
      throw new Error(
        `MODULE_MANAGER: a ${regSize}-byte registration on ${owner} does not fit its ${REG_FIXED_SIZE}-byte header or the processor's declared payload`,
      );
    }
    const interfaceType = view.getUint16(reg, true);
    const interfaceVersion = view.getUint16(reg + 2, true);
    const moduleType = view.getUint32(reg + 4, true);
    const moduleId = view.getUint32(reg + 8, true);
    const fileNameLen = view.getUint16(reg + 12, true);
    const tagLen = view.getUint16(reg + 14, true);
    const errorCode = view.getUint32(reg + 16, true);

    const where = `module 0x${moduleId.toString(16)} on ${owner}`;
    if (REG_FIXED_SIZE + fileNameLen + tagLen > regSize) {
      throw new Error(
        `MODULE_MANAGER: ${where} overruns its ${regSize}-byte entry`,
      );
    }
    if (modules.has(moduleId)) {
      throw new Error(`MODULE_MANAGER: ${where} is registered twice`);
    }

    const nameStart = reg + REG_FIXED_SIZE;
    const tagStart = nameStart + fileNameLen;
    modules.set(moduleId, {
      interfaceType,
      interfaceVersion,
      capi: {
        moduleType,
        moduleId,
        fileNameLen,
        tagLen,
        errorCode,
        fileName: this.decoder.decode(data.subarray(nameStart, tagStart)),
        tag: this.decoder.decode(data.subarray(tagStart, tagStart + tagLen)),
      },
    });
    return reg + regSize;
  }
}

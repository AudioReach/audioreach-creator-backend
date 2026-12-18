/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {ModuleManagerDownloadModel} from '../../../../ports/persistence/query-services/bulk-read/bulk-read-query-service.js';
import {MODULE_MANAGER_STRUCT_VERSION} from '../../../upload-file/services/acdb-chunk-parsers/module-manager-chunk-parser.js';
import {BinaryUtils} from '../../../../../shared/utilities/binary-utils.js';

/** Fixed bytes of one registration entry before its file name and tag. */
const REG_FIXED_SIZE = 20;
const UINT16_MAX = 0xff_ff;

/**
 * Serializes the MODM chunk (module manager registrations).
 *
 * MODM = NumProcIDs ProcIDModRegDataEntry+
 *   ProcIDModRegDataEntry = ProcIDModRegDataSize ProcID NumMIDs StructVersion
 *                           ModRegDataEntry+
 *   ModRegDataEntry = ModRegDataSize InterfaceType(u16) InterfaceVersion(u16)
 *                     ModuleType(u32) ModuleId(u32) FileNameLen(u16)
 *                     TagLen(u16) ErrorCode(u32) FileName Tag Padding
 *
 * ModRegDataSize includes the padding that aligns each entry to 4 bytes.
 * Processors are written in order of first appearance and modules in the
 * order given (stored system id, which is the order of the opened file).
 * An empty list writes NumProcIDs = 0.
 */
export class ModuleManagerChunkSerializer {
  private readonly encoder = new TextEncoder();

  serialize(entries: readonly ModuleManagerDownloadModel[]): Uint8Array {
    const byProc = new Map<number, ModuleManagerDownloadModel[]>();
    for (const entry of entries) {
      let list = byProc.get(entry.processorNaturalId);
      if (!list) {
        list = [];
        byProc.set(entry.processorNaturalId, list);
      }
      if (list.some(e => e.moduleNaturalId === entry.moduleNaturalId)) {
        throw new Error(
          `MODM: module 0x${entry.moduleNaturalId.toString(16)} is registered twice on processor 0x${entry.processorNaturalId.toString(16)}`,
        );
      }
      list.push(entry);
    }

    const parts: Uint8Array[] = [this.uint32s([byProc.size])];
    for (const [procId, list] of byProc) {
      const regs = list.map(entry => this.registration(entry));
      const payloadSize =
        3 * BinaryUtils.SIZEOF_UINT32 +
        regs.reduce((sum, reg) => sum + reg.length, 0);
      parts.push(
        this.uint32s([
          payloadSize,
          procId,
          list.length,
          MODULE_MANAGER_STRUCT_VERSION,
        ]),
        ...regs,
      );
    }
    return this.joinParts(parts);
  }

  /** One ModRegDataEntry, including its leading size and trailing padding. */
  private registration(entry: ModuleManagerDownloadModel): Uint8Array {
    const fileName = this.encoder.encode(entry.fileName);
    const tag = this.encoder.encode(entry.tag);
    const where = `module 0x${entry.moduleNaturalId.toString(16)}`;
    if (fileName.length > UINT16_MAX || tag.length > UINT16_MAX) {
      throw new Error(`MODM: ${where} has a file name or tag over 65535 bytes`);
    }
    for (const [name, value] of [
      ['interface type', entry.interfaceType],
      ['interface version', entry.interfaceVersion],
    ] as const) {
      if (!Number.isInteger(value) || value < 0 || value > UINT16_MAX) {
        throw new Error(`MODM: ${where} has ${name} ${value}, not a uint16`);
      }
    }

    const unpadded = REG_FIXED_SIZE + fileName.length + tag.length;
    const regSize = Math.ceil(unpadded / 4) * 4;
    const buffer = new Uint8Array(BinaryUtils.SIZEOF_UINT32 + regSize);
    const view = new DataView(buffer.buffer);
    view.setUint32(0, regSize, true);
    view.setUint16(4, entry.interfaceType, true);
    view.setUint16(6, entry.interfaceVersion, true);
    view.setUint32(8, entry.moduleType, true);
    view.setUint32(12, entry.moduleNaturalId, true);
    view.setUint16(16, fileName.length, true);
    view.setUint16(18, tag.length, true);
    view.setUint32(20, entry.errorCode, true);
    buffer.set(fileName, 24);
    buffer.set(tag, 24 + fileName.length);
    return buffer;
  }

  private uint32s(words: readonly number[]): Uint8Array {
    const buffer = new Uint8Array(words.length * BinaryUtils.SIZEOF_UINT32);
    const view = new DataView(buffer.buffer);
    for (const [i, word] of words.entries()) {
      BinaryUtils.writeUint32(view, i * BinaryUtils.SIZEOF_UINT32, word);
    }
    return buffer;
  }

  private joinParts(parts: readonly Uint8Array[]): Uint8Array {
    const out = new Uint8Array(parts.reduce((sum, p) => sum + p.length, 0));
    let pos = 0;
    for (const part of parts) {
      out.set(part, pos);
      pos += part.length;
    }
    return out;
  }
}

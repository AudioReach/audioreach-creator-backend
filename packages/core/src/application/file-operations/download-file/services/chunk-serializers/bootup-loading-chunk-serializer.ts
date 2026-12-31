/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {BootUpModuleDownloadModel} from '../../../../ports/persistence/query-services/bulk-read/bulk-read-query-service.js';
import {BinaryUtils} from '../../../../../shared/utilities/binary-utils.js';

/**
 * Serializes the BTUP chunk (modules loaded at boot-up).
 *
 * BTUP = NumProcIDs (ProcID NumMIDs ModuleID+)* (uint32 LE).
 *
 * Processors and modules are written in the order given (processor id,
 * then module definition order). An empty list writes NumProcIDs = 0.
 */
export class BootUpLoadingChunkSerializer {
  serialize(entries: readonly BootUpModuleDownloadModel[]): Uint8Array {
    const byProc = new Map<number, number[]>();
    for (const entry of entries) {
      let mids = byProc.get(entry.processorNaturalId);
      if (!mids) {
        mids = [];
        byProc.set(entry.processorNaturalId, mids);
      }
      if (mids.includes(entry.moduleNaturalId)) {
        throw new Error(
          `BTUP: module 0x${entry.moduleNaturalId.toString(16)} appears twice on processor 0x${entry.processorNaturalId.toString(16)}`,
        );
      }
      mids.push(entry.moduleNaturalId);
    }

    const words: number[] = [byProc.size];
    for (const [procId, mids] of byProc) {
      words.push(procId, mids.length, ...mids);
    }
    const buffer = new Uint8Array(words.length * BinaryUtils.SIZEOF_UINT32);
    const view = new DataView(buffer.buffer);
    for (const [i, word] of words.entries()) {
      BinaryUtils.writeUint32(view, i * BinaryUtils.SIZEOF_UINT32, word);
    }
    return buffer;
  }
}

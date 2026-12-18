/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {DatapoolChunk} from '../../../shared/acdb-chunks/datapool-chunk.js';
import {GLOBAL_PROPERTY_ID_PERSISTENT_PIDS} from '../../../shared/constants/global-property-ids.js';
import {BinaryUtils} from '../../../../../shared/utilities/binary-utils.js';

export interface PersistentParamIdsSerializationResult {
  pptc: Uint8Array;
  gpro: Uint8Array;
}

/**
 * Serializes PPTC (NumPids Pid+, ascending) and GPRO, whose only property
 * is the persistent pid list: (1, GLOBAL_PROPERTY_ID_PERSISTENT_PIDS,
 * datapool offset of a copy of the PPTC payload).
 */
export class PersistentParamIdsChunkSerializer {
  serialize(
    paramIds: readonly number[],
    datapool: DatapoolChunk,
  ): PersistentParamIdsSerializationResult {
    const sorted = [...paramIds].sort((a, b) => a - b);
    const pptc = this.words([sorted.length, ...sorted]);
    const offset = datapool.addOrReuse(pptc);
    const gpro = this.words([1, GLOBAL_PROPERTY_ID_PERSISTENT_PIDS, offset]);
    return {pptc, gpro};
  }

  private words(values: readonly number[]): Uint8Array {
    const buffer = new Uint8Array(values.length * BinaryUtils.SIZEOF_UINT32);
    const view = new DataView(buffer.buffer);
    for (const [i, value] of values.entries()) {
      BinaryUtils.writeUint32(view, i * BinaryUtils.SIZEOF_UINT32, value);
    }
    return buffer;
  }
}

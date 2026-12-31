/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {describe, it, expect} from '@jest/globals';
import {PersistentParamIdsChunkSerializer} from '../../../../../../../src/application/file-operations/download-file/services/chunk-serializers/persistent-param-ids-chunk-serializer.js';
import {DatapoolChunk} from '../../../../../../../src/application/file-operations/shared/acdb-chunks/datapool-chunk.js';
import {GLOBAL_PROPERTY_ID_PERSISTENT_PIDS} from '../../../../../../../src/application/file-operations/shared/constants/global-property-ids.js';
import {BinaryUtils} from '../../../../../../../src/shared/utilities/binary-utils.js';

function words(bytes: Uint8Array): number[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out: number[] = [];
  for (let i = 0; i < bytes.length; i += BinaryUtils.SIZEOF_UINT32) {
    out.push(BinaryUtils.readUint32(view, i));
  }
  return out;
}

describe('PersistentParamIdsChunkSerializer', () => {
  it('writes the pids in the given (upload file) order, not sorted', () => {
    const datapool = new DatapoolChunk();
    const {pptc} = new PersistentParamIdsChunkSerializer().serialize(
      [0x20, 0x10],
      datapool,
    );

    expect(words(pptc)).toEqual([2, 0x20, 0x10]);
  });

  it('points GPRO at a datapool copy of the PPTC payload', () => {
    const datapool = new DatapoolChunk();
    const {pptc, gpro} = new PersistentParamIdsChunkSerializer().serialize(
      [0x20, 0x10],
      datapool,
    );

    const [count, propertyId, offset] = words(gpro);
    expect(count).toBe(1);
    expect(propertyId).toBe(GLOBAL_PROPERTY_ID_PERSISTENT_PIDS);
    expect(datapool.getDataAtOffset(offset!)).toEqual(pptc);
  });

  it('writes NumPids = 0 for an empty list', () => {
    const {pptc} = new PersistentParamIdsChunkSerializer().serialize(
      [],
      new DatapoolChunk(),
    );

    expect(words(pptc)).toEqual([0]);
  });
});

/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {BinaryUtils} from '../../../../../shared/utilities/binary-utils.js';
import {
  MODULE_PROP_ID_CTRL_HEAP_ID,
  MODULE_PROP_ID_CTRL_LINK_INTENTS,
} from '../../../../../domain/entities/definitions/spf-ids.js';

/**
 * Extract heapId from control link properties map.
 *
 * Every control link must carry the heap property: it is stored as is and
 * written back on save, so a missing one is an error, not a default.
 */
export function extractHeapId(properties: Map<number, Uint8Array>): number {
  const heapIdData = properties.get(MODULE_PROP_ID_CTRL_HEAP_ID);

  if (!heapIdData) {
    throw new Error(
      `Control link has no heap property (0x${MODULE_PROP_ID_CTRL_HEAP_ID.toString(16)})`,
    );
  }
  if (heapIdData.length < BinaryUtils.SIZEOF_UINT32) {
    throw new Error(
      `Control link heap property (0x${MODULE_PROP_ID_CTRL_HEAP_ID.toString(16)}) is ${heapIdData.length} bytes, expected ${BinaryUtils.SIZEOF_UINT32}`,
    );
  }

  const view = new DataView(
    heapIdData.buffer,
    heapIdData.byteOffset,
    heapIdData.byteLength,
  );
  return BinaryUtils.readUint32(view, 0);
}

/**
 * Extract intents array from control link properties map.
 *
 * Every control link must carry the intents property (a link without intents
 * has a count of 0); save always writes it. A missing or malformed one is an
 * error.
 */
export function extractIntents(properties: Map<number, Uint8Array>): number[] {
  const intentsData = properties.get(MODULE_PROP_ID_CTRL_LINK_INTENTS);

  if (!intentsData) {
    throw new Error(
      `Control link has no intents property (0x${MODULE_PROP_ID_CTRL_LINK_INTENTS.toString(16)})`,
    );
  }

  const label = `Control link intents property (0x${MODULE_PROP_ID_CTRL_LINK_INTENTS.toString(16)})`;
  if (intentsData.length < BinaryUtils.SIZEOF_UINT32) {
    throw new Error(
      `${label} is ${intentsData.length} bytes, too short to read the count`,
    );
  }

  const view = new DataView(
    intentsData.buffer,
    intentsData.byteOffset,
    intentsData.byteLength,
  );
  let pos = 0;

  const count = BinaryUtils.readUint32(view, pos);
  pos += BinaryUtils.SIZEOF_UINT32;

  const expectedLength =
    BinaryUtils.SIZEOF_UINT32 + count * BinaryUtils.SIZEOF_UINT32;
  if (intentsData.length < expectedLength) {
    throw new Error(
      `${label} is too short: expected ${expectedLength} bytes for ${count} intents, got ${intentsData.length}`,
    );
  }

  const intents: number[] = [];
  for (let i = 0; i < count; i++) {
    intents.push(BinaryUtils.readUint32(view, pos));
    pos += BinaryUtils.SIZEOF_UINT32;
  }

  return intents;
}

/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {
  SpfModuleDefinitionDownloadModel,
  SubgraphDownloadModel,
} from '../../../../ports/persistence/query-services/bulk-read/bulk-read-query-service.js';
import type {DatapoolChunk} from '../../../shared/acdb-chunks/datapool-chunk.js';
import {
  deriveHwAccelSubgraphInfo,
  encodeHwAccelSubgraphInfo,
} from '../../../shared/acdb-chunks/hw-accel-subgraph-info-chunk.js';

const HW_ACCEL_FLAG = 'isHwAccel';

/**
 * Serializes HASI, derived from the subgraph module instances and the
 * params their module definitions flag `isHwAccel`. Nothing about HASI is
 * stored; upload reports what of the file's HASI this does not reproduce.
 */
export class HwAccelSubgraphInfoChunkSerializer {
  serialize(
    subgraphs: readonly SubgraphDownloadModel[],
    definitions: readonly SpfModuleDefinitionDownloadModel[],
    datapool: DatapoolChunk,
  ): Uint8Array {
    const hwAccelParamIds = new Map<number, number[]>();
    for (const def of definitions) {
      const ids = def.params
        .filter(p =>
          p.flagAttributes.some(
            f => f.name === HW_ACCEL_FLAG && f.value === 'true',
          ),
        )
        .map(p => p.paramNaturalId);
      if (ids.length > 0) hwAccelParamIds.set(def.naturalId, ids);
    }
    const entries = deriveHwAccelSubgraphInfo(
      subgraphs.map(sg => ({
        subgraphId: sg.naturalId,
        instances: sg.modules.map(m => ({
          instanceId: m.instanceNaturalId,
          moduleId: m.moduleNaturalId,
        })),
      })),
      hwAccelParamIds,
    );
    return encodeHwAccelSubgraphInfo(entries, datapool);
  }
}

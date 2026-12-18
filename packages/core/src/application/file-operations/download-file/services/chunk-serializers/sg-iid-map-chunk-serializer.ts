/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {
  ContainerDownloadModel,
  SubgraphDownloadModel,
} from '../../../../ports/persistence/query-services/bulk-read/bulk-read-query-service.js';
import {CONTAINER_PROP_ID_PROC_DOMAIN} from '../../../../../domain/entities/definitions/container/container-property-ids.js';
import {BinaryUtils} from '../../../../../shared/utilities/binary-utils.js';

/** Instance id → module id, for one processor of one subgraph. */
type InstanceMap = Map<number, number>;

/**
 * Serializes the SGIT chunk (subgraph → processor → module instance map).
 *
 * Layout (all uint32, little endian):
 *   NumSubgraphs
 *   per subgraph (ascending id):
 *     SubgraphId, NumProcessors, PayloadSize (bytes of the processor list)
 *     per processor (ascending proc domain):
 *       ProcDomain, NumInstances
 *       per instance (ascending instance id): ModuleId, InstanceId
 *
 * The processor of a module instance is the PROC_DOMAIN property of its
 * container. The chunk holds no offsets and is derived entirely from the
 * subgraph module lists, so it is rebuilt on every save.
 */
export class SgIidMapChunkSerializer {
  serialize(
    subgraphs: readonly SubgraphDownloadModel[],
    containers: readonly ContainerDownloadModel[],
  ): Uint8Array {
    const procDomains = this.procDomainsByContainer(containers);
    const bySubgraph = new Map<number, Map<number, InstanceMap>>();
    for (const subgraph of subgraphs) {
      if (bySubgraph.has(subgraph.naturalId)) {
        throw new Error(
          `SGIT: subgraph 0x${subgraph.naturalId.toString(16)} appears twice in the download data`,
        );
      }
      bySubgraph.set(
        subgraph.naturalId,
        this.groupByProc(subgraph, procDomains),
      );
    }

    const words: number[] = [bySubgraph.size];
    for (const sgId of [...bySubgraph.keys()].sort((a, b) => a - b)) {
      const procs = bySubgraph.get(sgId)!;
      const procWords: number[] = [];
      for (const proc of [...procs.keys()].sort((a, b) => a - b)) {
        const instances = procs.get(proc)!;
        procWords.push(proc, instances.size);
        for (const iid of [...instances.keys()].sort((a, b) => a - b)) {
          procWords.push(instances.get(iid)!, iid);
        }
      }
      words.push(
        sgId,
        procs.size,
        procWords.length * BinaryUtils.SIZEOF_UINT32,
        ...procWords,
      );
    }

    const buffer = new Uint8Array(words.length * BinaryUtils.SIZEOF_UINT32);
    const view = new DataView(buffer.buffer);
    for (const [i, word] of words.entries()) {
      BinaryUtils.writeUint32(view, i * BinaryUtils.SIZEOF_UINT32, word);
    }
    return buffer;
  }

  private procDomainsByContainer(
    containers: readonly ContainerDownloadModel[],
  ): Map<number, number> {
    const result = new Map<number, number>();
    for (const container of containers) {
      const prop = container.properties.find(
        p => p.propertyNaturalId === CONTAINER_PROP_ID_PROC_DOMAIN,
      );
      if (!prop) continue;
      if (prop.payload.length < BinaryUtils.SIZEOF_UINT32) {
        throw new Error(
          `SGIT: container 0x${container.containerNaturalId.toString(16)} has a ${prop.payload.length}-byte PROC_DOMAIN property`,
        );
      }
      const view = new DataView(
        prop.payload.buffer,
        prop.payload.byteOffset,
        prop.payload.byteLength,
      );
      result.set(container.containerNaturalId, BinaryUtils.readUint32(view, 0));
    }
    return result;
  }

  private groupByProc(
    subgraph: SubgraphDownloadModel,
    procDomains: Map<number, number>,
  ): Map<number, InstanceMap> {
    const procs = new Map<number, InstanceMap>();
    for (const module of subgraph.modules) {
      const proc = procDomains.get(module.containerNaturalId);
      if (proc === undefined) {
        throw new Error(
          `SGIT: container 0x${module.containerNaturalId.toString(16)} of module instance 0x${module.instanceNaturalId.toString(16)} in subgraph 0x${subgraph.naturalId.toString(16)} is missing or has no PROC_DOMAIN property`,
        );
      }
      let instances = procs.get(proc);
      if (!instances) {
        instances = new Map();
        procs.set(proc, instances);
      }
      if (instances.has(module.instanceNaturalId)) {
        throw new Error(
          `SGIT: module instance 0x${module.instanceNaturalId.toString(16)} appears twice in subgraph 0x${subgraph.naturalId.toString(16)}`,
        );
      }
      instances.set(module.instanceNaturalId, module.moduleNaturalId);
    }
    return procs;
  }
}

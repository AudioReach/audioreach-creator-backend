/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {ParsedAcdb} from '@arc/core';

/** A data link record as the ACDB parser returns it. */
export interface PatchDataLink {
  /** Source module instance ID from the file. */
  sourceInstanceId: number;
  /** Source port ID from the file. */
  sourcePortId: number;
  /** Destination module instance ID from the file. */
  destinationInstanceId: number;
  /** Destination port ID from the file. */
  destinationPortId: number;
  /** True when one endpoint is outside the subgraph that stores the record. */
  isInterGraph: boolean;
}

/** A control link record as the ACDB parser returns it. */
export interface PatchControlLink {
  /** Peer 1 module instance ID from the file. */
  peer1InstanceId: number;
  /** Peer 1 control port ID from the file. */
  peer1PortId: number;
  /** Peer 2 module instance ID from the file. */
  peer2InstanceId: number;
  /** Peer 2 control port ID from the file. */
  peer2PortId: number;
  /** True when one peer is outside the subgraph that stores the record. */
  isInterGraph: boolean;
  /** Heap ID of the link. */
  heapId: number;
  /** Intent IDs of the link. */
  intents: number[];
}

/** One module instance in a module list. */
interface PatchModuleInstance {
  /** Module ID (definition ID) from the file. */
  moduleId: number;
  /** Module instance ID from the file. */
  instanceId: number;
}

/** The module instances of one subgraph and container. */
interface PatchModuleInfo {
  /** Subgraph ID from the file. */
  subgraphId: number;
  /** Container ID from the file. */
  containerId: number;
  /** Module instances in this container. */
  spfModules: PatchModuleInstance[];
}

/** One entry of the SUBGRAPH_DATA chunk. */
interface PatchSubgraphEntry {
  /** Subgraph ID from the file. */
  subgraphId: number;
  /** The SPF properties of the subgraph; only the patched ones are listed. */
  spfProperties: {
    /** Module list property, when the subgraph has one. */
    moduleList?: {spfModuleInfos: PatchModuleInfo[]};
    /** Data link property, when the subgraph has one. */
    dataLinks?: {dataLinks: PatchDataLink[]};
    /** Control link property, when the subgraph has one. */
    controlLinks?: {controlLinks: PatchControlLink[]};
  };
}

/** One entry of the SUBGRAPH_PAIR_DATA chunk. */
interface PatchPairEntry {
  /** Source subgraph ID from the file. */
  sourceSubgraphId: number;
  /** Destination subgraph ID from the file. */
  destinationSubgraphId: number;
  /** Data links stored for this SG-pair. */
  dataLinks: PatchDataLink[];
  /** Control links stored for this SG-pair. */
  controlLinks: PatchControlLink[];
}

/** The file's own IDs of a data link (the fields of `dataLinkRecordKey`). */
export interface DataLinkFileIds {
  /** Source module instance ID from the file. */
  sourceInstanceId: number;
  /** Source port ID from the file. */
  sourcePortId: number;
  /** Destination module instance ID from the file. */
  destinationInstanceId: number;
  /** Destination port ID from the file. */
  destinationPortId: number;
}

/** The file's own IDs of a control link (the fields of `controlLinkRecordKey`). */
export interface ControlLinkFileIds {
  /** Peer 1 module instance ID from the file. */
  peer1InstanceId: number;
  /** Peer 1 control port ID from the file. */
  peer1PortId: number;
  /** Peer 2 module instance ID from the file. */
  peer2InstanceId: number;
  /** Peer 2 control port ID from the file. */
  peer2PortId: number;
}

/** A module instance whose module ID is in no module definition (ARC-MOD-001). */
export const UNKNOWN_DEFINITION_MODULE = {
  instanceId: 0x7fff0001,
  moduleId: 0x7ffffff1,
} as const;

/** A module instance ID that no module list holds (ARC-LINK-002). */
export const MISSING_DATA_LINK_SOURCE_INSTANCE_ID = 0x7fff0002;

/** A module instance ID that no module list holds (ARC-LINK-004). */
export const MISSING_CONTROL_LINK_PEER_INSTANCE_ID = 0x7fff0003;

function chunkOfType<T>(parsed: ParsedAcdb, chunkType: string): T {
  for (const chunk of parsed.getAllChunks().values()) {
    if (chunk.chunkType === chunkType) {
      return chunk as unknown as T;
    }
  }
  throw new Error(`Parsed ACDB has no ${chunkType} chunk`);
}

function subgraphEntries(parsed: ParsedAcdb): PatchSubgraphEntry[] {
  return chunkOfType<{subgraphData: PatchSubgraphEntry[]}>(
    parsed,
    'SUBGRAPH_DATA',
  ).subgraphData;
}

function pairEntries(parsed: ParsedAcdb): PatchPairEntry[] {
  return chunkOfType<{subgraphPairs: PatchPairEntry[]}>(
    parsed,
    'SUBGRAPH_PAIR_DATA',
  ).subgraphPairs;
}

function moduleInfos(parsed: ParsedAcdb): PatchModuleInfo[] {
  return subgraphEntries(parsed).flatMap(
    entry => entry.spfProperties.moduleList?.spfModuleInfos ?? [],
  );
}

function dataLinkIds(link: PatchDataLink): DataLinkFileIds {
  return {
    sourceInstanceId: link.sourceInstanceId,
    sourcePortId: link.sourcePortId,
    destinationInstanceId: link.destinationInstanceId,
    destinationPortId: link.destinationPortId,
  };
}

function controlLinkIds(link: PatchControlLink): ControlLinkFileIds {
  return {
    peer1InstanceId: link.peer1InstanceId,
    peer1PortId: link.peer1PortId,
    peer2InstanceId: link.peer2InstanceId,
    peer2PortId: link.peer2PortId,
  };
}

function sameDataLink(a: DataLinkFileIds, b: DataLinkFileIds): boolean {
  return (
    a.sourceInstanceId === b.sourceInstanceId &&
    a.sourcePortId === b.sourcePortId &&
    a.destinationInstanceId === b.destinationInstanceId &&
    a.destinationPortId === b.destinationPortId
  );
}

/** ARC-MOD-001: adds UNKNOWN_DEFINITION_MODULE to the first module list. */
export function addModuleWithUnknownDefinition(parsed: ParsedAcdb): void {
  const [info] = moduleInfos(parsed);
  if (!info) {
    throw new Error('Fixture has no module list');
  }
  info.spfModules.push({...UNKNOWN_DEFINITION_MODULE});
}

/**
 * ARC-LINK-002: adds a subgraph-internal data link from a module instance
 * that is not in the file to the destination of an existing internal link.
 */
export function addDataLinkFromMissingModule(
  parsed: ParsedAcdb,
): DataLinkFileIds {
  for (const entry of subgraphEntries(parsed)) {
    const stored = entry.spfProperties.dataLinks?.dataLinks;
    const base = stored?.find(link => !link.isInterGraph);
    if (stored && base) {
      const link: PatchDataLink = {
        sourceInstanceId: MISSING_DATA_LINK_SOURCE_INSTANCE_ID,
        sourcePortId: 0x2,
        destinationInstanceId: base.destinationInstanceId,
        destinationPortId: base.destinationPortId,
        isInterGraph: false,
      };
      stored.push(link);
      return dataLinkIds(link);
    }
  }
  throw new Error('Fixture has no subgraph-internal data link');
}

/**
 * ARC-LINK-004: adds a subgraph-internal control link from peer 1 of an
 * existing internal control link to a module instance that is not in the file.
 */
export function addControlLinkToMissingModule(
  parsed: ParsedAcdb,
): ControlLinkFileIds {
  for (const entry of subgraphEntries(parsed)) {
    const stored = entry.spfProperties.controlLinks?.controlLinks;
    const base = stored?.find(link => !link.isInterGraph);
    if (stored && base) {
      const link: PatchControlLink = {
        peer1InstanceId: base.peer1InstanceId,
        peer1PortId: base.peer1PortId,
        peer2InstanceId: MISSING_CONTROL_LINK_PEER_INSTANCE_ID,
        peer2PortId: 0x1,
        isInterGraph: false,
        heapId: base.heapId,
        intents: [],
      };
      stored.push(link);
      return controlLinkIds(link);
    }
  }
  throw new Error('Fixture has no subgraph-internal control link');
}

/** ARC-LINK-006: stores the first subgraph-internal data link a second time in its subgraph. */
export function repeatInternalDataLink(parsed: ParsedAcdb): DataLinkFileIds {
  for (const entry of subgraphEntries(parsed)) {
    const stored = entry.spfProperties.dataLinks?.dataLinks;
    const base = stored?.find(link => !link.isInterGraph);
    if (stored && base) {
      stored.push({...base});
      return dataLinkIds(base);
    }
  }
  throw new Error('Fixture has no subgraph-internal data link');
}

/** ARC-LINK-007: stores the first subgraph-internal control link a second time in its subgraph. */
export function repeatInternalControlLink(
  parsed: ParsedAcdb,
): ControlLinkFileIds {
  for (const entry of subgraphEntries(parsed)) {
    const stored = entry.spfProperties.controlLinks?.controlLinks;
    const base = stored?.find(link => !link.isInterGraph);
    if (stored && base) {
      stored.push({...base, intents: [...base.intents]});
      return controlLinkIds(base);
    }
  }
  throw new Error('Fixture has no subgraph-internal control link');
}

/**
 * ARC-LINK-003: adds a dangling copy of an SG-pair data link to the link
 * property of the pair's source subgraph. Picks the first SG-pair link that
 * no subgraph property stores yet.
 */
export function addDanglingCopyOfSgPairLink(
  parsed: ParsedAcdb,
): DataLinkFileIds {
  const entries = subgraphEntries(parsed);
  const storedInSubgraph = (ids: DataLinkFileIds): boolean =>
    entries.some(entry =>
      (entry.spfProperties.dataLinks?.dataLinks ?? []).some(link =>
        sameDataLink(link, ids),
      ),
    );
  for (const pair of pairEntries(parsed)) {
    const source = entries.find(e => e.subgraphId === pair.sourceSubgraphId);
    const stored = source?.spfProperties.dataLinks?.dataLinks;
    const link = pair.dataLinks.find(l => !storedInSubgraph(l));
    if (stored && link) {
      stored.push({...dataLinkIds(link), isInterGraph: true});
      return dataLinkIds(link);
    }
  }
  throw new Error(
    'Fixture has no SG-pair data link whose source subgraph has a data link property',
  );
}

/**
 * ARC-LINK-013: for every dangling data link stored in both of its subgraphs,
 * removes the copy stored in the destination module's subgraph. Returns the
 * links in file order. The fixture has two such links.
 */
export function dropDestinationCopiesOfDanglingLinks(
  parsed: ParsedAcdb,
): DataLinkFileIds[] {
  const entries = subgraphEntries(parsed);
  const subgraphOfInstance = new Map<number, number>();
  for (const info of moduleInfos(parsed)) {
    for (const module of info.spfModules) {
      subgraphOfInstance.set(module.instanceId, info.subgraphId);
    }
  }

  const copies = new Map<
    string,
    {entry: PatchSubgraphEntry; link: PatchDataLink}[]
  >();
  for (const entry of entries) {
    for (const link of entry.spfProperties.dataLinks?.dataLinks ?? []) {
      if (!link.isInterGraph) continue;
      const key = JSON.stringify(dataLinkIds(link));
      copies.set(key, [...(copies.get(key) ?? []), {entry, link}]);
    }
  }

  const dropped: DataLinkFileIds[] = [];
  for (const group of copies.values()) {
    if (group.length !== 2 || group[0].entry === group[1].entry) continue;
    const sourceSubgraphId = subgraphOfInstance.get(
      group[0].link.sourceInstanceId,
    );
    const destinationCopy = group.find(
      copy => copy.entry.subgraphId !== sourceSubgraphId,
    );
    if (sourceSubgraphId === undefined || !destinationCopy) continue;
    const stored = destinationCopy.entry.spfProperties.dataLinks!.dataLinks;
    stored.splice(stored.indexOf(destinationCopy.link), 1);
    dropped.push(dataLinkIds(destinationCopy.link));
  }
  if (dropped.length < 2) {
    throw new Error(
      `Fixture should have two dangling data links stored in both subgraphs; found ${dropped.length}`,
    );
  }
  return dropped;
}

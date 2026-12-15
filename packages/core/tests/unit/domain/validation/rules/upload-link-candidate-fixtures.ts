/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {
  EntityRef,
  IdentityFor,
} from '../../../../../src/domain/identity/entity-identity.js';
import {ControlLink} from '../../../../../src/domain/entities/usecase-data/links/control-link.js';
import {
  CONTROL_LINK_TYPE,
  type ControlLinkType,
} from '../../../../../src/domain/entities/usecase-data/links/control-link-type.js';
import {DataLink} from '../../../../../src/domain/entities/usecase-data/links/data-link.js';
import {
  DATA_LINK_TYPE,
  type DataLinkType,
} from '../../../../../src/domain/entities/usecase-data/links/data-link-type.js';
import type {
  ControlLinkFileIds,
  DataLinkFileIds,
} from '../../../../../src/domain/validation/upload/upload-issue-key.js';
import {
  LINK_RECORD_ORIGIN,
  type LinkRecordCopy,
  type UploadControlLinkCandidate,
  type UploadDataLinkCandidate,
} from '../../../../../src/domain/validation/upload/upload-link-candidate.js';
import type {UploadValidationContext} from '../../../../../src/domain/validation/validation-context.js';
import {EMPTY_PREFERENCES} from '../../../../../src/domain/validation/validation-preferences.js';

// Shared fixtures for the upload link rule specs (design §9). The link's
// source (data) or peer 1 (control) module is in SG_A, the other one in SG_B.

/** Subgraph of the source module (data) or peer 1's module (control). */
export const SG_A = 10;
/** Subgraph of the destination module (data) or peer 2's module (control). */
export const SG_B = 20;

/** File IDs of the data link in every data candidate. */
export const DATA_FILE_IDS: DataLinkFileIds = {
  sourceInstanceId: 0x1001,
  sourcePortId: 0x2,
  destinationInstanceId: 0x1002,
  destinationPortId: 0x1,
};

/** File IDs of the control link in every control candidate (peer 1 first). */
export const CONTROL_FILE_IDS: ControlLinkFileIds = {
  peer1InstanceId: 0x2001,
  peer1PortId: 0x3,
  peer2InstanceId: 0x2002,
  peer2PortId: 0x4,
};

/** `dataLinkRecordKey(DATA_FILE_IDS)`. */
export const DATA_RECORD_KEY = '0x00001001:0x00000002->0x00001002:0x00000001';
/** `controlLinkRecordKey(CONTROL_FILE_IDS)`. */
export const CONTROL_RECORD_KEY =
  '0x00002001:0x00000003<->0x00002002:0x00000004';

/** The data link's source port (module 501, port 601), as the builder sets it on the candidate. */
export const SOURCE_PORT: EntityRef<'DataPort'> = {
  entityType: 'DataPort',
  systemId: 601,
  identity: {
    node: {
      entityType: 'SpfModule',
      systemId: 501,
      identity: {alias: 'Mixer', definitionName: 'MFC', naturalId: 0x1001},
    },
    port: {name: 'out', naturalId: 0x2},
  },
};

/** The data link's destination port (module 502, port 602). */
export const DESTINATION_PORT: EntityRef<'DataPort'> = {
  entityType: 'DataPort',
  systemId: 602,
  identity: {
    node: {
      entityType: 'SpfModule',
      systemId: 502,
      identity: {definitionName: 'Gain', naturalId: 0x1002},
    },
    port: {name: 'in', naturalId: 0x1},
  },
};

/** The control link's peer 1 port (module 701, port 801). */
export const PEER1_PORT: EntityRef<'ControlPort'> = {
  entityType: 'ControlPort',
  systemId: 801,
  identity: {
    node: {
      entityType: 'SpfModule',
      systemId: 701,
      identity: {alias: 'Volume', definitionName: 'Gain', naturalId: 0x2001},
    },
    port: {name: 'ctrl_out', naturalId: 0x3},
  },
};

/** The control link's peer 2 port (module 702, port 802). */
export const PEER2_PORT: EntityRef<'ControlPort'> = {
  entityType: 'ControlPort',
  systemId: 802,
  identity: {
    node: {
      entityType: 'SpfModule',
      systemId: 702,
      identity: {definitionName: 'Limiter', naturalId: 0x2002},
    },
    port: {name: 'ctrl_in', naturalId: 0x4},
  },
};

/** The data link's modules and ports as the `CreateDataLinkCommand` payload writes them. */
export const DATA_LINK_ENDPOINTS = {
  sourceModuleSystemId: '501',
  sourcePortSystemId: '601',
  destinationModuleSystemId: '502',
  destinationPortSystemId: '602',
};

/** The control link's peers, ports and heap as the `CreateControlLinkCommand` payload writes them. */
export const CONTROL_LINK_ENDPOINTS = {
  peerNodeASystemId: '701',
  nodeAPortSystemId: '801',
  peerNodeBSystemId: '702',
  nodeBPortSystemId: '802',
  heapId: '5',
};

/** Identities of SG_A and SG_B, as the orchestrator fills them. */
export const SUBGRAPH_IDENTITIES: ReadonlyMap<
  number,
  IdentityFor<'Subgraph'>
> = new Map([
  [SG_A, {name: 'Playback', naturalId: 0x10001}],
  [SG_B, {name: 'Speaker', naturalId: 0x10002}],
]);

/** SG_A as a rule writes it: a reference with its identity from the upload. */
export const PLAYBACK: EntityRef<'Subgraph'> = {
  entityType: 'Subgraph',
  systemId: SG_A,
  identity: {name: 'Playback', naturalId: 0x10001},
};

/** SG_B as a rule writes it: a reference with its identity from the upload. */
export const SPEAKER: EntityRef<'Subgraph'> = {
  entityType: 'Subgraph',
  systemId: SG_B,
  identity: {name: 'Speaker', naturalId: 0x10002},
};

/** A data link candidate from SG_A to SG_B (or the given subgraphs). */
export function dataCandidate(
  copies: LinkRecordCopy[],
  options: {
    linkType?: DataLinkType;
    sourceSubgraph?: number;
    destSubgraph?: number;
  } = {},
): UploadDataLinkCandidate {
  return {
    link: new DataLink({
      systemId: 0x100,
      sourceNodeSystemId: 501,
      destinationNodeSystemId: 502,
      sourcePortSystemId: 601,
      destinationPortSystemId: 602,
      linkType: options.linkType ?? DATA_LINK_TYPE.Normal,
      sourceSubgraphSystemId: options.sourceSubgraph ?? SG_A,
      destSubgraphSystemId: options.destSubgraph ?? SG_B,
      fileSystemId: 1,
    }),
    copies,
    sourcePort: SOURCE_PORT,
    destinationPort: DESTINATION_PORT,
    fileIds: DATA_FILE_IDS,
  };
}

/** A control link candidate from SG_A (peer 1) to SG_B (peer 2), or the given subgraphs. */
export function controlCandidate(
  copies: LinkRecordCopy[],
  options: {
    linkType?: ControlLinkType;
    sourceSubgraph?: number;
    destSubgraph?: number;
    fileIds?: ControlLinkFileIds;
  } = {},
): UploadControlLinkCandidate {
  return {
    link: new ControlLink(
      0x200,
      1,
      701,
      702,
      801,
      802,
      5,
      options.linkType ?? CONTROL_LINK_TYPE.Normal,
      options.sourceSubgraph ?? SG_A,
      options.destSubgraph ?? SG_B,
    ),
    copies,
    peer1Port: PEER1_PORT,
    peer2Port: PEER2_PORT,
    fileIds: options.fileIds ?? CONTROL_FILE_IDS,
  };
}

/** A copy from a subgraph's link property. */
export function inSubgraph(
  subgraphSystemId: number,
  isInterGraph: boolean,
): LinkRecordCopy {
  return {origin: LINK_RECORD_ORIGIN.Subgraph, subgraphSystemId, isInterGraph};
}

/** A copy from the SG-pair data. */
export function inPair(source: number, dest: number): LinkRecordCopy {
  return {
    origin: LINK_RECORD_ORIGIN.SubgraphPair,
    pairSourceSubgraphSystemId: source,
    pairDestSubgraphSystemId: dest,
    isInterGraph: false,
  };
}

/** An upload context with the given candidates and the SG_A / SG_B identities. */
export function uploadContext(
  parts: {
    dataLinkCandidates?: UploadDataLinkCandidate[];
    controlLinkCandidates?: UploadControlLinkCandidate[];
  } = {},
): UploadValidationContext {
  return {
    fileSystemId: 1,
    preferences: EMPTY_PREFERENCES,
    dataLinkCandidates: parts.dataLinkCandidates ?? [],
    controlLinkCandidates: parts.controlLinkCandidates ?? [],
    subgraphIdentities: SUBGRAPH_IDENTITIES,
  };
}

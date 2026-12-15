/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {EntityRef} from '../../identity/entity-identity.js';
import type {IssueContextMap} from '../../issues/issue-context-map.js';
import type {IssueFact} from '../../issues/issue-fact.js';
import {ISSUE_CODE} from '../../../shared/issues/operational-codes.js';
import {IssueCategory, IssueSeverity} from '../../../shared/issues/severity.js';
import {FIX_COMMAND_TYPE} from '../fix-command-types.js';
import {
  buildUploadIssueKey,
  controlLinkRecordKey,
  dataLinkRecordKey,
  moduleRecordKey,
  type ControlLinkFileIds,
  type DataLinkFileIds,
} from './upload-issue-key.js';

/**
 * Issue facts for type 1 upload issues: a builder cannot turn a record from
 * the file into an entity because something it refers to cannot be found
 * (design §5.9.4). The entity is never created, so a fact has no
 * `impactedEntity`. What was not found is named by the file's own IDs in
 * `params`; what was found is a reference in `relatedEntities`, with its
 * identity (§5.8, "Naming entities during upload"). Every fact has one
 * `RESOLVE` fix: the user accepts that the entity is not loaded.
 */

/** The one fix of a type 1 issue: resolve it without loading anything (§5.9.7). */
function resolveFixOption(uploadIssueKey: string) {
  return {
    id: 'resolve-upload-issue',
    kind: 'RESOLVE',
    commandType: FIX_COMMAND_TYPE.ResolveUploadIssue,
    commandPayload: {uploadIssueKey},
    requiredClientInputs: [],
  } as const;
}

/**
 * ARC-MOD-001 (§7.1): the module instance's module definition cannot be
 * found for the processor of its container, so the module is not loaded.
 */
export function newModuleDefinitionNotFoundIssue(
  moduleInstance: {
    /** Module instance ID from the file. */
    readonly instanceId: number;
    /** Module ID (definition ID) of the instance, from the file. */
    readonly moduleId: number;
  },
  processorId: number,
): IssueFact<typeof ISSUE_CODE.MOD_DEFINITION_NOT_FOUND> {
  const uploadIssueKey = buildUploadIssueKey(
    ISSUE_CODE.MOD_DEFINITION_NOT_FOUND,
    moduleRecordKey(moduleInstance.instanceId),
  );
  return {
    code: ISSUE_CODE.MOD_DEFINITION_NOT_FOUND,
    severity: IssueSeverity.Error,
    category: IssueCategory.Blocking,
    params: {
      instanceId: moduleInstance.instanceId,
      moduleId: moduleInstance.moduleId,
      processorId,
      uploadIssueKey,
    },
    fixOptions: [resolveFixOption(uploadIssueKey)],
  };
}

/**
 * The fixed words for what a data link's builder cannot find (§9.1). A
 * builder joins them with commas into `params.missing`; the template turns
 * each word into text.
 */
export const DATA_LINK_ENDPOINT_PART = {
  /** The source module instance. */
  SourceModule: 'SOURCE_MODULE',
  /** The destination module instance. */
  DestinationModule: 'DESTINATION_MODULE',
  /** The source port on the source module instance. */
  SourcePort: 'SOURCE_PORT',
  /** The destination port on the destination module instance. */
  DestinationPort: 'DESTINATION_PORT',
  /** The subgraph of the source module instance. */
  SourceSubgraph: 'SOURCE_SUBGRAPH',
  /** The subgraph of the destination module instance. */
  DestinationSubgraph: 'DESTINATION_SUBGRAPH',
} as const;

/**
 * What the data link builder found for the two ends of one link, with
 * identities filled in from the in-memory entities (§5.8). A port is only
 * looked up when its module was found.
 */
export interface DataLinkEndpointRefs {
  /** The source module; set when the source module instance was found. */
  readonly sourceModuleRef?: EntityRef<'SpfModule'>;
  /** The source data port, with its `LinkEndpoint` identity; set when the source module and port were both found. */
  readonly sourcePortRef?: EntityRef<'DataPort'>;
  /** The destination module; set when the destination module instance was found. */
  readonly destModuleRef?: EntityRef<'SpfModule'>;
  /** The destination data port, with its `LinkEndpoint` identity; set when the destination module and port were both found. */
  readonly destPortRef?: EntityRef<'DataPort'>;
}

/** The `IssueContextMap` row of ARC-LINK-002. */
type DataLinkEndpointRow =
  IssueContextMap[typeof ISSUE_CODE.LINK_DATA_ENDPOINT_NOT_FOUND];

/**
 * ARC-LINK-002 (§9.1): a data link's module instance, port or subgraph
 * cannot be found, so the link is not loaded. `missing` is a comma-separated
 * list of `DATA_LINK_ENDPOINT_PART` words.
 *
 * Each end is named one way only (§5.8): by its port reference; else by its
 * module reference and its port ID; else by its instance ID. An end whose
 * subgraph is missing is named by its module (§9.1, Step 4): the builder
 * clears that port reference, and this factory ignores it too.
 */
export function newDataLinkEndpointNotFoundIssue(
  fileIds: DataLinkFileIds,
  missing: string,
  refs: DataLinkEndpointRefs,
): IssueFact<typeof ISSUE_CODE.LINK_DATA_ENDPOINT_NOT_FOUND> {
  const words = missing.split(',');
  const {sourceModuleRef, destModuleRef} = refs;
  const sourcePortRef = words.includes(DATA_LINK_ENDPOINT_PART.SourceSubgraph)
    ? undefined
    : refs.sourcePortRef;
  const destPortRef = words.includes(
    DATA_LINK_ENDPOINT_PART.DestinationSubgraph,
  )
    ? undefined
    : refs.destPortRef;
  const uploadIssueKey = buildUploadIssueKey(
    ISSUE_CODE.LINK_DATA_ENDPOINT_NOT_FOUND,
    dataLinkRecordKey(fileIds),
  );

  const relatedEntities: DataLinkEndpointRow['relatedEntities'] = {};
  if (sourcePortRef) {
    relatedEntities.sourcePort = sourcePortRef;
  } else if (sourceModuleRef) {
    relatedEntities.sourceModule = sourceModuleRef;
  }
  if (destPortRef) {
    relatedEntities.destinationPort = destPortRef;
  } else if (destModuleRef) {
    relatedEntities.destinationModule = destModuleRef;
  }

  const params: DataLinkEndpointRow['params'] = {missing, uploadIssueKey};
  if (!sourceModuleRef) {
    params.sourceInstanceId = fileIds.sourceInstanceId;
  }
  if (sourceModuleRef && !sourcePortRef) {
    params.sourcePortId = fileIds.sourcePortId;
  }
  if (!destModuleRef) {
    params.destinationInstanceId = fileIds.destinationInstanceId;
  }
  if (destModuleRef && !destPortRef) {
    params.destinationPortId = fileIds.destinationPortId;
  }

  return {
    code: ISSUE_CODE.LINK_DATA_ENDPOINT_NOT_FOUND,
    severity: IssueSeverity.Error,
    category: IssueCategory.Blocking,
    relatedEntities,
    params,
    fixOptions: [resolveFixOption(uploadIssueKey)],
  };
}

/**
 * The fixed words for what a control link's builder cannot find (§9.3). A
 * builder joins them with commas into `params.missing`; the template turns
 * each word into text.
 */
export const CONTROL_LINK_ENDPOINT_PART = {
  /** Peer 1's module instance. */
  Peer1Module: 'PEER1_MODULE',
  /** Peer 2's module instance. */
  Peer2Module: 'PEER2_MODULE',
  /** Peer 1's control port on its module instance. */
  Peer1Port: 'PEER1_PORT',
  /** Peer 2's control port on its module instance. */
  Peer2Port: 'PEER2_PORT',
  /** The subgraph of peer 1's module instance. */
  Peer1Subgraph: 'PEER1_SUBGRAPH',
  /** The subgraph of peer 2's module instance. */
  Peer2Subgraph: 'PEER2_SUBGRAPH',
} as const;

/**
 * What the control link builder found for the two peers of one link, with
 * identities filled in from the in-memory entities (§5.8). A control port is
 * only looked up when its module was found.
 */
export interface ControlLinkEndpointRefs {
  /** Peer 1's module; set when peer 1's module instance was found. */
  readonly peer1ModuleRef?: EntityRef<'SpfModule'>;
  /** Peer 1's control port, with its `LinkEndpoint` identity; set when peer 1's module and port were both found. */
  readonly peer1PortRef?: EntityRef<'ControlPort'>;
  /** Peer 2's module; set when peer 2's module instance was found. */
  readonly peer2ModuleRef?: EntityRef<'SpfModule'>;
  /** Peer 2's control port, with its `LinkEndpoint` identity; set when peer 2's module and port were both found. */
  readonly peer2PortRef?: EntityRef<'ControlPort'>;
}

/** The `IssueContextMap` row of ARC-LINK-004. */
type ControlLinkEndpointRow =
  IssueContextMap[typeof ISSUE_CODE.LINK_CONTROL_ENDPOINT_NOT_FOUND];

/**
 * ARC-LINK-004 (§9.3): a control link's module instance, control port or
 * subgraph cannot be found, so the link is not loaded. `missing` is a
 * comma-separated list of `CONTROL_LINK_ENDPOINT_PART` words. The peers stay
 * in `params` as the file gives them; only the key is order-independent.
 *
 * Each peer is named one way only (§5.8): by its port reference; else by
 * its module reference and its port ID; else by its instance ID. A peer
 * whose subgraph is missing is named by its module (§9.3, Step 4): the
 * builder clears that port reference, and this factory ignores it too.
 */
export function newControlLinkEndpointNotFoundIssue(
  fileIds: ControlLinkFileIds,
  missing: string,
  refs: ControlLinkEndpointRefs,
): IssueFact<typeof ISSUE_CODE.LINK_CONTROL_ENDPOINT_NOT_FOUND> {
  const words = missing.split(',');
  const {peer1ModuleRef, peer2ModuleRef} = refs;
  const peer1PortRef = words.includes(CONTROL_LINK_ENDPOINT_PART.Peer1Subgraph)
    ? undefined
    : refs.peer1PortRef;
  const peer2PortRef = words.includes(CONTROL_LINK_ENDPOINT_PART.Peer2Subgraph)
    ? undefined
    : refs.peer2PortRef;
  const uploadIssueKey = buildUploadIssueKey(
    ISSUE_CODE.LINK_CONTROL_ENDPOINT_NOT_FOUND,
    controlLinkRecordKey(fileIds),
  );

  const relatedEntities: ControlLinkEndpointRow['relatedEntities'] = {};
  if (peer1PortRef) {
    relatedEntities.peer1Port = peer1PortRef;
  } else if (peer1ModuleRef) {
    relatedEntities.peer1Module = peer1ModuleRef;
  }
  if (peer2PortRef) {
    relatedEntities.peer2Port = peer2PortRef;
  } else if (peer2ModuleRef) {
    relatedEntities.peer2Module = peer2ModuleRef;
  }

  const params: ControlLinkEndpointRow['params'] = {missing, uploadIssueKey};
  if (!peer1ModuleRef) {
    params.peer1InstanceId = fileIds.peer1InstanceId;
  }
  if (peer1ModuleRef && !peer1PortRef) {
    params.peer1PortId = fileIds.peer1PortId;
  }
  if (!peer2ModuleRef) {
    params.peer2InstanceId = fileIds.peer2InstanceId;
  }
  if (peer2ModuleRef && !peer2PortRef) {
    params.peer2PortId = fileIds.peer2PortId;
  }

  return {
    code: ISSUE_CODE.LINK_CONTROL_ENDPOINT_NOT_FOUND,
    severity: IssueSeverity.Error,
    category: IssueCategory.Blocking,
    relatedEntities,
    params,
    fixOptions: [resolveFixOption(uploadIssueKey)],
  };
}

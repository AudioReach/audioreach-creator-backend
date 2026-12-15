/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */
import {ControlLink} from '../../../../../domain/entities/usecase-data/links/control-link.js';
import {CONTROL_LINK_TYPE} from '../../../../../domain/entities/usecase-data/links/control-link-type.js';
import type {ControlLinkType} from '../../../../../domain/entities/usecase-data/links/control-link-type.js';
import type {ControlLink as ControlLinkProperty} from '../../../shared/acdb-chunks/spf-properties/types.js';
import type {ForeignKeyMapper} from '../foreign-key-mapper.js';
import type {Logger} from '../../../../../shared/types/logger.interface.js';
import type {IdGenerationPort} from '../../../../ports/id-generation/id-generation.port.js';
import {asNaturalId} from '../../../../../shared/types/branded-ids.js';
import type {IssueFact} from '../../../../../domain/issues/issue-fact.js';
import type {EntityRef} from '../../../../../domain/identity/entity-identity.js';
import {
  CONTROL_LINK_ENDPOINT_PART,
  newControlLinkEndpointNotFoundIssue,
} from '../../../../../domain/validation/upload/upload-build-issue.factory.js';
import {
  controlLinkRecordKey,
  type ControlLinkFileIds,
} from '../../../../../domain/validation/upload/upload-issue-key.js';
import type {
  LinkRecordCopy,
  UploadControlLinkCandidate,
} from '../../../../../domain/validation/upload/upload-link-candidate.js';
import {BinaryUtils} from '../../../../../shared/utilities/binary-utils.js';

/** One control link record from the file, with where it was stored (§9). */
export interface ControlLinkRecord {
  /** The control link as parsed from the file. */
  property: ControlLinkProperty;
  /** Where in the file this record was stored. */
  copy: LinkRecordCopy;
}

/** What `ControlLinkBuilder.buildControlLinks()` returns (§9.3). */
export interface ControlLinkBuildResult {
  /** One candidate per distinct link, systemId assigned, with every copy in file order and both port references. */
  candidates: UploadControlLinkCandidate[];
  /** Intents per control port systemId, taken from each candidate's first copy. */
  controlPortIntents: Map<number, number[]>;
  /** ARC-LINK-004 facts for links whose module, control port or subgraph cannot be found. */
  uploadIssueFacts: IssueFact[];
}

/** Records with the same `controlLinkRecordKey`: one link and all its copies. */
interface ControlLinkRecordGroup {
  /** The file's own IDs for the link, from the first copy. */
  fileIds: ControlLinkFileIds;
  /** The first copy's parsed record; the link is built from it. */
  property: ControlLinkProperty;
  /** Every copy of the link, in file order. */
  copies: LinkRecordCopy[];
}

/** A control link converted from one record, with the port references its endpoint checks found. */
interface ConvertedControlLink {
  /** The built link, systemId not yet assigned. */
  controlLink: ControlLink;
  /** Port systemId on the link's node A side (canonical order). */
  nodeAPortSystemId: number;
  /** Port systemId on the link's node B side (canonical order). */
  nodeBPortSystemId: number;
  /** Intents of the record, for both control ports. */
  intents: number[];
  /** Peer 1's control port reference, as `getControlPortRef` returned it. */
  peer1Port: EntityRef<'ControlPort'>;
  /** Peer 2's control port reference, as `getControlPortRef` returned it. */
  peer2Port: EntityRef<'ControlPort'>;
}

/**
 * Builder for converting ControlLink property data to ControlLink domain entities.
 * Simplified sequential implementation similar to UsecaseBuilder.
 */
export class ControlLinkBuilder {
  constructor(
    private readonly idGenerator: IdGenerationPort,
    private readonly foreignKeyMapper: ForeignKeyMapper,
    private readonly logger?: Logger,
  ) {}

  /**
   * Build one ControlLink candidate per distinct link, with system IDs
   * assigned. Records with the same `controlLinkRecordKey` are copies of one
   * link: the link is built from the first copy, and every copy is kept on
   * the candidate for the upload rules (design §9, "Link candidates and the
   * link rule step").
   *
   * @returns Candidates, intents for control ports, and upload issue facts
   */
  async buildControlLinks(
    records: ControlLinkRecord[],
    fileSystemId: number,
  ): Promise<ControlLinkBuildResult> {
    // Input validation
    if (!records || records.length === 0) {
      this.logger?.logDebug({
        eventName: 'no_control_link_properties',
        description: 'No control link properties provided for building',
        component: 'ControlLinkBuilder',
        tag: 'control-link-building',
      });
      return {
        candidates: [],
        controlPortIntents: new Map(),
        uploadIssueFacts: [],
      };
    }

    // STEP 1: Group records by record key; each group is one link with all its copies
    const groups = this.groupRecords(records);
    const duplicateCount = records.length - groups.size;

    this.logger?.logInfo({
      eventName: 'control_link_deduplication',
      description: `Control link deduplication: ${records.length} total → ${groups.size} unique properties (${duplicateCount} duplicate copies kept on their link)`,
      component: 'ControlLinkBuilder',
      tag: 'control-link-building',
    });

    // STEP 2: Build one ControlLink per group and collect intents
    const uploadIssueFacts: IssueFact[] = [];
    const {candidates, controlPortIntentsMap, successCount, errorCount} =
      this.processGroups(groups, fileSystemId, uploadIssueFacts);

    // STEP 3: Assign system IDs to all successfully built links
    if (candidates.length > 0) {
      await this.assignSystemIds(
        candidates.map(candidate => candidate.link),
        fileSystemId,
      );
    }

    // STEP 4: Convert Sets to Arrays for final result
    const controlPortIntents = this.convertIntentSetsToArrays(
      controlPortIntentsMap,
    );

    // STEP 5: Performance and results logging
    this.logger?.logInfo({
      eventName: 'control_link_building_complete',
      description: `Control link building complete: ${records.length} total → ${groups.size} unique → ${successCount} successful, ${errorCount} failed (${duplicateCount} duplicate copies grouped), ${controlPortIntents.size} control ports with intents, system IDs assigned`,
      component: 'ControlLinkBuilder',
      tag: 'control-link-building',
    });

    return {candidates, controlPortIntents, uploadIssueFacts};
  }

  /**
   * Assign system IDs to control links.
   * Mutates the input objects directly.
   *
   * @param controlLinks - Control links with systemId = 0 (from builder)
   * @param fileSystemId - File system ID to assign
   */
  private async assignSystemIds(
    controlLinks: ControlLink[],
    fileSystemId: number,
  ): Promise<void> {
    for (const controlLink of controlLinks) {
      // Assign system ID to control link
      controlLink.systemId = await this.idGenerator.getNextId(fileSystemId);
      // Note: Foreign key mappings are stored after DB insertion, not here
    }
  }

  /**
   * Group records by `controlLinkRecordKey`, so the grouping key and the
   * upload issue record key are the same string. The key does not depend on
   * which peer is peer 1, so a link written the other way round joins the
   * same group. Groups and copies keep file order.
   */
  private groupRecords(
    records: ControlLinkRecord[],
  ): Map<string, ControlLinkRecordGroup> {
    const groups = new Map<string, ControlLinkRecordGroup>();

    for (const {property, copy} of records) {
      const fileIds: ControlLinkFileIds = {
        peer1InstanceId: property.peer1InstanceId,
        peer1PortId: property.peer1PortId,
        peer2InstanceId: property.peer2InstanceId,
        peer2PortId: property.peer2PortId,
      };
      const key = controlLinkRecordKey(fileIds);
      const group = groups.get(key);
      if (group) {
        group.copies.push(copy);
      } else {
        groups.set(key, {fileIds, property, copies: [copy]});
      }
    }

    return groups;
  }

  /**
   * Build one candidate per group from its first copy, and collect that
   * copy's intents for both control ports. The candidate keeps the two port
   * references the endpoint checks found (§9, "New domain types").
   */
  private processGroups(
    groups: Map<string, ControlLinkRecordGroup>,
    fileSystemId: number,
    uploadIssueFacts: IssueFact[],
  ): {
    candidates: UploadControlLinkCandidate[];
    controlPortIntentsMap: Map<number, Set<number>>;
    successCount: number;
    errorCount: number;
  } {
    const candidates: UploadControlLinkCandidate[] = [];
    const controlPortIntentsMap = new Map<number, Set<number>>();
    let successCount = 0;
    let errorCount = 0;

    for (const group of groups.values()) {
      const converted = this.processControlLinkProperty(
        group.property,
        group.fileIds,
        fileSystemId,
        controlPortIntentsMap,
        uploadIssueFacts,
      );

      if (converted) {
        candidates.push({
          link: converted.controlLink,
          copies: group.copies,
          peer1Port: converted.peer1Port,
          peer2Port: converted.peer2Port,
          fileIds: group.fileIds,
        });
        successCount++;
      } else {
        errorCount++;
      }
    }

    return {candidates, controlPortIntentsMap, successCount, errorCount};
  }

  /**
   * Process a single control link property: convert it and collect its
   * intents. A link whose endpoint cannot be found adds one ARC-LINK-004
   * fact and returns null; any other error is only logged.
   */
  private processControlLinkProperty(
    property: ControlLinkProperty,
    fileIds: ControlLinkFileIds,
    fileSystemId: number,
    controlPortIntentsMap: Map<number, Set<number>>,
    uploadIssueFacts: IssueFact[],
  ): ConvertedControlLink | null {
    try {
      const converted = this.convertControlLinkProperty(
        property,
        fileIds,
        fileSystemId,
        uploadIssueFacts,
      );

      if (converted === null) {
        return null;
      }

      this.collectIntentsForPorts(
        converted.intents,
        converted.nodeAPortSystemId,
        converted.nodeBPortSystemId,
        controlPortIntentsMap,
      );

      return converted;
    } catch (error) {
      this.logger?.logWarn({
        eventName: 'control_link_conversion_failed',
        description: `Failed to convert control link property (peer1: ${BinaryUtils.toHexString(property.peer1InstanceId)}, peer2: ${BinaryUtils.toHexString(property.peer2InstanceId)}): ${error instanceof Error ? error.message : 'Unknown error'}`,
        component: 'ControlLinkBuilder',
        tag: 'control-link-building',
      });
      return null;
    }
  }

  /**
   * Collect intents for both control ports
   */
  private collectIntentsForPorts(
    intents: number[],
    nodeAPortSystemId: number,
    nodeBPortSystemId: number,
    controlPortIntentsMap: Map<number, Set<number>>,
  ): void {
    if (intents.length === 0) {
      return;
    }

    this.addIntentsToPort(nodeAPortSystemId, intents, controlPortIntentsMap);
    this.addIntentsToPort(nodeBPortSystemId, intents, controlPortIntentsMap);
  }

  /**
   * Add intents to a specific port
   */
  private addIntentsToPort(
    portSystemId: number,
    intents: number[],
    controlPortIntentsMap: Map<number, Set<number>>,
  ): void {
    if (!controlPortIntentsMap.has(portSystemId)) {
      controlPortIntentsMap.set(portSystemId, new Set());
    }

    const portIntents = controlPortIntentsMap.get(portSystemId)!;
    for (const intent of intents) {
      portIntents.add(intent);
    }
  }

  /**
   * Convert intent Sets to Arrays
   */
  private convertIntentSetsToArrays(
    controlPortIntentsMap: Map<number, Set<number>>,
  ): Map<number, number[]> {
    const controlPortIntents = new Map<number, number[]>();

    for (const [portSystemId, intentsSet] of controlPortIntentsMap.entries()) {
      controlPortIntents.set(portSystemId, [...intentsSet]);
    }

    return controlPortIntents;
  }

  /**
   * Convert single ControlLinkProperty to ControlLink entity.
   *
   * First finds both module instances, both control ports and both
   * subgraphs (design §9.3, Steps 1–4). All checks run, so one fact
   * lists everything that is missing; a port or subgraph is only looked
   * up for a module that was found. Returns null when anything is missing.
   */
  private convertControlLinkProperty(
    property: ControlLinkProperty,
    fileIds: ControlLinkFileIds,
    fileSystemId: number,
    uploadIssueFacts: IssueFact[],
  ): ConvertedControlLink | null {
    // Fixed words naming what cannot be found; the template turns them into text
    const missing: ControlLinkEndpointPart[] = [];
    const peer1 = {
      peer: PEER1,
      instanceId: property.peer1InstanceId,
      portId: property.peer1PortId,
    };
    const peer2 = {
      peer: PEER2,
      instanceId: property.peer2InstanceId,
      portId: property.peer2PortId,
    };

    // Step 1: modules, as references with identity
    const peer1ModuleRef = this.findModule(peer1, missing);
    const peer2ModuleRef = this.findModule(peer2, missing);

    // Step 2: control ports, only for a module that was found
    const peer1PortRef = peer1ModuleRef && this.findPort(peer1, missing);
    const peer2PortRef = peer2ModuleRef && this.findPort(peer2, missing);

    // Step 3: subgraphs, only for a module that was found
    const sourceSgId = peer1ModuleRef && this.findSubgraph(peer1, missing);
    const destSgId = peer2ModuleRef && this.findSubgraph(peer2, missing);

    // Every unset value pushed a word into `missing` (or its module is
    // missing), so this one check reports everything and narrows the types.
    if (
      !peer1ModuleRef ||
      !peer2ModuleRef ||
      !peer1PortRef ||
      !peer2PortRef ||
      sourceSgId === undefined ||
      destSgId === undefined
    ) {
      uploadIssueFacts.push(
        // The factory names a peer whose subgraph is missing by its module (§9.3 Step 4)
        newControlLinkEndpointNotFoundIssue(fileIds, missing.join(','), {
          peer1ModuleRef,
          peer1PortRef,
          peer2ModuleRef,
          peer2PortRef,
        }),
      );
      this.logger?.logWarn({
        eventName: 'control_link_endpoint_not_found',
        description: `Control link ${controlLinkRecordKey(fileIds)} not loaded: cannot find ${missing.join(', ')}`,
        component: 'ControlLinkBuilder',
        tag: 'control-link-building',
      });
      return null;
    }

    return newControlLink(property, fileSystemId, {
      peer1ModuleRef,
      peer1PortRef,
      peer2ModuleRef,
      peer2PortRef,
      sourceSgId,
      destSgId,
    });
  }

  /** §9.3 Step 1: the module instance of one peer, or undefined (word added to `missing`). */
  private findModule(
    {peer, instanceId}: ControlLinkPeerIds,
    missing: ControlLinkEndpointPart[],
  ): EntityRef<'SpfModule'> | undefined {
    const moduleRef = this.foreignKeyMapper.getSpfModuleRef(
      asNaturalId(instanceId),
    );
    if (!moduleRef) missing.push(peer.moduleWord);
    return moduleRef;
  }

  /** §9.3 Step 2: the control port of one peer's found module, or undefined (word added to `missing`). */
  private findPort(
    {peer, instanceId, portId}: ControlLinkPeerIds,
    missing: ControlLinkEndpointPart[],
  ): EntityRef<'ControlPort'> | undefined {
    const portRef = this.foreignKeyMapper.getControlPortRef(
      asNaturalId(instanceId),
      asNaturalId(portId),
    );
    if (!portRef) missing.push(peer.portWord);
    return portRef;
  }

  /** §9.3 Step 3: the subgraph systemId of one peer's found module, or undefined (logged, word added to `missing`). */
  private findSubgraph(
    {peer, instanceId}: ControlLinkPeerIds,
    missing: ControlLinkEndpointPart[],
  ): number | undefined {
    const subgraphSystemId =
      this.foreignKeyMapper.getSubgraphSystemIdForModuleInstance(
        asNaturalId(instanceId),
      );
    if (subgraphSystemId === undefined) {
      missing.push(peer.subgraphWord);
      this.logger?.logWarn({
        eventName: peer.subgraphEvent,
        description: `Failed to resolve ${peer.subgraphName} subgraph for control link module instance ${BinaryUtils.toHexString(instanceId)}`,
        component: 'ControlLinkBuilder',
        tag: 'control-link-building',
      });
    }
    return subgraphSystemId;
  }
}

/** One of the fixed words of `CONTROL_LINK_ENDPOINT_PART`. */
type ControlLinkEndpointPart =
  (typeof CONTROL_LINK_ENDPOINT_PART)[keyof typeof CONTROL_LINK_ENDPOINT_PART];

/** What differs between peer 1 and peer 2 in the endpoint checks of §9.3. */
interface ControlLinkPeer {
  /** 'source' or 'dest', as written in the subgraph log line. */
  subgraphName: string;
  /** Log event when the module's subgraph is not found. */
  subgraphEvent: string;
  /** Word added to `missing` when the module instance is not found. */
  moduleWord: ControlLinkEndpointPart;
  /** Word added to `missing` when the control port is not found. */
  portWord: ControlLinkEndpointPart;
  /** Word added to `missing` when the module's subgraph is not found. */
  subgraphWord: ControlLinkEndpointPart;
}

/** One peer of a control link record: which peer it is and the file's IDs for it. */
interface ControlLinkPeerIds {
  /** Which peer this is. */
  peer: ControlLinkPeer;
  /** The file's module instance ID for this peer. */
  instanceId: number;
  /** The file's control port ID for this peer. */
  portId: number;
}

const PEER1: ControlLinkPeer = {
  subgraphName: 'source',
  subgraphEvent: 'source_subgraph_mapping_failed',
  moduleWord: CONTROL_LINK_ENDPOINT_PART.Peer1Module,
  portWord: CONTROL_LINK_ENDPOINT_PART.Peer1Port,
  subgraphWord: CONTROL_LINK_ENDPOINT_PART.Peer1Subgraph,
};

const PEER2: ControlLinkPeer = {
  subgraphName: 'dest',
  subgraphEvent: 'dest_subgraph_mapping_failed',
  moduleWord: CONTROL_LINK_ENDPOINT_PART.Peer2Module,
  portWord: CONTROL_LINK_ENDPOINT_PART.Peer2Port,
  subgraphWord: CONTROL_LINK_ENDPOINT_PART.Peer2Subgraph,
};

/** The endpoints the checks of §9.3 found for a control link record. */
interface FoundControlLinkEndpoints {
  /** Peer 1's module. */
  peer1ModuleRef: EntityRef<'SpfModule'>;
  /** Peer 1's control port. */
  peer1PortRef: EntityRef<'ControlPort'>;
  /** Peer 2's module. */
  peer2ModuleRef: EntityRef<'SpfModule'>;
  /** Peer 2's control port. */
  peer2PortRef: EntityRef<'ControlPort'>;
  /** systemId of peer 1's subgraph. */
  sourceSgId: number;
  /** systemId of peer 2's subgraph. */
  destSgId: number;
}

/** Builds the link from a record whose endpoints were all found; systemId is assigned later. */
function newControlLink(
  property: ControlLinkProperty,
  fileSystemId: number,
  found: FoundControlLinkEndpoints,
): ConvertedControlLink {
  const nodeAPortSystemId = found.peer1PortRef.systemId;
  const nodeBPortSystemId = found.peer2PortRef.systemId;
  const linkType: ControlLinkType = property.isInterGraph
    ? CONTROL_LINK_TYPE.InterUsecase
    : CONTROL_LINK_TYPE.Normal;

  // Enforce canonical order required by ck_control_link_port_canonical_order:
  // nodeA_port_system_id < nodeB_port_system_id.
  // Keep sourceSubgraphSystemId as peer1's subgraph regardless of port swap so
  // that the download groups the link under the same subgraph as the original ACDB.
  const [canonA, canonAPort, canonB, canonBPort] =
    nodeAPortSystemId < nodeBPortSystemId
      ? [
          found.peer1ModuleRef.systemId,
          nodeAPortSystemId,
          found.peer2ModuleRef.systemId,
          nodeBPortSystemId,
        ]
      : [
          found.peer2ModuleRef.systemId,
          nodeBPortSystemId,
          found.peer1ModuleRef.systemId,
          nodeAPortSystemId,
        ];

  const controlLink = new ControlLink(
    0, // systemId - Will be generated during insertion
    fileSystemId,
    canonA,
    canonB,
    canonAPort,
    canonBPort,
    property.heapId,
    linkType,
    found.sourceSgId,
    found.destSgId,
  );

  return {
    controlLink,
    nodeAPortSystemId: canonAPort,
    nodeBPortSystemId: canonBPort,
    intents: property.intents,
    peer1Port: found.peer1PortRef,
    peer2Port: found.peer2PortRef,
  };
}

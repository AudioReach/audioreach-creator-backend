/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {ISSUE_CODE, type IssueFactCode} from '@arc/core';

/** The params every ARC-INSERT-* code has. */
const INSERT_FAILURE_PARAMS =
  'reason (InsertFailureReason), part? (InsertFailurePart), outcome ' +
  '(NOT_LOADED or MISSING_DATA), uploadIssueKey (string)';

/** The context of every ARC-INSERT-* code except the two link codes. */
const INSERT_FAILURE_DOCS =
  'impactedEntity?: the entity, only when it is in the DB (MISSING_DATA); ' +
  `params: ${INSERT_FAILURE_PARAMS}, name? (string), naturalId? (number); ` +
  'fix options: RESOLVE';

/**
 * The roles, params, and fix-option kinds of each issue code rendered from
 * facts, as written in the Swagger descriptions. Mirrors core
 * `IssueContextMap`; keyed by `IssueFactCode`, so a code added to or
 * removed from the map fails to compile until it is documented here.
 */
const ISSUE_CONTEXT_DOCS: Readonly<Record<IssueFactCode, string>> = {
  [ISSUE_CODE.ENTITY_NOT_FOUND]: '-',
  [ISSUE_CODE.ENTITY_UNRESOLVED_REFERENCE]: 'missingEntity?: any entity',
  [ISSUE_CODE.ROUTING_PREVAL_DUPLICATE_ACTIVE_SUBGRAPH_SELECTION]:
    'subgraphs: Subgraph[]',
  [ISSUE_CODE.ROUTING_PREVAL_ADDITION_SCOPE_CONFLICT]:
    'subgraphs: Subgraph[], dataLinks: DataLink[], controlLinks: ControlLink[]',
  [ISSUE_CODE.ROUTING_PREVAL_DATALINK_INTEGRITY]:
    'source: Subgraph, destination: Subgraph',
  [ISSUE_CODE.ROUTING_PHASE0_INCOMPLETE_DATA_CHAIN]:
    'startModule: SpfModule, lastReachableNode: SpfModule | Subsystem',
  [ISSUE_CODE.ROUTING_PHASE0_INCOMPLETE_CONTROL_CHAIN]:
    'reachableNodes: (SpfModule | Subsystem)[]',
  [ISSUE_CODE.ROUTING_MDF_KV_ASSIGNED]: '-',
  [ISSUE_CODE.ROUTING_ISLAND_DETECTED]: '-',
  [ISSUE_CODE.ROUTING_DELETION_SELECTION_REQUIRED]:
    'unselectedUsecases: UseCase[]',
  [ISSUE_CODE.ROUTING_DELETION_SCOPE_INCOMPLETE]:
    'subgraphs: Subgraph[], dataLinks: DataLink[], controlLinks: ControlLink[]',
  [ISSUE_CODE.ROUTING_INTER_USECASE_ENDPOINT_UNCOVERED]: 'subgraph: Subgraph',
  [ISSUE_CODE.ROUTING_UC_AUTO_ISLAND]:
    'lostConnections: {source: Subgraph, destination: Subgraph, ' +
    'deletedDataLink: DataLink}[]',
  [ISSUE_CODE.ROUTING_SGKV_MALFORMED]: 'values: ValueDefinition[]',
  [ISSUE_CODE.ROUTING_SGKV_VALUE_NOT_FOUND]: 'values: ValueDefinition[]',
  [ISSUE_CODE.ROUTING_CYCLE_DETECTED]: '-',
  [ISSUE_CODE.ROUTING_MANUAL_CYCLE]: 'cycle: Subgraph[], dataLinks: DataLink[]',
  [ISSUE_CODE.ROUTING_MANUAL_GKV_CONFLICT]:
    'gkvValues: ValueDefinition[], subgraphs: Subgraph[]',
  [ISSUE_CODE.ROUTING_DFS_NO_VALID_COMBINATION]:
    'path: Subgraph[], conflicts: {key: KeyDefinition, subgraphs: Subgraph[]}[]',
  [ISSUE_CODE.ROUTING_EC_MULTIPLE_LINKS]:
    'ecDataLinks: DataLink[]; params: pairCount (number)',
  [ISSUE_CODE.ROUTING_EC_MULTIPLE_ON_PATH]:
    'path: Subgraph[], firstEcDataLink: DataLink, secondEcDataLink: DataLink',
  [ISSUE_CODE.ROUTING_EC_BRIDGE_INCOMPATIBLE]:
    'path: Subgraph[], ecDataLinks: DataLink[], keys: KeyDefinition[]',
  [ISSUE_CODE.ROUTING_MANUAL_UC_BROKEN_DEPS]:
    'subgraphs: Subgraph[], dataLinks: DataLink[], controlLinks: ControlLink[]; ' +
    'fix options: DELETE_STALE_EDIT',
  [ISSUE_CODE.ROUTING_MULTIPLE_MANUAL_GKV_OVERRIDES]:
    'gkvValues: ValueDefinition[]',
  [ISSUE_CODE.ROUTING_SAME_GKV_CHOICE_REQUIRED]:
    'gkvValues: ValueDefinition[]; params: collisionId (string); ' +
    'fix options: SELECT_CANDIDATE (usecase?: UseCase, subgraphs: ' +
    'Subgraph[]; params: candidateNumber (number)), KEEP_EXISTING ' +
    '(usecase: UseCase, subgraphs: Subgraph[]), MERGE_ALL (usecase?: ' +
    'UseCase, subgraphs: Subgraph[])',
  [ISSUE_CODE.ROUTING_SAME_GKV_CHOICE_STALE]: 'params: collisionId (string)',
  [ISSUE_CODE.ROUTING_ORPHAN_SUBGRAPH]: '-',
  [ISSUE_CODE.ROUTING_ORPHAN_SG_HAS_KVS]: '-',
  [ISSUE_CODE.ROUTING_ORPHAN_SUBSYSTEM]: '-',
  [ISSUE_CODE.ROUTING_ORPHAN_DATA_LINK]: '-',
  [ISSUE_CODE.ROUTING_ORPHAN_CONTROL_LINK]: '-',
  [ISSUE_CODE.ROUTING_STAGING_PAIR_ENDPOINT_MISSING]:
    'source: Subgraph, destination: Subgraph',
  [ISSUE_CODE.COMMIT_UC_SUBGRAPH_MISSING]: 'subgraphs: Subgraph[]',
  [ISSUE_CODE.COMMIT_UC_PAIR_UNSUPPORTED]:
    'source: Subgraph, destination: Subgraph',
  [ISSUE_CODE.COMMIT_ROUTING_REQUIRED]:
    'subgraphs: Subgraph[], dataLinks: DataLink[], controlLinks: ControlLink[]',
  [ISSUE_CODE.COMMIT_ORPHAN_SUBGRAPH]: '-',
  [ISSUE_CODE.COMMIT_ORPHAN_SUBSYSTEM]: '-',
  [ISSUE_CODE.COMMIT_ORPHAN_DATA_LINK]: '-',
  [ISSUE_CODE.COMMIT_ORPHAN_CONTROL_LINK]: '-',
  [ISSUE_CODE.COMMIT_MANUAL_UC_BROKEN_DEPS]:
    'subgraphs: Subgraph[], dataLinks: DataLink[], controlLinks: ControlLink[]; ' +
    'fix options: DELETE_STALE_EDIT',
  [ISSUE_CODE.MODULE_ZERO_CKV_MIX]:
    'zeroKeyCkv: Ckv; params: nonZeroCount (number); ' +
    'fix options: REMOVE_ZERO_CKV (module: SpfModule)',
  [ISSUE_CODE.CONTAINER_MISSING_PROPERTY]:
    'property: ContainerPropertyDefinition',
  [ISSUE_CODE.CONTAINER_PROPERTY_PARSE_FAILURE]:
    'property: ContainerPropertyDefinition',
  [ISSUE_CODE.LINK_DANGLING_SAME_USECASE]: 'sharedUsecases: UseCase[]',
  [ISSUE_CODE.MOD_DEFINITION_NOT_FOUND]:
    'params: instanceId (number), moduleId (number), processorId (number), ' +
    'uploadIssueKey (string); fix options: RESOLVE',
  [ISSUE_CODE.LINK_DATA_ENDPOINT_NOT_FOUND]:
    'relatedEntities (all optional; at most one per end): sourcePort or ' +
    'sourceModule, destinationPort or destinationModule; ' +
    'params: sourceInstanceId, sourcePortId, destinationInstanceId, ' +
    'destinationPortId (number, each optional: an instance ID when that ' +
    'module was not found, a port ID when the end is named by its module), ' +
    'missing (string, comma-separated: ' +
    'SOURCE_MODULE, DESTINATION_MODULE, SOURCE_PORT, DESTINATION_PORT, ' +
    'SOURCE_SUBGRAPH, DESTINATION_SUBGRAPH), uploadIssueKey (string); ' +
    'fix options: RESOLVE',
  [ISSUE_CODE.LINK_CONTROL_ENDPOINT_NOT_FOUND]:
    'relatedEntities (all optional; at most one per peer): peer1Port or ' +
    'peer1Module, peer2Port or peer2Module; ' +
    'params: peer1InstanceId, peer1PortId, peer2InstanceId, peer2PortId ' +
    '(number, each optional: an instance ID when that module was not found, ' +
    'a port ID when the peer is named by its module), ' +
    'missing (string, comma-separated: PEER1_MODULE, ' +
    'PEER2_MODULE, PEER1_PORT, PEER2_PORT, PEER1_SUBGRAPH, PEER2_SUBGRAPH), ' +
    'uploadIssueKey (string); fix options: RESOLVE',
  [ISSUE_CODE.LINK_DANGLING_AND_SG_PAIR]:
    'relatedEntities: sourcePort and destinationPort (DataPort, for DATA) ' +
    'or peer1Port and peer2Port (ControlPort, for CONTROL); ' +
    'params: linkKind (string: DATA or CONTROL), uploadIssueKey (string); ' +
    'fix options: KEEP_AS_DANGLING, KEEP_AS_SG_PAIR',
  [ISSUE_CODE.LINK_DATA_DUPLICATE]:
    'relatedEntities: sourcePort, destinationPort (DataPort), ' +
    'placeSubgraphs (Subgraph[]); params: copyCount (number), placeKind ' +
    '(string: SUBGRAPH or SUBGRAPH_PAIR), uploadIssueKey (string); fix ' +
    'options: INSERT_ONCE',
  [ISSUE_CODE.LINK_CONTROL_DUPLICATE]:
    'relatedEntities: peer1Port, peer2Port (ControlPort), placeSubgraphs ' +
    '(Subgraph[]); params: copyCount (number), placeKind (string: SUBGRAPH ' +
    'or SUBGRAPH_PAIR), uploadIssueKey (string); fix options: INSERT_ONCE',
  [ISSUE_CODE.LINK_DANGLING_MISSING_COPY]:
    'relatedEntities: sourcePort and destinationPort (DataPort, for DATA) ' +
    'or peer1Port and peer2Port (ControlPort, for CONTROL), ' +
    'missingCopySubgraphs (Subgraph[], the subgraphs with no copy); ' +
    'params: linkKind (string: DATA or CONTROL), uploadIssueKey (string); ' +
    'fix options: INSERT_LINK, DONT_LOAD',
  [ISSUE_CODE.INSERT_FAILURE_KEY_DEFINITION]: INSERT_FAILURE_DOCS,
  [ISSUE_CODE.INSERT_FAILURE_TAG_DEFINITION]: INSERT_FAILURE_DOCS,
  [ISSUE_CODE.INSERT_FAILURE_PROCESSOR_DEFINITION]: INSERT_FAILURE_DOCS,
  [ISSUE_CODE.INSERT_FAILURE_CONTAINER_TYPE]: INSERT_FAILURE_DOCS,
  [ISSUE_CODE.INSERT_FAILURE_SPF_MODULE_DEFINITION]: INSERT_FAILURE_DOCS,
  [ISSUE_CODE.INSERT_FAILURE_DRIVER_MODULE_DEFINITION]: INSERT_FAILURE_DOCS,
  [ISSUE_CODE.INSERT_FAILURE_VCPM_MODULE_DEFINITION]: INSERT_FAILURE_DOCS,
  [ISSUE_CODE.INSERT_FAILURE_SUBGRAPH_PROPERTY_DEFINITION]: INSERT_FAILURE_DOCS,
  [ISSUE_CODE.INSERT_FAILURE_CONTAINER_PROPERTY_DEFINITION]:
    INSERT_FAILURE_DOCS,
  [ISSUE_CODE.INSERT_FAILURE_DRIVER_PROPERTY_DEFINITION]: INSERT_FAILURE_DOCS,
  [ISSUE_CODE.INSERT_FAILURE_MODULE_MANAGER_DATA]: INSERT_FAILURE_DOCS,
  [ISSUE_CODE.INSERT_FAILURE_SUBGRAPH]: INSERT_FAILURE_DOCS,
  [ISSUE_CODE.INSERT_FAILURE_CONTAINER]: INSERT_FAILURE_DOCS,
  [ISSUE_CODE.INSERT_FAILURE_SPF_MODULE]: INSERT_FAILURE_DOCS,
  [ISSUE_CODE.INSERT_FAILURE_SUBSYSTEM]: INSERT_FAILURE_DOCS,
  [ISSUE_CODE.INSERT_FAILURE_DRIVER_MODULE]: INSERT_FAILURE_DOCS,
  [ISSUE_CODE.INSERT_FAILURE_DATA_LINK]:
    'impactedEntity?: the link, only when it is in the DB (MISSING_DATA); ' +
    'sourcePort?: DataPort, destinationPort?: DataPort (set when the end ' +
    `is confirmed stored); params: ${INSERT_FAILURE_PARAMS}, ` +
    'sourceInstanceId?, sourcePortId?, destinationInstanceId?, ' +
    'destinationPortId? (number, file IDs of an end that is not confirmed ' +
    'stored); fix options: RESOLVE',
  [ISSUE_CODE.INSERT_FAILURE_CONTROL_LINK]:
    'impactedEntity?: the link, only when it is in the DB (MISSING_DATA); ' +
    'peer1Port?: ControlPort, peer2Port?: ControlPort (set when the peer ' +
    `is confirmed stored); params: ${INSERT_FAILURE_PARAMS}, ` +
    'peer1InstanceId?, peer1PortId?, peer2InstanceId?, peer2PortId? ' +
    '(number, file IDs of a peer that is not confirmed stored); fix ' +
    'options: RESOLVE',
  [ISSUE_CODE.INSERT_FAILURE_USE_CASE]: INSERT_FAILURE_DOCS,
};

const CODE_LIST = Object.entries(ISSUE_CONTEXT_DOCS)
  .map(([code, doc]) => `- ${code}: ${doc}`)
  .join('\n');

/** Swagger description of `ApiIssueItem.relatedEntities`. */
export const RELATED_ENTITIES_DESCRIPTION =
  'Entities the issue concerns, by role; omitted when there are none. ' +
  'A role holds one entity, a list of entities, or a list of groups ' +
  '(objects whose values are entities or lists of entities). The message ' +
  'names single entities; lists are given here only.\n\n' +
  'Roles, params, and fix-option kinds by code ("-": none; codes not ' +
  'listed carry none):\n' +
  CODE_LIST;

/** Swagger description of `ApiIssueItem.params`. */
export const ISSUE_PARAMS_DESCRIPTION =
  'Machine context of the issue that is not an entity, by name; omitted ' +
  'when there is none. The params of each code are listed under ' +
  'relatedEntities.';

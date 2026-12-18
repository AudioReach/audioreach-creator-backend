/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {
  ControlPortRef,
  DataPortRef,
  EntityRef,
  SpfModuleRef,
} from '../identity/entity-identity.js';
import type {ISSUE_CODE} from '../../shared/issues/operational-codes.js';
import type {
  InsertFailureOutcome,
  InsertFailurePart,
  InsertFailureReason,
} from '../validation/insert-failures/insert-failure-reason.js';
import type {LinkRecordOrigin} from '../validation/upload/upload-link-candidate.js';
import type {LinkKind} from '../validation/upload/upload-link-issue-words.js';

/** No related entities, params, or fix options. */
export type NoContext = Record<never, never>;

/** A value in `params`: machine context that is not an entity. */
export type ParamValue = string | number;

/**
 * One entry in a list of groups: entities that belong together, such as the
 * key and the two subgraphs of one KV conflict. A group holds entities and
 * lists of entities only; groups are not nested.
 *
 * @example One KV conflict of `ROUTING_DFS_NO_VALID_COMBINATION`:
 * ```ts
 * {
 *   key: {entityType: 'KeyDefinition', systemId: 0x10},
 *   subgraphs: [
 *     {entityType: 'Subgraph', systemId: 5},
 *     {entityType: 'Subgraph', systemId: 6},
 *   ],
 * }
 * ```
 */
export type RelatedEntityGroup = Readonly<
  Record<string, EntityRef | readonly EntityRef[] | undefined>
>;

/**
 * A value in `relatedEntities`: one entity, a list, or a list of groups.
 *
 * @example The three forms, each under its role:
 * ```ts
 * // One entity (ROUTING_PREVAL_DATALINK_INTEGRITY)
 * source: {entityType: 'Subgraph', systemId: 5}
 *
 * // A list of entities (ROUTING_EC_MULTIPLE_LINKS)
 * ecDataLinks: [
 *   {entityType: 'DataLink', systemId: 0x20},
 *   {entityType: 'DataLink', systemId: 0x21},
 * ]
 *
 * // A list of groups (ROUTING_DFS_NO_VALID_COMBINATION)
 * conflicts: [
 *   {key: {entityType: 'KeyDefinition', systemId: 0x10}, subgraphs: [...]},
 *   {key: {entityType: 'KeyDefinition', systemId: 0x11}, subgraphs: [...]},
 * ]
 * ```
 */
export type RelatedEntitiesValue =
  | EntityRef
  | readonly EntityRef[]
  | readonly RelatedEntityGroup[];

/**
 * Related entities by role. The role names come from the code's entry in
 * `IssueContextMap`; an optional role may be left out.
 *
 * @example `relatedEntities` of `ROUTING_PREVAL_ADDITION_SCOPE_CONFLICT`:
 * ```ts
 * {
 *   subgraphs: [{entityType: 'Subgraph', systemId: 7}],
 *   dataLinks: [],
 *   controlLinks: [{entityType: 'ControlLink', systemId: 0x30}],
 * }
 * ```
 */
type RelatedEntities = Readonly<
  Record<string, RelatedEntitiesValue | undefined>
>;

/** Params by name. */
type Params = Readonly<Record<string, ParamValue>>;

/** The context of one fix-option kind. */
interface Context<
  R extends RelatedEntities = NoContext,
  P extends Params = NoContext,
> {
  relatedEntities: R;
  params: P;
}

/** The context of one issue code, with the fix-option kinds it offers. */
interface CodeContext<
  R extends RelatedEntities = NoContext,
  P extends Params = NoContext,
  F extends Readonly<Record<string, Context<RelatedEntities, Params>>> =
    NoContext,
> extends Context<R, P> {
  fixOptions: F;
}

type Subgraphs = readonly EntityRef<'Subgraph'>[];
type DataLinks = readonly EntityRef<'DataLink'>[];
type ControlLinks = readonly EntityRef<'ControlLink'>[];
type ValueDefinitions = readonly EntityRef<'ValueDefinition'>[];
type ChainNode = EntityRef<'SpfModule'> | EntityRef<'Subsystem'>;

/** The subgraphs and links that a request or edit refers to but are missing. */
type MissingComponents = CodeContext<{
  subgraphs: Subgraphs;
  dataLinks: DataLinks;
  controlLinks: ControlLinks;
}>;

/**
 * A container is missing a property row, or the row's payload does not parse.
 * `impactedEntity`: the container. `property`: the container property
 * definition of the row.
 */
type ContainerPropertyIssue = CodeContext<{
  property: EntityRef<'ContainerPropertyDefinition'>;
}>;

/** The params every ARC-INSERT-* issue has. */
type InsertFailureParams = {
  /** Why the DB refused the row. The client can tell kinds of refusal apart without reading the text. */
  reason: InsertFailureReason;
  /** The child part refused, when a child row was refused rather than the aggregate's own row. */
  part?: InsertFailurePart;
  /** Whether the entity is in the DB: `NOT_LOADED` (not in the DB) or `MISSING_DATA` (in the DB, some child rows missing). */
  outcome: InsertFailureOutcome;
  /** Links the stored issue to its RESOLVE fix. */
  uploadIssueKey: string;
};

/** The RESOLVE fix of an ARC-INSERT-* issue; its text depends on the outcome. */
type InsertFailureResolve = {
  RESOLVE: Context<
    NoContext,
    {
      /** The issue's outcome; picks "is not loaded" or "is missing some data". */
      outcome: InsertFailureOutcome;
    }
  >;
};

/**
 * A row the DB refused during upload, for every entity type except links.
 * Category `DATA_LOSS`, severity `FATAL`. `impactedEntity`: the entity,
 * only when it is in the DB (`outcome` is `MISSING_DATA`) and its type has
 * an identity type; otherwise it is left out and the entity is named
 * through `name` / `naturalId`.
 */
type InsertFailureIssue = CodeContext<
  NoContext,
  InsertFailureParams & {
    /** The entity's name from the file; set when there is no `impactedEntity`. */
    name?: string;
    /** The entity's natural ID from the file; set when there is no `impactedEntity`. */
    naturalId?: number;
  },
  InsertFailureResolve
>;

/**
 * A data link row the DB refused during upload. The link is named by its
 * two ends, each one way only: by its port reference when the end is
 * confirmed stored; else by its file IDs; else not at all (an unknown
 * port). `impactedEntity`: the link, only when it is in the DB.
 */
type DataLinkInsertFailureIssue = CodeContext<
  {
    /** The source port, named with its module or subsystem; set when the source end is confirmed stored. */
    sourcePort?: DataPortRef;
    /** The destination port, named with its module or subsystem; set when the destination end is confirmed stored. */
    destinationPort?: DataPortRef;
  },
  InsertFailureParams & {
    /** Source module or subsystem instance ID from the file; set when `sourcePort` is not set and the end is known. */
    sourceInstanceId?: number;
    /** Source port ID from the file; set with `sourceInstanceId`. */
    sourcePortId?: number;
    /** Destination module or subsystem instance ID from the file; set when `destinationPort` is not set and the end is known. */
    destinationInstanceId?: number;
    /** Destination port ID from the file; set with `destinationInstanceId`. */
    destinationPortId?: number;
  },
  InsertFailureResolve
>;

/**
 * A control link row the DB refused during upload; named by its two peers
 * the same way as a data link by its ends.
 */
type ControlLinkInsertFailureIssue = CodeContext<
  {
    /** Peer 1's control port, named with its module or subsystem; set when peer 1 is confirmed stored. */
    peer1Port?: ControlPortRef;
    /** Peer 2's control port, named with its module or subsystem; set when peer 2 is confirmed stored. */
    peer2Port?: ControlPortRef;
  },
  InsertFailureParams & {
    /** Peer 1 module or subsystem instance ID from the file; set when `peer1Port` is not set and the peer is known. */
    peer1InstanceId?: number;
    /** Peer 1 control port ID from the file; set with `peer1InstanceId`. */
    peer1PortId?: number;
    /** Peer 2 module or subsystem instance ID from the file; set when `peer2Port` is not set and the peer is known. */
    peer2InstanceId?: number;
    /** Peer 2 control port ID from the file; set with `peer2InstanceId`. */
    peer2PortId?: number;
  },
  InsertFailureResolve
>;

/**
 * The two port references that name a held-back upload link, for a code that
 * covers data and control links.
 * `params.linkKind` says which pair is set.
 */
type LinkPortRefs = {
  /** Data link: the source port, named with its module. Set when `linkKind` is `DATA`. */
  sourcePort?: DataPortRef;
  /** Data link: the destination port, named with its module. Set when `linkKind` is `DATA`. */
  destinationPort?: DataPortRef;
  /** Control link: peer 1's control port, named with its module. Set when `linkKind` is `CONTROL`. */
  peer1Port?: ControlPortRef;
  /** Control link: peer 2's control port, named with its module. Set when `linkKind` is `CONTROL`. */
  peer2Port?: ControlPortRef;
};

/**
 * The context of every issue code that is produced as a fact, keyed by the
 * code's wire value. A code is added here when its producer is converted.
 *
 * Lists in `relatedEntities` are not repeated in the message; the message
 * names single entities and describes the lists.
 */
export interface IssueContextMap {
  [ISSUE_CODE.ENTITY_NOT_FOUND]: CodeContext;
  /**
   * `impactedEntity`: the entity that was skipped. `missingEntity`: the
   * entity it references that was not found, when the read knows it.
   */
  [ISSUE_CODE.ENTITY_UNRESOLVED_REFERENCE]: CodeContext<{
    missingEntity?: EntityRef;
  }>;

  [ISSUE_CODE.ROUTING_PREVAL_DUPLICATE_ACTIVE_SUBGRAPH_SELECTION]: CodeContext<{
    subgraphs: Subgraphs;
  }>;
  /** The entities added in this session that the request does not include. */
  [ISSUE_CODE.ROUTING_PREVAL_ADDITION_SCOPE_CONFLICT]: MissingComponents;
  /** `impactedEntity`: the data link; one or both endpoints are missing. */
  [ISSUE_CODE.ROUTING_PREVAL_DATALINK_INTEGRITY]: CodeContext<{
    source: EntityRef<'Subgraph'>;
    destination: EntityRef<'Subgraph'>;
  }>;
  [ISSUE_CODE.ROUTING_PHASE0_INCOMPLETE_DATA_CHAIN]: CodeContext<{
    startModule: EntityRef<'SpfModule'>;
    lastReachableNode: ChainNode;
  }>;
  [ISSUE_CODE.ROUTING_PHASE0_INCOMPLETE_CONTROL_CHAIN]: CodeContext<{
    reachableNodes: readonly ChainNode[];
  }>;
  [ISSUE_CODE.ROUTING_MDF_KV_ASSIGNED]: CodeContext;
  [ISSUE_CODE.ROUTING_ISLAND_DETECTED]: CodeContext;
  /** `unselectedUsecases`: affected use cases the request does not include. */
  [ISSUE_CODE.ROUTING_DELETION_SELECTION_REQUIRED]: CodeContext<{
    unselectedUsecases: readonly EntityRef<'UseCase'>[];
  }>;
  /** The remaining topology that the request does not include. */
  [ISSUE_CODE.ROUTING_DELETION_SCOPE_INCOMPLETE]: MissingComponents;
  /** `impactedEntity`: the link; `subgraph`: its uncovered endpoint. */
  [ISSUE_CODE.ROUTING_INTER_USECASE_ENDPOINT_UNCOVERED]: CodeContext<{
    subgraph: EntityRef<'Subgraph'>;
  }>;
  /** `lostConnections`: subgraph pairs whose only data link was deleted. */
  [ISSUE_CODE.ROUTING_UC_AUTO_ISLAND]: CodeContext<{
    lostConnections: readonly {
      readonly source: EntityRef<'Subgraph'>;
      readonly destination: EntityRef<'Subgraph'>;
      readonly deletedDataLink: EntityRef<'DataLink'>;
    }[];
  }>;
  /** `values`: values of the same key assigned to one subgraph. */
  [ISSUE_CODE.ROUTING_SGKV_MALFORMED]: CodeContext<{values: ValueDefinitions}>;
  /** `values`: values missing from the file's definitions. */
  [ISSUE_CODE.ROUTING_SGKV_VALUE_NOT_FOUND]: CodeContext<{
    values: ValueDefinitions;
  }>;
  [ISSUE_CODE.ROUTING_CYCLE_DETECTED]: CodeContext;
  /** `cycle`: the subgraphs in cycle order; `dataLinks`: links forming it. */
  [ISSUE_CODE.ROUTING_MANUAL_CYCLE]: CodeContext<{
    cycle: Subgraphs;
    dataLinks: DataLinks;
  }>;
  /** `subgraphs`: the subgraphs of the requested manual topology. */
  [ISSUE_CODE.ROUTING_MANUAL_GKV_CONFLICT]: CodeContext<{
    gkvValues: ValueDefinitions;
    subgraphs: Subgraphs;
  }>;
  /** `conflicts`: each key with the two subgraphs that disagree on it. */
  [ISSUE_CODE.ROUTING_DFS_NO_VALID_COMBINATION]: CodeContext<{
    path: Subgraphs;
    conflicts: readonly {
      readonly key: EntityRef<'KeyDefinition'>;
      readonly subgraphs: Subgraphs;
    }[];
  }>;
  /** `impactedEntity`: the use case. */
  [ISSUE_CODE.ROUTING_EC_MULTIPLE_LINKS]: CodeContext<
    {ecDataLinks: DataLinks},
    {pairCount: number}
  >;
  /** `impactedEntity`: the second EC data link. */
  [ISSUE_CODE.ROUTING_EC_MULTIPLE_ON_PATH]: CodeContext<{
    path: Subgraphs;
    firstEcDataLink: EntityRef<'DataLink'>;
    secondEcDataLink: EntityRef<'DataLink'>;
  }>;
  /** `keys`: the keys on which the path's subgraphs conflict. */
  [ISSUE_CODE.ROUTING_EC_BRIDGE_INCOMPATIBLE]: CodeContext<{
    path: Subgraphs;
    ecDataLinks: DataLinks;
    keys: readonly EntityRef<'KeyDefinition'>[];
  }>;
  /**
   * `impactedEntity`: the edited use case, missing when it no longer exists.
   * The lists hold the components the edit refers to that no longer exist.
   */
  [ISSUE_CODE.ROUTING_MANUAL_UC_BROKEN_DEPS]: CodeContext<
    MissingComponents['relatedEntities'],
    NoContext,
    {DELETE_STALE_EDIT: Context}
  >;
  /** `gkvValues`: the key values that the manual edits share. */
  [ISSUE_CODE.ROUTING_MULTIPLE_MANUAL_GKV_OVERRIDES]: CodeContext<{
    gkvValues: ValueDefinitions;
  }>;
  /**
   * Fix-option kinds are the `COLLISION_RESOLUTION_MODE` values, written as
   * literals because domain cannot import application. `usecase` is the
   * existing use case of the collision, when there is one.
   */
  [ISSUE_CODE.ROUTING_SAME_GKV_CHOICE_REQUIRED]: CodeContext<
    {gkvValues: ValueDefinitions},
    {collisionId: string},
    {
      SELECT_CANDIDATE: Context<
        {usecase?: EntityRef<'UseCase'>; subgraphs: Subgraphs},
        {candidateNumber: number}
      >;
      KEEP_EXISTING: Context<{
        usecase: EntityRef<'UseCase'>;
        subgraphs: Subgraphs;
      }>;
      MERGE_ALL: Context<{
        usecase?: EntityRef<'UseCase'>;
        subgraphs: Subgraphs;
      }>;
    }
  >;
  [ISSUE_CODE.ROUTING_SAME_GKV_CHOICE_STALE]: CodeContext<
    NoContext,
    {collisionId: string}
  >;
  [ISSUE_CODE.ROUTING_ORPHAN_SUBGRAPH]: CodeContext;
  [ISSUE_CODE.ROUTING_ORPHAN_SG_HAS_KVS]: CodeContext;
  [ISSUE_CODE.ROUTING_ORPHAN_SUBSYSTEM]: CodeContext;
  [ISSUE_CODE.ROUTING_ORPHAN_DATA_LINK]: CodeContext;
  [ISSUE_CODE.ROUTING_ORPHAN_CONTROL_LINK]: CodeContext;
  [ISSUE_CODE.ROUTING_STAGING_PAIR_ENDPOINT_MISSING]: CodeContext<{
    source: EntityRef<'Subgraph'>;
    destination: EntityRef<'Subgraph'>;
  }>;
  /** `impactedEntity`: the use case. `subgraphs`: members missing after the commit. */
  [ISSUE_CODE.COMMIT_UC_SUBGRAPH_MISSING]: CodeContext<{subgraphs: Subgraphs}>;
  /**
   * `impactedEntity`: the use case. No data link runs from `source` to
   * `destination`, and either a data link runs the other way or no control
   * link joins them.
   */
  [ISSUE_CODE.COMMIT_UC_PAIR_UNSUPPORTED]: CodeContext<{
    source: EntityRef<'Subgraph'>;
    destination: EntityRef<'Subgraph'>;
  }>;
  /**
   * `impactedEntity`: the committed use case that the commit breaks. The lists
   * hold the staged deletions that break it; they are empty when the cause is
   * an update (for example a link moved to other ports).
   */
  [ISSUE_CODE.COMMIT_ROUTING_REQUIRED]: MissingComponents;
  [ISSUE_CODE.COMMIT_ORPHAN_SUBGRAPH]: CodeContext;
  [ISSUE_CODE.COMMIT_ORPHAN_SUBSYSTEM]: CodeContext;
  [ISSUE_CODE.COMMIT_ORPHAN_DATA_LINK]: CodeContext;
  [ISSUE_CODE.COMMIT_ORPHAN_CONTROL_LINK]: CodeContext;
  /** Same roles and fix option as `ROUTING_MANUAL_UC_BROKEN_DEPS`. */
  [ISSUE_CODE.COMMIT_MANUAL_UC_BROKEN_DEPS]: CodeContext<
    MissingComponents['relatedEntities'],
    NoContext,
    {DELETE_STALE_EDIT: Context}
  >;

  // Validation rules (validation-rules-design §5.8, §7, §8).
  /**
   * `impactedEntity`: the module. `zeroKeyCkv`: its zero-key CKV entry.
   * `nonZeroCount`: how many non-zero CKV entries the module also has.
   * The fix option names the module again in `module`, because a
   * fix-option template does not see `impactedEntity`.
   */
  [ISSUE_CODE.MODULE_ZERO_CKV_MIX]: CodeContext<
    {zeroKeyCkv: EntityRef<'Ckv'>},
    {nonZeroCount: number},
    {REMOVE_ZERO_CKV: Context<{module: EntityRef<'SpfModule'>}>}
  >;
  /** The container has no data row for a required property definition. */
  [ISSUE_CODE.CONTAINER_MISSING_PROPERTY]: ContainerPropertyIssue;
  /** The container's payload for the property does not parse. */
  [ISSUE_CODE.CONTAINER_PROPERTY_PARSE_FAILURE]: ContainerPropertyIssue;
  /**
   * `impactedEntity`: the dangling (`INTER_USECASE`) data or control link.
   * `sharedUsecases`: the use cases that hold both of its subgraphs; the
   * same list is the fact's `impactedUsecases`. No fix options yet.
   */
  [ISSUE_CODE.LINK_DANGLING_SAME_USECASE]: CodeContext<{
    sharedUsecases: readonly EntityRef<'UseCase'>[];
  }>;

  // Upload issues for an entity that cannot be found. The entity is
  // never created, so there is no impactedEntity: what was not found is
  // named by the file's own IDs in params; what was found is a reference.
  /** A module instance whose module definition cannot be found for its container's processor. */
  [ISSUE_CODE.MOD_DEFINITION_NOT_FOUND]: CodeContext<
    NoContext,
    {
      /** Module instance ID from the file. */
      instanceId: number;
      /** Module ID (definition ID) of the instance, from the file. */
      moduleId: number;
      /** Processor ID of the instance's container. */
      processorId: number;
      /** Links the stored issue to its fix. */
      uploadIssueKey: string;
    },
    {RESOLVE: Context}
  >;
  /**
   * A data link whose module instance, port or subgraph cannot be found.
   * Each end is named one way only: by its port reference when the
   * module and port were found (and its subgraph is not missing); else by
   * its module reference and its port ID; else by its instance ID.
   */
  [ISSUE_CODE.LINK_DATA_ENDPOINT_NOT_FOUND]: CodeContext<
    {
      /** The source port, named with its module; set when the source module and port were found and the source subgraph is not missing. */
      sourcePort?: DataPortRef;
      /** The source module; set when it was found but `sourcePort` is not set. */
      sourceModule?: SpfModuleRef;
      /** The destination port, named with its module; set when the destination module and port were found and the destination subgraph is not missing. */
      destinationPort?: DataPortRef;
      /** The destination module; set when it was found but `destinationPort` is not set. */
      destinationModule?: SpfModuleRef;
    },
    {
      /** Source module instance ID from the file; set when the source module was not found. */
      sourceInstanceId?: number;
      /** Source port ID from the file; set when `sourceModule` is set. */
      sourcePortId?: number;
      /** Destination module instance ID from the file; set when the destination module was not found. */
      destinationInstanceId?: number;
      /** Destination port ID from the file; set when `destinationModule` is set. */
      destinationPortId?: number;
      /** Comma-separated `DATA_LINK_ENDPOINT_PART` words: what cannot be found. */
      missing: string;
      /** Links the stored issue to its fix. */
      uploadIssueKey: string;
    },
    {RESOLVE: Context}
  >;
  /**
   * A control link whose module instance, control port or subgraph cannot
   * be found. Each peer is named one way only: by its port reference
   * when the module and port were found (and its subgraph is not missing);
   * else by its module reference and its port ID; else by its instance ID.
   */
  [ISSUE_CODE.LINK_CONTROL_ENDPOINT_NOT_FOUND]: CodeContext<
    {
      /** Peer 1's control port, named with its module; set when peer 1's module and port were found and its subgraph is not missing. */
      peer1Port?: ControlPortRef;
      /** Peer 1's module; set when it was found but `peer1Port` is not set. */
      peer1Module?: SpfModuleRef;
      /** Peer 2's control port, named with its module; set when peer 2's module and port were found and its subgraph is not missing. */
      peer2Port?: ControlPortRef;
      /** Peer 2's module; set when it was found but `peer2Port` is not set. */
      peer2Module?: SpfModuleRef;
    },
    {
      /** Peer 1 module instance ID from the file; set when peer 1's module was not found. */
      peer1InstanceId?: number;
      /** Peer 1 control port ID from the file; set when `peer1Module` is set. */
      peer1PortId?: number;
      /** Peer 2 module instance ID from the file; set when peer 2's module was not found. */
      peer2InstanceId?: number;
      /** Peer 2 control port ID from the file; set when `peer2Module` is set. */
      peer2PortId?: number;
      /** Comma-separated `CONTROL_LINK_ENDPOINT_PART` words: what cannot be found. */
      missing: string;
      /** Links the stored issue to its fix. */
      uploadIssueKey: string;
    },
    {RESOLVE: Context}
  >;

  // Upload issues for a link that was held back. The link was
  // created in memory but held back, so it is not in the DB and there is no
  // impactedEntity. Both its ends are in the DB, so the link is named by its
  // two port references; params have no file IDs.
  /**
   * A data or control link stored both as a dangling link and as an
   * SG-pair link. The user picks which one to keep.
   */
  [ISSUE_CODE.LINK_DANGLING_AND_SG_PAIR]: CodeContext<
    LinkPortRefs,
    {
      /** `DATA` or `CONTROL`: which pair of port references is set. */
      linkKind: LinkKind;
      /** Links the stored issue to its fix. */
      uploadIssueKey: string;
    },
    {KEEP_AS_DANGLING: Context; KEEP_AS_SG_PAIR: Context}
  >;

  /**
   * The same data link stored more than once in one subgraph's link
   * property or in one SG-pair. The ports and subgraphs are in the
   * DB, so they are references; each has its identity from the upload, so
   * no DB read is needed.
   */
  [ISSUE_CODE.LINK_DATA_DUPLICATE]: CodeContext<
    {
      /** The link's source port, named with its module. */
      sourcePort: DataPortRef;
      /** The link's destination port, named with its module. */
      destinationPort: DataPortRef;
      /** SUBGRAPH: the one subgraph; SUBGRAPH_PAIR: the pair's source then destination subgraph. */
      placeSubgraphs: Subgraphs;
    },
    {
      /** How many copies the place holds (at least 2). */
      copyCount: number;
      /** Where the copies are: `SUBGRAPH` or `SUBGRAPH_PAIR`. */
      placeKind: LinkRecordOrigin;
      /** Links the stored issue to its fix. */
      uploadIssueKey: string;
    },
    {INSERT_ONCE: Context}
  >;

  /**
   * The same control link (same peers and ports, in either order) stored
   * more than once in one subgraph's link property or in one SG-pair.
   * The ports and subgraphs are references, each with its identity
   * from the upload.
   */
  [ISSUE_CODE.LINK_CONTROL_DUPLICATE]: CodeContext<
    {
      /** Peer 1's control port, named with its module. */
      peer1Port: ControlPortRef;
      /** Peer 2's control port, named with its module. */
      peer2Port: ControlPortRef;
      /** SUBGRAPH: the one subgraph; SUBGRAPH_PAIR: the pair's source then destination subgraph. */
      placeSubgraphs: Subgraphs;
    },
    {
      /** How many copies the place holds (at least 2). */
      copyCount: number;
      /** Where the copies are: `SUBGRAPH` or `SUBGRAPH_PAIR`. */
      placeKind: LinkRecordOrigin;
      /** Links the stored issue to its fix. */
      uploadIssueKey: string;
    },
    {INSERT_ONCE: Context}
  >;

  /**
   * A dangling data or control link stored in only one of its two
   * subgraphs. The link is named by its port pair; the subgraphs
   * that hold no copy are references, each with its identity from the
   * upload.
   */
  [ISSUE_CODE.LINK_DANGLING_MISSING_COPY]: CodeContext<
    LinkPortRefs & {
      /** The link's source and/or destination subgraph that holds no copy (one or two, source first). */
      missingCopySubgraphs: Subgraphs;
    },
    {
      /** `DATA` or `CONTROL`: which pair of port references is set. */
      linkKind: LinkKind;
      /** Links the stored issue to its fix. */
      uploadIssueKey: string;
    },
    {INSERT_LINK: Context; DONT_LOAD: Context}
  >;

  // Upload: the DB refused a row.
  /** The DB refused a key definition. */
  [ISSUE_CODE.INSERT_FAILURE_KEY_DEFINITION]: InsertFailureIssue;
  /** The DB refused a tag definition. */
  [ISSUE_CODE.INSERT_FAILURE_TAG_DEFINITION]: InsertFailureIssue;
  /** The DB refused a processor definition. */
  [ISSUE_CODE.INSERT_FAILURE_PROCESSOR_DEFINITION]: InsertFailureIssue;
  /** The DB refused a container type definition. */
  [ISSUE_CODE.INSERT_FAILURE_CONTAINER_TYPE]: InsertFailureIssue;
  /** The DB refused an SPF module definition. */
  [ISSUE_CODE.INSERT_FAILURE_SPF_MODULE_DEFINITION]: InsertFailureIssue;
  /** The DB refused a driver module definition. */
  [ISSUE_CODE.INSERT_FAILURE_DRIVER_MODULE_DEFINITION]: InsertFailureIssue;
  /** The DB refused a VCPM module definition. */
  [ISSUE_CODE.INSERT_FAILURE_VCPM_MODULE_DEFINITION]: InsertFailureIssue;
  /** The DB refused a subgraph property definition. */
  [ISSUE_CODE.INSERT_FAILURE_SUBGRAPH_PROPERTY_DEFINITION]: InsertFailureIssue;
  /** The DB refused a container property definition. */
  [ISSUE_CODE.INSERT_FAILURE_CONTAINER_PROPERTY_DEFINITION]: InsertFailureIssue;
  /** The DB refused a driver property definition. */
  [ISSUE_CODE.INSERT_FAILURE_DRIVER_PROPERTY_DEFINITION]: InsertFailureIssue;
  /** The DB refused a module manager data row. */
  [ISSUE_CODE.INSERT_FAILURE_MODULE_MANAGER_DATA]: InsertFailureIssue;
  /** The DB refused a subgraph. */
  [ISSUE_CODE.INSERT_FAILURE_SUBGRAPH]: InsertFailureIssue;
  /** The DB refused a container. */
  [ISSUE_CODE.INSERT_FAILURE_CONTAINER]: InsertFailureIssue;
  /** The DB refused an SPF module. */
  [ISSUE_CODE.INSERT_FAILURE_SPF_MODULE]: InsertFailureIssue;
  /** The DB refused a subsystem. */
  [ISSUE_CODE.INSERT_FAILURE_SUBSYSTEM]: InsertFailureIssue;
  /** The DB refused a driver module. */
  [ISSUE_CODE.INSERT_FAILURE_DRIVER_MODULE]: InsertFailureIssue;
  /** The DB refused a data link. */
  [ISSUE_CODE.INSERT_FAILURE_DATA_LINK]: DataLinkInsertFailureIssue;
  /** The DB refused a control link. */
  [ISSUE_CODE.INSERT_FAILURE_CONTROL_LINK]: ControlLinkInsertFailureIssue;
  /** The DB refused a use case. */
  [ISSUE_CODE.INSERT_FAILURE_USE_CASE]: InsertFailureIssue;
}

/** An issue code that is produced as a fact. */
export type IssueFactCode = keyof IssueContextMap;

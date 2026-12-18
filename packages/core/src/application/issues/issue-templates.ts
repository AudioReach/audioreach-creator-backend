/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {
  IssueContextMap,
  IssueFactCode,
} from '../../domain/issues/issue-context-map.js';
import {
  CONTROL_LINK_ENDPOINT_PART,
  DATA_LINK_ENDPOINT_PART,
} from '../../domain/validation/upload/upload-build-issue.factory.js';
import {LINK_RECORD_ORIGIN} from '../../domain/validation/upload/upload-link-candidate.js';
import {LINK_KIND} from '../../domain/validation/upload/upload-link-issue-words.js';
import {ISSUE_CODE} from '../../shared/issues/operational-codes.js';
import {BinaryUtils} from '../../shared/utilities/binary-utils.js';
import {
  INSERT_FAILURE_PART,
  INSERT_FAILURE_REASON,
  type InsertFailurePart,
  type InsertFailureReason,
} from '../ports/persistence/repositories/bulk-import/bulk-insert-result-types.js';
import {
  INSERT_FAILURE_OUTCOME,
  type InsertFailureOutcome,
} from '../../domain/validation/insert-failures/insert-failure-reason.js';
import type {IssueOf, RenderedEntityRef, RenderedFixOptionOf} from './issue.js';

/** A rendered issue without its text: what a message template reads. */
export type IssueDraft<C extends IssueFactCode> = Omit<
  IssueOf<C>,
  'message' | 'fixOptions'
>;

type FixOptionKinds<C extends IssueFactCode> = IssueContextMap[C]['fixOptions'];

/** A rendered fix option without its text: what its template reads. */
export type FixOptionDraft<
  C extends IssueFactCode,
  K extends keyof FixOptionKinds<C>,
> = Omit<RenderedFixOptionOf<C, K>, 'description'>;

/** The codes that offer fix options. */
export type FixOptionCode = {
  [C in IssueFactCode]: keyof FixOptionKinds<C> extends never ? never : C;
}[IssueFactCode];

/** The message template of each code. */
type MessageTemplates = {
  readonly [C in IssueFactCode]: (issue: IssueDraft<C>) => string;
};

/** The description template of each fix-option kind, by code. */
type FixOptionTemplates = {
  readonly [C in FixOptionCode]: {
    readonly [K in keyof FixOptionKinds<C>]: (
      option: FixOptionDraft<C, K>,
    ) => string;
  };
};

/** The display name of the impacted entity, or `fallback` when it has none. */
function impacted(
  issue: {readonly impactedEntity?: RenderedEntityRef},
  fallback: string,
): string {
  return issue.impactedEntity?.displayName ?? fallback;
}

function name(ref: RenderedEntityRef): string {
  return ref.displayName;
}

/** Joins words as `a`, `a and b`, or `a, b and c`. */
function joinWithAnd(words: readonly string[]): string {
  return words.length <= 1
    ? words.join('')
    : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`;
}

/** Names the lists that are not empty, e.g. `subgraphs and data links`. */
function missingKinds(missing: {
  readonly subgraphs: readonly unknown[];
  readonly dataLinks: readonly unknown[];
  readonly controlLinks: readonly unknown[];
}): string {
  return joinWithAnd(
    [
      missing.subgraphs.length > 0 && 'subgraphs',
      missing.dataLinks.length > 0 && 'data links',
      missing.controlLinks.length > 0 && 'control links',
    ].filter((kind): kind is string => kind !== false),
  );
}

/**
 * Describes a list without repeating it: the entity's name for a list of
 * one, otherwise a count such as `2 use cases`.
 */
function describeList(
  refs: readonly RenderedEntityRef[],
  plural: string,
): string {
  return refs.length === 1 ? name(refs[0]) : `${refs.length} ${plural}`;
}

/** What every ARC-INSERT-* message reads from its params. */
interface InsertFailureDraftParams {
  /** Why the DB refused the row; picks the reason phrase. */
  readonly reason: InsertFailureReason;
  /** The refused child part; picks the sentence subject. */
  readonly part?: InsertFailurePart;
  /** Whether the entity is in the DB; picks "was not loaded" or "was loaded with some data missing". */
  readonly outcome: InsertFailureOutcome;
}

/** What an ARC-INSERT-* message, other than a link's, reads from its issue. */
interface InsertFailureDraft {
  /** The entity, when it is in the DB and its type has an identity type. */
  readonly impactedEntity?: RenderedEntityRef;
  /** The refusal, and the file values that name the entity when there is no reference. */
  readonly params: InsertFailureDraftParams & {
    /** The entity's name from the file, when no reference names it. */
    readonly name?: string;
    /** The entity's natural ID from the file, when no reference names it. */
    readonly naturalId?: number;
  };
}

/**
 * Names the entity of an ARC-INSERT-* issue: its reference when there is
 * one, else its name and natural ID from the file, else only its type,
 * e.g. `A driver module`.
 */
function refusedRowSubject(
  issue: InsertFailureDraft,
  label: string,
  noun: string,
): string {
  if (issue.impactedEntity) return issue.impactedEntity.displayName;
  const {name, naturalId} = issue.params;
  const hex = naturalId === undefined ? undefined : hexId(naturalId);
  if (name === undefined) return hex ? `${label} ${hex}` : `A ${noun}`;
  return hex ? `${label} '${name}' (${hex})` : `${label} '${name}'`;
}

/** The sentence subject for each refused child part, e.g. "its CKV data". */
const PART_SUBJECTS: Readonly<Record<InsertFailurePart, string>> = {
  [INSERT_FAILURE_PART.DATA_PORT]: 'its data port',
  [INSERT_FAILURE_PART.CONTROL_PORT]: 'its control port',
  [INSERT_FAILURE_PART.INTENT]: 'its intent',
  [INSERT_FAILURE_PART.MODULE_TAG]: 'its tag',
  [INSERT_FAILURE_PART.CKV]: 'its CKV',
  [INSERT_FAILURE_PART.CKV_DATA]: 'its CKV data',
  [INSERT_FAILURE_PART.TKV]: 'its TKV',
  [INSERT_FAILURE_PART.TKV_DATA]: 'its TKV data',
  [INSERT_FAILURE_PART.FILTERED_KEY]: 'its filtered key',
  [INSERT_FAILURE_PART.DKV]: 'its DKV',
  [INSERT_FAILURE_PART.DKV_DATA]: 'its DKV data',
  [INSERT_FAILURE_PART.PROPERTY_DATA]: 'its property data',
  [INSERT_FAILURE_PART.VCPM_INSTANCE]: 'its VCPM module',
  [INSERT_FAILURE_PART.VCPM_CKV]: 'its VCPM CKV',
  [INSERT_FAILURE_PART.VCPM_CKV_DATA]: 'its VCPM CKV data',
  [INSERT_FAILURE_PART.SGKV]: 'its SGKV',
  [INSERT_FAILURE_PART.KEY_VALUE]: 'its value',
  [INSERT_FAILURE_PART.TAG_KEY]: 'its key',
  [INSERT_FAILURE_PART.PARAMETER_DEFINITION]: 'its parameter definition',
  [INSERT_FAILURE_PART.MODULE_ATTRIBUTE]: 'its attribute',
  [INSERT_FAILURE_PART.DATA_PORT_GROUP]: 'its data port group',
  [INSERT_FAILURE_PART.DATA_PORT_DEFINITION]: 'its data port definition',
  [INSERT_FAILURE_PART.CONTROL_PORT_DEFINITION]: 'its control port definition',
  [INSERT_FAILURE_PART.STATIC_INTENT_DEFINITION]: 'its static intent',
  [INSERT_FAILURE_PART.DYNAMIC_INTENT_DEFINITION]: 'its dynamic intent',
  [INSERT_FAILURE_PART.SUPPORTED_CONTAINER_TYPE]:
    'its supported container type',
  [INSERT_FAILURE_PART.GKV]: 'its GKV',
  [INSERT_FAILURE_PART.SUBGRAPH]: 'its subgraph list',
  [INSERT_FAILURE_PART.SUBGRAPH_CONNECTION]: 'its subgraph connection',
  [INSERT_FAILURE_PART.CATEGORY]: 'its category',
  [INSERT_FAILURE_PART.SUBSYSTEM_DATA_LINK]: 'its subsystem data link',
  [INSERT_FAILURE_PART.SUBSYSTEM_CONTROL_LINK]: 'its subsystem control link',
};

/** The reason phrase for each `InsertFailureReason`. */
function insertReasonPhrase(reason: InsertFailureReason): string {
  switch (reason) {
    case INSERT_FAILURE_REASON.DUPLICATE:
      return 'has a duplicate entry';
    case INSERT_FAILURE_REASON.MISSING_REFERENCE:
      return 'refers to something that was not loaded';
    case INSERT_FAILURE_REASON.INVALID_VALUE:
      return 'has a value that is not allowed';
    case INSERT_FAILURE_REASON.UNKNOWN:
      return 'could not be stored';
    default: {
      const unhandled: never = reason;
      return String(unhandled);
    }
  }
}

/**
 * The message template of an ARC-INSERT-* code. `noun` is the entity type in
 * words, e.g. `processor`; its first letter is raised for the label used when
 * the row is named through params.
 */
function insertFailureMessage(
  noun: string,
): (issue: InsertFailureDraft) => string {
  const label = noun.charAt(0).toUpperCase() + noun.slice(1);
  return issue =>
    `${refusedRowSubject(issue, label, noun)} ${insertFailureTail(issue.params)}`;
}

/**
 * The part of an ARC-INSERT-* message after the entity, e.g. `was not
 * loaded: it has a duplicate entry.` or `was loaded with some data
 * missing: its CKV data has a duplicate entry.`
 */
function insertFailureTail(params: InsertFailureDraftParams): string {
  const loaded =
    params.outcome === INSERT_FAILURE_OUTCOME.NOT_LOADED
      ? 'was not loaded'
      : 'was loaded with some data missing';
  const subject = params.part ? PART_SUBJECTS[params.part] : 'it';
  return `${loaded}: ${subject} ${insertReasonPhrase(params.reason)}.`;
}

/** The RESOLVE fix-option template of an ARC-INSERT-* code. */
function resolveInsertFailure(noun: string): {
  readonly RESOLVE: (option: {
    readonly params: {readonly outcome: InsertFailureOutcome};
  }) => string;
} {
  return {
    RESOLVE: ({params}) =>
      params.outcome === INSERT_FAILURE_OUTCOME.NOT_LOADED
        ? `Accept that this ${noun} is not loaded and remove the issue.`
        : `Accept that this ${noun} is missing some data and remove the issue.`,
  };
}

/**
 * Names one end of a link of an ARC-INSERT-* issue: its port when it is
 * confirmed stored, else its file IDs, else `an unknown port`.
 */
function insertFailureLinkEnd(
  port: RenderedEntityRef | undefined,
  instanceId: number | undefined,
  portId: number | undefined,
): string {
  if (port) return port.displayName;
  if (instanceId === undefined) return 'an unknown port';
  return `port ${fileId(portId)} of instance ${hexId(instanceId)}`;
}

/** A file ID in hex, e.g. `0x00001001`. */
function hexId(value: number): string {
  return BinaryUtils.toHexString(value);
}

/**
 * A file ID from an upload link issue's `params`, in hex. The factory sets
 * every ID the template reads; `unknown` is shown only for a fact that was
 * not built by its factory.
 */
function fileId(value: number | undefined): string {
  return value === undefined ? 'unknown' : hexId(value);
}

/** What an upload link issue knows about one end of the link. */
interface LinkEnd {
  /** The end's port, named with its module; set when the module and port were found. */
  readonly port: RenderedEntityRef | undefined;
  /** The end's module; set when it was found and `port` is not set. */
  readonly module: RenderedEntityRef | undefined;
  /** The module instance ID from the file; set when the module was not found. */
  readonly instanceId: number | undefined;
  /** The port ID from the file; set when `module` is set. */
  readonly portId: number | undefined;
}

/**
 * Names one end of a link by the most specific name the issue has: the
 * port; else the module and the port ID; else the instance ID.
 */
function linkEndText(end: LinkEnd): string {
  if (end.port) return end.port.displayName;
  if (end.module) return `${end.module.displayName} port ${fileId(end.portId)}`;
  return `module instance ${fileId(end.instanceId)}`;
}

/** The module of one link end: its display name, else `module instance 0x…`. */
function linkEndModule(end: LinkEnd): string {
  return end.module?.displayName ?? `module instance ${fileId(end.instanceId)}`;
}

/** The part of a link end that a missing-part word names. */
type LinkEndPart = 'MODULE' | 'PORT' | 'SUBGRAPH';

/**
 * The text of one missing part of a link end. The word says whether the
 * module was found: `MODULE` means it was not, so it is named by its
 * instance ID; `PORT` and `SUBGRAPH` mean it was, so it is named by its
 * display name.
 */
function missingPartText(part: LinkEndPart, end: LinkEnd): string {
  switch (part) {
    case 'MODULE':
      return `module instance ${fileId(end.instanceId)}`;
    case 'PORT':
      return `port ${fileId(end.portId)} on ${linkEndModule(end)}`;
    case 'SUBGRAPH':
      return `subgraph of ${linkEndModule(end)}`;
  }
}

/**
 * Turns `params.missing` into text: each comma-separated word through
 * `textOf`, joined as `a`, `a and b`, or `a, b and c`.
 */
function describeMissing(
  missing: string,
  textOf: (word: string) => string,
): string {
  return joinWithAnd(
    missing
      .split(',')
      .filter(word => word !== '')
      .map(word => textOf(word)),
  );
}

/** The two ends of an ARC-LINK-002 issue. */
function dataLinkEnds(
  issue: IssueDraft<typeof ISSUE_CODE.LINK_DATA_ENDPOINT_NOT_FOUND>,
): {readonly source: LinkEnd; readonly destination: LinkEnd} {
  const {relatedEntities, params} = issue;
  return {
    source: {
      port: relatedEntities.sourcePort,
      module: relatedEntities.sourceModule,
      instanceId: params.sourceInstanceId,
      portId: params.sourcePortId,
    },
    destination: {
      port: relatedEntities.destinationPort,
      module: relatedEntities.destinationModule,
      instanceId: params.destinationInstanceId,
      portId: params.destinationPortId,
    },
  };
}

/** The text of one `DATA_LINK_ENDPOINT_PART` word; an unknown word is shown as it is. */
function dataLinkMissingText(
  word: string,
  source: LinkEnd,
  destination: LinkEnd,
): string {
  switch (word) {
    case DATA_LINK_ENDPOINT_PART.SourceModule:
      return missingPartText('MODULE', source);
    case DATA_LINK_ENDPOINT_PART.SourcePort:
      return missingPartText('PORT', source);
    case DATA_LINK_ENDPOINT_PART.SourceSubgraph:
      return missingPartText('SUBGRAPH', source);
    case DATA_LINK_ENDPOINT_PART.DestinationModule:
      return missingPartText('MODULE', destination);
    case DATA_LINK_ENDPOINT_PART.DestinationPort:
      return missingPartText('PORT', destination);
    case DATA_LINK_ENDPOINT_PART.DestinationSubgraph:
      return missingPartText('SUBGRAPH', destination);
    default:
      return word;
  }
}

/** The two peers of an ARC-LINK-004 issue. */
function controlLinkEnds(
  issue: IssueDraft<typeof ISSUE_CODE.LINK_CONTROL_ENDPOINT_NOT_FOUND>,
): {readonly peer1: LinkEnd; readonly peer2: LinkEnd} {
  const {relatedEntities, params} = issue;
  return {
    peer1: {
      port: relatedEntities.peer1Port,
      module: relatedEntities.peer1Module,
      instanceId: params.peer1InstanceId,
      portId: params.peer1PortId,
    },
    peer2: {
      port: relatedEntities.peer2Port,
      module: relatedEntities.peer2Module,
      instanceId: params.peer2InstanceId,
      portId: params.peer2PortId,
    },
  };
}

/** The text of one `CONTROL_LINK_ENDPOINT_PART` word; an unknown word is shown as it is. */
function controlLinkMissingText(
  word: string,
  peer1: LinkEnd,
  peer2: LinkEnd,
): string {
  switch (word) {
    case CONTROL_LINK_ENDPOINT_PART.Peer1Module:
      return missingPartText('MODULE', peer1);
    case CONTROL_LINK_ENDPOINT_PART.Peer1Port:
      return missingPartText('PORT', peer1);
    case CONTROL_LINK_ENDPOINT_PART.Peer1Subgraph:
      return missingPartText('SUBGRAPH', peer1);
    case CONTROL_LINK_ENDPOINT_PART.Peer2Module:
      return missingPartText('MODULE', peer2);
    case CONTROL_LINK_ENDPOINT_PART.Peer2Port:
      return missingPartText('PORT', peer2);
    case CONTROL_LINK_ENDPOINT_PART.Peer2Subgraph:
      return missingPartText('SUBGRAPH', peer2);
    default:
      return word;
  }
}

/**
 * A port of a held-back upload link: its display name (port and module).
 * `unknown port` is shown only for a fact that was not built by its rule.
 */
function portText(port: RenderedEntityRef | undefined): string {
  return port?.displayName ?? 'unknown port';
}

/** A data link's ends by its two ports: `from <port> to <port>`. */
function dataLinkByPorts(
  sourcePort: RenderedEntityRef | undefined,
  destinationPort: RenderedEntityRef | undefined,
): string {
  return `from ${portText(sourcePort)} to ${portText(destinationPort)}`;
}

/** A control link's ends by its two peer ports: `between <port> and <port>`. */
function controlLinkByPorts(
  peer1Port: RenderedEntityRef | undefined,
  peer2Port: RenderedEntityRef | undefined,
): string {
  return `between ${portText(peer1Port)} and ${portText(peer2Port)}`;
}

/** The rendered port references of a held-back link code that covers both kinds. */
interface RenderedLinkPorts {
  /** Data link: the source port. */
  readonly sourcePort?: RenderedEntityRef;
  /** Data link: the destination port. */
  readonly destinationPort?: RenderedEntityRef;
  /** Control link: peer 1's control port. */
  readonly peer1Port?: RenderedEntityRef;
  /** Control link: peer 2's control port. */
  readonly peer2Port?: RenderedEntityRef;
}

/** `data link from …` or `control link between …`, by `params.linkKind`. */
function linkByPorts(linkKind: string, ports: RenderedLinkPorts): string {
  return linkKind === LINK_KIND.Data
    ? `data link ${dataLinkByPorts(ports.sourcePort, ports.destinationPort)}`
    : `control link ${controlLinkByPorts(ports.peer1Port, ports.peer2Port)}`;
}

/** The text with its first letter in upper case. */
function capitalized(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * Where the copies of a link are: `the link list of <subgraph>` or
 * `the SG-pair from <subgraph> to <subgraph>`.
 */
function placeOfCopies(
  placeKind: string,
  subgraphs: readonly RenderedEntityRef[],
): string {
  return placeKind === LINK_RECORD_ORIGIN.Subgraph
    ? `the link list of ${name(subgraphs[0])}`
    : `the SG-pair from ${name(subgraphs[0])} to ${name(subgraphs[1])}`;
}

/**
 * Message templates. A message names single entities by `displayName`;
 * lists stay in `relatedEntities` and are described, not repeated.
 */
export const MESSAGE_TEMPLATES: MessageTemplates = {
  [ISSUE_CODE.ENTITY_NOT_FOUND]: issue =>
    `${impacted(issue, 'The entity')} was not found in this project.`,

  [ISSUE_CODE.ENTITY_UNRESOLVED_REFERENCE]: issue => {
    const missing = issue.relatedEntities.missingEntity;
    const reason =
      missing === undefined
        ? 'a reference it uses was not found in this project.'
        : `it references ${name(missing)}, which was not found in this project.`;
    return `${impacted(issue, 'An entity')} was skipped: ${reason}`;
  },

  [ISSUE_CODE.ROUTING_PREVAL_DUPLICATE_ACTIVE_SUBGRAPH_SELECTION]: () =>
    'Some subgraphs are included more than once. Include each subgraph only once.',

  [ISSUE_CODE.ROUTING_PREVAL_ADDITION_SCOPE_CONFLICT]: ({relatedEntities}) =>
    `Some ${missingKinds(relatedEntities)} added in this session are not ` +
    'included in the request. Include them, or undo those additions, and ' +
    'submit the request again.',

  [ISSUE_CODE.ROUTING_PREVAL_DATALINK_INTEGRITY]: issue =>
    `${impacted(issue, 'A data link')} connects ` +
    `${name(issue.relatedEntities.source)} to ` +
    `${name(issue.relatedEntities.destination)}, but one or both of these ` +
    'subgraphs are missing from the use case.',

  [ISSUE_CODE.ROUTING_PHASE0_INCOMPLETE_DATA_CHAIN]: ({
    relatedEntities: {startModule, lastReachableNode},
  }) =>
    `The data link from ${name(startModule)} through subsystems is ` +
    `incomplete; it ends at ${name(lastReachableNode)}. ` +
    'Complete or delete it before routing.',

  [ISSUE_CODE.ROUTING_PHASE0_INCOMPLETE_CONTROL_CHAIN]: () =>
    'A control link through subsystems is incomplete. ' +
    'Complete or delete it before routing.',

  [ISSUE_CODE.ROUTING_MDF_KV_ASSIGNED]: issue =>
    `${impacted(issue, 'A subgraph')} is an MDF subgraph, so the requested ` +
    'key values cannot be assigned to it.',

  [ISSUE_CODE.ROUTING_ISLAND_DETECTED]: issue =>
    `${impacted(issue, 'A subgraph')} has no data links to other subgraphs ` +
    'in its use case.',

  [ISSUE_CODE.ROUTING_DELETION_SELECTION_REQUIRED]: () =>
    'Some use cases affected by the changes in this session are not ' +
    'included in the request. Include all affected use cases and submit ' +
    'the request again.',

  [ISSUE_CODE.ROUTING_DELETION_SCOPE_INCOMPLETE]: ({relatedEntities}) =>
    `Some ${missingKinds(relatedEntities)} that remain in the affected use ` +
    'cases are not included in the request. Include them and submit the ' +
    'request again.',

  [ISSUE_CODE.ROUTING_INTER_USECASE_ENDPOINT_UNCOVERED]: issue =>
    `${impacted(issue, 'A link')} connects use cases, but its end at ` +
    `${name(issue.relatedEntities.subgraph)} is not in any routed or ` +
    'kept use case.',

  [ISSUE_CODE.ROUTING_UC_AUTO_ISLAND]: issue =>
    `${impacted(issue, 'A use case')} became an island use case because ` +
    'data links it needed were deleted.',

  [ISSUE_CODE.ROUTING_SGKV_MALFORMED]: issue =>
    `${impacted(issue, 'A subgraph')} has more than one value for the same ` +
    'key.',

  [ISSUE_CODE.ROUTING_SGKV_VALUE_NOT_FOUND]: issue =>
    `${impacted(issue, 'A subgraph')} has key values that do not exist in ` +
    'the file.',

  [ISSUE_CODE.ROUTING_CYCLE_DETECTED]: issue =>
    `Routing found a cycle of data links at ${impacted(issue, 'a subgraph')}. ` +
    'Routing still creates a use case for the path up to the last subgraph ' +
    'before the cycle.',

  [ISSUE_CODE.ROUTING_MANUAL_CYCLE]: () =>
    'The manual topology contains a cycle of data links.',

  [ISSUE_CODE.ROUTING_MANUAL_GKV_CONFLICT]: () =>
    'The manual use case has the same key values as other use cases.',

  [ISSUE_CODE.ROUTING_DFS_NO_VALID_COMBINATION]: issue =>
    'No combination of subgraph key values works for the routing path' +
    (issue.impactedEntity ? ` starting at ${name(issue.impactedEntity)}` : '') +
    ', because subgraphs on it have different values for the same keys.',

  [ISSUE_CODE.ROUTING_EC_MULTIPLE_LINKS]: issue =>
    `${impacted(issue, 'A use case')} contains more than one EC ` +
    'connection. A use case can contain only one.',

  [ISSUE_CODE.ROUTING_EC_MULTIPLE_ON_PATH]: ({
    relatedEntities: {firstEcDataLink, secondEcDataLink},
  }) =>
    'A routing path crosses more than one EC connection: ' +
    `${name(firstEcDataLink)} and ${name(secondEcDataLink)}.`,

  [ISSUE_CODE.ROUTING_EC_BRIDGE_INCOMPATIBLE]: () =>
    'The EC bridge path has no valid subgraph key values, because its ' +
    'subgraphs have different values for the same keys.',

  [ISSUE_CODE.ROUTING_MANUAL_UC_BROKEN_DEPS]: issue =>
    issue.impactedEntity
      ? `The manual edit of ${name(issue.impactedEntity)} refers to ` +
        'subgraphs or links that no longer exist. Remove the edit and run ' +
        'routing again.'
      : 'A manual use case edit refers to a use case that no longer exists. ' +
        'Remove the edit and run routing again.',

  [ISSUE_CODE.ROUTING_MULTIPLE_MANUAL_GKV_OVERRIDES]: () =>
    'More than one manual use case edit applies to the same key values.',

  [ISSUE_CODE.ROUTING_SAME_GKV_CHOICE_REQUIRED]: () =>
    'More than one topology competes for the same key values. ' +
    'Choose which one to keep.',

  [ISSUE_CODE.ROUTING_SAME_GKV_CHOICE_STALE]: () =>
    'The chosen option for this same key-value collision is out of date. ' +
    'Run routing again.',

  [ISSUE_CODE.ROUTING_ORPHAN_SUBGRAPH]: issue =>
    `${impacted(issue, 'A subgraph')} is not part of any use case.`,

  [ISSUE_CODE.ROUTING_ORPHAN_SG_HAS_KVS]: issue =>
    `${impacted(issue, 'A subgraph')} is not part of any use case but ` +
    'still has key values. Review it in the manual topology workflow.',

  [ISSUE_CODE.ROUTING_ORPHAN_SUBSYSTEM]: issue =>
    `${impacted(issue, 'A subsystem')} contains no modules, directly or in ` +
    'its child subsystems.',

  [ISSUE_CODE.ROUTING_ORPHAN_DATA_LINK]: issue =>
    `${impacted(issue, 'A data link')} is not part of any use case.`,

  [ISSUE_CODE.ROUTING_ORPHAN_CONTROL_LINK]: issue =>
    `${impacted(issue, 'A control link')} is not part of any use case.`,

  [ISSUE_CODE.ROUTING_STAGING_PAIR_ENDPOINT_MISSING]: ({
    relatedEntities: {source, destination},
  }) =>
    `Cannot save the connection from ${name(source)} to ${name(destination)}: ` +
    'one or both subgraphs are not in the resulting use case.',

  [ISSUE_CODE.COMMIT_UC_SUBGRAPH_MISSING]: issue =>
    `${impacted(issue, 'A use case')} contains subgraphs that will not exist ` +
    'after the commit. Run routing again or remove them from the use case.',

  [ISSUE_CODE.COMMIT_UC_PAIR_UNSUPPORTED]: issue =>
    `${impacted(issue, 'A use case')} connects ` +
    `${name(issue.relatedEntities.source)} to ` +
    `${name(issue.relatedEntities.destination)}, but no link backs that ` +
    'direction: it needs a data link from the first to the second, or, if ' +
    'no data link joins them, a control link.',

  [ISSUE_CODE.COMMIT_ROUTING_REQUIRED]: issue =>
    `The staged changes break ${impacted(issue, 'a use case')}: it uses ` +
    'subgraphs or links that are deleted or changed. Run routing again, or ' +
    'delete the use case, before committing.',

  [ISSUE_CODE.COMMIT_ORPHAN_SUBGRAPH]: issue =>
    `${impacted(issue, 'A subgraph')} would not be part of any use case after ` +
    'the commit. Add it to a use case or delete it.',

  [ISSUE_CODE.COMMIT_ORPHAN_SUBSYSTEM]: issue =>
    `${impacted(issue, 'A subsystem')} would contain no modules after the ` +
    'commit, directly or in its child subsystems.',

  [ISSUE_CODE.COMMIT_ORPHAN_DATA_LINK]: issue =>
    `${impacted(issue, 'A data link')} would not be part of any use case ` +
    'after the commit.',

  [ISSUE_CODE.COMMIT_ORPHAN_CONTROL_LINK]: issue =>
    `${impacted(issue, 'A control link')} would not be part of any use case ` +
    'after the commit.',

  [ISSUE_CODE.COMMIT_MANUAL_UC_BROKEN_DEPS]: issue =>
    issue.impactedEntity
      ? `The manual edit of ${name(issue.impactedEntity)} refers to subgraphs ` +
        'or links that will not exist after the commit. Remove the edit and ' +
        'run routing again.'
      : 'A manual use case edit refers to a use case that will not exist ' +
        'after the commit. Remove the edit and run routing again.',
  [ISSUE_CODE.MODULE_ZERO_CKV_MIX]: issue =>
    `${impacted(issue, 'A module')} has a zero-key CKV entry alongside ` +
    `${issue.params.nonZeroCount} non-zero CKV entries.`,

  [ISSUE_CODE.CONTAINER_MISSING_PROPERTY]: issue =>
    `${impacted(issue, 'A container')} is missing the required ` +
    `${name(issue.relatedEntities.property)}.`,

  [ISSUE_CODE.CONTAINER_PROPERTY_PARSE_FAILURE]: issue =>
    `The payload of ${name(issue.relatedEntities.property)} on ` +
    `${impacted(issue, 'a container')} does not parse.`,

  [ISSUE_CODE.LINK_DANGLING_SAME_USECASE]: issue =>
    `${impacted(issue, 'A link')} is a dangling link, but both of its ` +
    'subgraphs are in ' +
    `${describeList(issue.relatedEntities.sharedUsecases, 'use cases')}. ` +
    'It should be an SG-pair link.',

  [ISSUE_CODE.MOD_DEFINITION_NOT_FOUND]: issue =>
    `Module instance ${hexId(issue.params.instanceId)} ` +
    `(module ID ${hexId(issue.params.moduleId)}) was not loaded: its module ` +
    `definition cannot be found for processor ${hexId(issue.params.processorId)}.`,

  [ISSUE_CODE.LINK_DATA_ENDPOINT_NOT_FOUND]: issue => {
    const {source, destination} = dataLinkEnds(issue);
    const missing = describeMissing(issue.params.missing, word =>
      dataLinkMissingText(word, source, destination),
    );
    return (
      `Data link from ${linkEndText(source)} to ${linkEndText(destination)} ` +
      `was not loaded: ${missing} cannot be found.`
    );
  },

  [ISSUE_CODE.LINK_CONTROL_ENDPOINT_NOT_FOUND]: issue => {
    const {peer1, peer2} = controlLinkEnds(issue);
    const missing = describeMissing(issue.params.missing, word =>
      controlLinkMissingText(word, peer1, peer2),
    );
    return (
      `Control link between ${linkEndText(peer1)} and ${linkEndText(peer2)} ` +
      `was not loaded: ${missing} cannot be found.`
    );
  },

  [ISSUE_CODE.LINK_DANGLING_AND_SG_PAIR]: ({params, relatedEntities}) =>
    `${capitalized(linkByPorts(params.linkKind, relatedEntities))} was not ` +
    'loaded: the file stores it both as a dangling link and as an SG-pair ' +
    'link. Choose which one to keep.',

  [ISSUE_CODE.LINK_DATA_DUPLICATE]: ({params, relatedEntities}) =>
    `Data link ${dataLinkByPorts(
      relatedEntities.sourcePort,
      relatedEntities.destinationPort,
    )} was not loaded: it is stored ${params.copyCount} times in ` +
    `${placeOfCopies(params.placeKind, relatedEntities.placeSubgraphs)}.`,

  [ISSUE_CODE.LINK_CONTROL_DUPLICATE]: ({params, relatedEntities}) =>
    `Control link ${controlLinkByPorts(
      relatedEntities.peer1Port,
      relatedEntities.peer2Port,
    )} was not loaded: it is stored ${params.copyCount} times in ` +
    `${placeOfCopies(params.placeKind, relatedEntities.placeSubgraphs)}.`,

  [ISSUE_CODE.LINK_DANGLING_MISSING_COPY]: ({params, relatedEntities}) => {
    const subgraphs = relatedEntities.missingCopySubgraphs;
    const one = subgraphs.length === 1;
    return (
      `Dangling ${linkByPorts(params.linkKind, relatedEntities)} was not ` +
      `loaded: its ${one ? 'copy' : 'copies'} in ` +
      `${joinWithAnd(subgraphs.map(subgraph => name(subgraph)))} ${one ? 'is' : 'are'} missing.`
    );
  },

  [ISSUE_CODE.INSERT_FAILURE_KEY_DEFINITION]: insertFailureMessage('key'),
  [ISSUE_CODE.INSERT_FAILURE_TAG_DEFINITION]: insertFailureMessage('tag'),
  [ISSUE_CODE.INSERT_FAILURE_PROCESSOR_DEFINITION]:
    insertFailureMessage('processor'),
  [ISSUE_CODE.INSERT_FAILURE_CONTAINER_TYPE]:
    insertFailureMessage('container type'),
  [ISSUE_CODE.INSERT_FAILURE_SPF_MODULE_DEFINITION]:
    insertFailureMessage('module definition'),
  [ISSUE_CODE.INSERT_FAILURE_DRIVER_MODULE_DEFINITION]: insertFailureMessage(
    'driver module definition',
  ),
  [ISSUE_CODE.INSERT_FAILURE_VCPM_MODULE_DEFINITION]: insertFailureMessage(
    'VCPM module definition',
  ),
  [ISSUE_CODE.INSERT_FAILURE_SUBGRAPH_PROPERTY_DEFINITION]:
    insertFailureMessage('subgraph property'),
  [ISSUE_CODE.INSERT_FAILURE_CONTAINER_PROPERTY_DEFINITION]:
    insertFailureMessage('container property'),
  [ISSUE_CODE.INSERT_FAILURE_DRIVER_PROPERTY_DEFINITION]:
    insertFailureMessage('driver property'),
  [ISSUE_CODE.INSERT_FAILURE_MODULE_MANAGER_DATA]: insertFailureMessage(
    'module manager file',
  ),
  [ISSUE_CODE.INSERT_FAILURE_SUBGRAPH]: insertFailureMessage('subgraph'),
  [ISSUE_CODE.INSERT_FAILURE_CONTAINER]: insertFailureMessage('container'),
  [ISSUE_CODE.INSERT_FAILURE_SPF_MODULE]: insertFailureMessage('module'),
  [ISSUE_CODE.INSERT_FAILURE_SUBSYSTEM]: insertFailureMessage('subsystem'),
  [ISSUE_CODE.INSERT_FAILURE_DRIVER_MODULE]:
    insertFailureMessage('driver module'),
  [ISSUE_CODE.INSERT_FAILURE_DATA_LINK]: ({relatedEntities, params}) => {
    const source = insertFailureLinkEnd(
      relatedEntities.sourcePort,
      params.sourceInstanceId,
      params.sourcePortId,
    );
    const destination = insertFailureLinkEnd(
      relatedEntities.destinationPort,
      params.destinationInstanceId,
      params.destinationPortId,
    );
    return `Data link from ${source} to ${destination} ${insertFailureTail(params)}`;
  },
  [ISSUE_CODE.INSERT_FAILURE_CONTROL_LINK]: ({relatedEntities, params}) => {
    const peer1 = insertFailureLinkEnd(
      relatedEntities.peer1Port,
      params.peer1InstanceId,
      params.peer1PortId,
    );
    const peer2 = insertFailureLinkEnd(
      relatedEntities.peer2Port,
      params.peer2InstanceId,
      params.peer2PortId,
    );
    return `Control link between ${peer1} and ${peer2} ${insertFailureTail(params)}`;
  },
  [ISSUE_CODE.INSERT_FAILURE_USE_CASE]: insertFailureMessage('use case'),
};

/** Description templates of the fix options. */
export const FIX_OPTION_TEMPLATES: FixOptionTemplates = {
  [ISSUE_CODE.ROUTING_MANUAL_UC_BROKEN_DEPS]: {
    DELETE_STALE_EDIT: () => 'Remove the stale manual use case edit.',
  },
  [ISSUE_CODE.COMMIT_MANUAL_UC_BROKEN_DEPS]: {
    DELETE_STALE_EDIT: () => 'Remove the stale manual use case edit.',
  },
  [ISSUE_CODE.ROUTING_SAME_GKV_CHOICE_REQUIRED]: {
    SELECT_CANDIDATE: ({relatedEntities: {usecase}, params}) =>
      usecase
        ? `Replace ${name(usecase)} with candidate ${params.candidateNumber}.`
        : `Select candidate ${params.candidateNumber}.`,
    KEEP_EXISTING: ({relatedEntities: {usecase}}) => `Keep ${name(usecase)}.`,
    MERGE_ALL: ({relatedEntities: {usecase}}) =>
      usecase
        ? `Update ${name(usecase)} by merging all candidates.`
        : 'Create one use case by merging all candidates.',
  },
  [ISSUE_CODE.MODULE_ZERO_CKV_MIX]: {
    REMOVE_ZERO_CKV: ({relatedEntities: {module}}) =>
      `Remove the zero-key CKV entry from ${name(module)}.`,
  },
  [ISSUE_CODE.MOD_DEFINITION_NOT_FOUND]: {
    RESOLVE: () =>
      'Accept that this module is not loaded and remove the issue.',
  },
  [ISSUE_CODE.LINK_DATA_ENDPOINT_NOT_FOUND]: {
    RESOLVE: () =>
      'Accept that this data link is not loaded and remove the issue.',
  },
  [ISSUE_CODE.LINK_CONTROL_ENDPOINT_NOT_FOUND]: {
    RESOLVE: () =>
      'Accept that this control link is not loaded and remove the issue.',
  },
  [ISSUE_CODE.LINK_DANGLING_AND_SG_PAIR]: {
    KEEP_AS_DANGLING: () => 'Keep it as a dangling link (subgraph level).',
    KEEP_AS_SG_PAIR: () => 'Keep it as an SG-pair link (use-case level).',
  },
  [ISSUE_CODE.LINK_DATA_DUPLICATE]: {
    INSERT_ONCE: () => 'Load this data link once.',
  },
  [ISSUE_CODE.LINK_CONTROL_DUPLICATE]: {
    INSERT_ONCE: () => 'Load this control link once.',
  },
  [ISSUE_CODE.LINK_DANGLING_MISSING_COPY]: {
    INSERT_LINK: () => 'Load the link.',
    DONT_LOAD: () => "Don't load the link.",
  },
  [ISSUE_CODE.INSERT_FAILURE_KEY_DEFINITION]: resolveInsertFailure('key'),
  [ISSUE_CODE.INSERT_FAILURE_TAG_DEFINITION]: resolveInsertFailure('tag'),
  [ISSUE_CODE.INSERT_FAILURE_PROCESSOR_DEFINITION]:
    resolveInsertFailure('processor'),
  [ISSUE_CODE.INSERT_FAILURE_CONTAINER_TYPE]:
    resolveInsertFailure('container type'),
  [ISSUE_CODE.INSERT_FAILURE_SPF_MODULE_DEFINITION]:
    resolveInsertFailure('module definition'),
  [ISSUE_CODE.INSERT_FAILURE_DRIVER_MODULE_DEFINITION]: resolveInsertFailure(
    'driver module definition',
  ),
  [ISSUE_CODE.INSERT_FAILURE_VCPM_MODULE_DEFINITION]: resolveInsertFailure(
    'VCPM module definition',
  ),
  [ISSUE_CODE.INSERT_FAILURE_SUBGRAPH_PROPERTY_DEFINITION]:
    resolveInsertFailure('subgraph property'),
  [ISSUE_CODE.INSERT_FAILURE_CONTAINER_PROPERTY_DEFINITION]:
    resolveInsertFailure('container property'),
  [ISSUE_CODE.INSERT_FAILURE_DRIVER_PROPERTY_DEFINITION]:
    resolveInsertFailure('driver property'),
  [ISSUE_CODE.INSERT_FAILURE_MODULE_MANAGER_DATA]: resolveInsertFailure(
    'module manager file',
  ),
  [ISSUE_CODE.INSERT_FAILURE_SUBGRAPH]: resolveInsertFailure('subgraph'),
  [ISSUE_CODE.INSERT_FAILURE_CONTAINER]: resolveInsertFailure('container'),
  [ISSUE_CODE.INSERT_FAILURE_SPF_MODULE]: resolveInsertFailure('module'),
  [ISSUE_CODE.INSERT_FAILURE_SUBSYSTEM]: resolveInsertFailure('subsystem'),
  [ISSUE_CODE.INSERT_FAILURE_DRIVER_MODULE]:
    resolveInsertFailure('driver module'),
  [ISSUE_CODE.INSERT_FAILURE_DATA_LINK]: resolveInsertFailure('data link'),
  [ISSUE_CODE.INSERT_FAILURE_CONTROL_LINK]:
    resolveInsertFailure('control link'),
  [ISSUE_CODE.INSERT_FAILURE_USE_CASE]: resolveInsertFailure('use case'),
};

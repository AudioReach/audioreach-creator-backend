/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {ENTITY_TYPE} from '../../../../shared/entity-type.js';
import type {ControlLink} from '../../../entities/usecase-data/links/control-link.js';
import type {ControlLinkType} from '../../../entities/usecase-data/links/control-link-type.js';
import type {DataLink} from '../../../entities/usecase-data/links/data-link.js';
import type {DataLinkType} from '../../../entities/usecase-data/links/data-link-type.js';
import type {
  EntityRef,
  IdentityFor,
} from '../../../identity/entity-identity.js';
import {placeOf} from '../../upload/link-copy-classifier.js';
import {
  LINK_RECORD_ORIGIN,
  type LinkRecordCopy,
  type LinkRecordOrigin,
} from '../../upload/upload-link-candidate.js';

/**
 * Code shared by the upload link rules (design §9.2, §9.5, §9.6, §9.8):
 * the payloads of the create fixes, the place where a link is repeated, and
 * subgraph references named from the upload.
 */

/**
 * Payload of a `CreateDataLinkCommand` fix (§9, "Link fix commands"). Every
 * value is a string. It has no `uploadIssueKey`: `POST /upload-issues/fix`
 * gets the key in its request and removes the issue itself (§5.9.3).
 * A `type`, not an `interface`, so it fits `commandPayload`'s
 * `Readonly<Record<string, unknown>>`.
 */
export type CreateDataLinkFixPayload = {
  /** The `linkType` the link is created with: `NORMAL`, `EC` or `INTER_USECASE`. */
  readonly linkType: DataLinkType;
  /** systemId of the source module. */
  readonly sourceModuleSystemId: string;
  /** systemId of the source port. */
  readonly sourcePortSystemId: string;
  /** systemId of the destination module. */
  readonly destinationModuleSystemId: string;
  /** systemId of the destination port. */
  readonly destinationPortSystemId: string;
};

/**
 * Payload of a `CreateControlLinkCommand` fix (§9, "Link fix commands").
 * Every value is a string, `heapId` too. It has no `uploadIssueKey`, for the
 * same reason as `CreateDataLinkFixPayload`.
 */
export type CreateControlLinkFixPayload = {
  /** The `linkType` the link is created with: `NORMAL` or `INTER_USECASE`. */
  readonly linkType: ControlLinkType;
  /** systemId of the link's peer node A. */
  readonly peerNodeASystemId: string;
  /** systemId of peer node A's control port. */
  readonly nodeAPortSystemId: string;
  /** systemId of the link's peer node B. */
  readonly peerNodeBSystemId: string;
  /** systemId of peer node B's control port. */
  readonly nodeBPortSystemId: string;
  /** The link's heap ID. */
  readonly heapId: string;
};

/** The create payload for a held-back data link, with the given link type. */
export function createDataLinkFixPayload(
  linkType: DataLinkType,
  link: DataLink,
): CreateDataLinkFixPayload {
  return {
    linkType,
    sourceModuleSystemId: String(link.sourceNodeSystemId),
    sourcePortSystemId: String(link.sourcePortSystemId),
    destinationModuleSystemId: String(link.destinationNodeSystemId),
    destinationPortSystemId: String(link.destinationPortSystemId),
  };
}

/** The create payload for a held-back control link, with the given link type. */
export function createControlLinkFixPayload(
  linkType: ControlLinkType,
  link: ControlLink,
): CreateControlLinkFixPayload {
  return {
    linkType,
    peerNodeASystemId: String(link.peerNodeASystemId),
    nodeAPortSystemId: String(link.nodeAPortSystemId),
    peerNodeBSystemId: String(link.peerNodeBSystemId),
    nodeBPortSystemId: String(link.nodeBPortSystemId),
    heapId: String(link.heapId),
  };
}

/** A place in the file that holds more than one copy of a link (§9.5). */
export interface RepeatedPlace {
  /** `SUBGRAPH` for a subgraph's link property, `SUBGRAPH_PAIR` for one SG-pair. */
  readonly placeKind: LinkRecordOrigin;
  /** SUBGRAPH: the one subgraph; SUBGRAPH_PAIR: the pair's source then destination subgraph. */
  readonly subgraphSystemIds: readonly number[];
  /** How many copies the place holds (at least 2). */
  readonly copyCount: number;
}

/**
 * The first place that holds more than one copy, by the file order of the
 * place's first copy; `undefined` when every copy is in a different place.
 * Places are compared with the classifier's `placeOf()`.
 */
export function findRepeatedPlace(
  copies: ReadonlyArray<LinkRecordCopy>,
): RepeatedPlace | undefined {
  const byPlace = new Map<string, {first: LinkRecordCopy; count: number}>();
  for (const copy of copies) {
    const key = placeOf(copy);
    const entry = byPlace.get(key);
    if (entry) {
      entry.count += 1;
    } else {
      byPlace.set(key, {first: copy, count: 1});
    }
  }
  // A Map keeps insertion order, which is the file order of each place's first copy.
  for (const {first, count} of byPlace.values()) {
    if (count < 2) continue;
    return {
      placeKind: first.origin,
      subgraphSystemIds: placeSubgraphIds(first),
      copyCount: count,
    };
  }
  return undefined;
}

/** A reference to a subgraph, with its identity from the upload when there is one (§5.8). */
export function subgraphRef(
  systemId: number,
  identities: ReadonlyMap<number, IdentityFor<'Subgraph'>>,
): EntityRef<'Subgraph'> {
  const identity = identities.get(systemId);
  return identity
    ? {entityType: ENTITY_TYPE.Subgraph, systemId, identity}
    : {entityType: ENTITY_TYPE.Subgraph, systemId};
}

/** The subgraphs of a copy's place: one for SUBGRAPH, source then destination for SUBGRAPH_PAIR. */
function placeSubgraphIds(copy: LinkRecordCopy): number[] {
  const ids =
    copy.origin === LINK_RECORD_ORIGIN.Subgraph
      ? [copy.subgraphSystemId]
      : [copy.pairSourceSubgraphSystemId, copy.pairDestSubgraphSystemId];
  return ids.filter((id): id is number => id !== undefined);
}

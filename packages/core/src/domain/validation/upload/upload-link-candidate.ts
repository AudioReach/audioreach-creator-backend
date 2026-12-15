/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {ControlLink} from '../../entities/usecase-data/links/control-link.js';
import type {DataLink} from '../../entities/usecase-data/links/data-link.js';
import type {
  ControlPortRef,
  DataPortRef,
} from '../../identity/entity-identity.js';
import type {ControlLinkFileIds, DataLinkFileIds} from './upload-issue-key.js';

/**
 * Link candidates: what the link builders hand to the upload link rules
 * (design §9, "Link candidates and the link rule step"). The builders keep
 * every copy of a link record and where in the file it came from, because
 * the rules need facts that exist only in the file.
 */

/** Where in the file a copy of a link record was stored. */
export const LINK_RECORD_ORIGIN = {
  /** In a subgraph's link property. */
  Subgraph: 'SUBGRAPH',
  /** In the SG-pair data of a use case. */
  SubgraphPair: 'SUBGRAPH_PAIR',
} as const;

/** One `LINK_RECORD_ORIGIN` value. */
export type LinkRecordOrigin =
  (typeof LINK_RECORD_ORIGIN)[keyof typeof LINK_RECORD_ORIGIN];

/** One copy of a link record as it appears in the uploaded file. */
export interface LinkRecordCopy {
  /** Where in the file this copy was stored. */
  origin: LinkRecordOrigin;
  /** For SUBGRAPH: systemId of the subgraph whose link property held this copy. Undefined for SUBGRAPH_PAIR. */
  subgraphSystemId?: number;
  /** For SUBGRAPH_PAIR: systemId of the pair's source subgraph. Undefined for SUBGRAPH. */
  pairSourceSubgraphSystemId?: number;
  /** For SUBGRAPH_PAIR: systemId of the pair's destination subgraph. Undefined for SUBGRAPH. */
  pairDestSubgraphSystemId?: number;
  /** True for a dangling copy: stored in a subgraph property with one endpoint outside that subgraph. Always false for SUBGRAPH_PAIR. */
  isInterGraph: boolean;
}

/** A data link built from the file, with every copy of it the file contains. */
export interface UploadDataLinkCandidate {
  /** The built link. Inserted unless an upload rule flags it. */
  link: DataLink;
  /** Every copy of this link in the file, in file order. Never empty. */
  copies: ReadonlyArray<LinkRecordCopy>;
  /** The link's source port, with its identity (module and port). Names the link in issues. */
  sourcePort: DataPortRef;
  /** The link's destination port, with its identity (module and port). Names the link in issues. */
  destinationPort: DataPortRef;
  /** The file's own IDs for the link. Used in `uploadIssueKey`. */
  fileIds: DataLinkFileIds;
}

/** A control link built from the file, with every copy of it the file contains. */
export interface UploadControlLinkCandidate {
  /** The built link. Inserted unless an upload rule flags it. */
  link: ControlLink;
  /** Every copy of this link in the file, in file order. Never empty. */
  copies: ReadonlyArray<LinkRecordCopy>;
  /** Peer 1's control port, with its identity (module and port). Names the link in issues. */
  peer1Port: ControlPortRef;
  /** Peer 2's control port, with its identity (module and port). Names the link in issues. */
  peer2Port: ControlPortRef;
  /** The file's own IDs for the link. Used in `uploadIssueKey`. */
  fileIds: ControlLinkFileIds;
}

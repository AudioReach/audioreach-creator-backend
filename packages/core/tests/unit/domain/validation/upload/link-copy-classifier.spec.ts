/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {describe, expect, it} from '@jest/globals';
import {ControlLink} from '../../../../../src/domain/entities/usecase-data/links/control-link.js';
import {CONTROL_LINK_TYPE} from '../../../../../src/domain/entities/usecase-data/links/control-link-type.js';
import {DataLink} from '../../../../../src/domain/entities/usecase-data/links/data-link.js';
import {DATA_LINK_TYPE} from '../../../../../src/domain/entities/usecase-data/links/data-link-type.js';
import type {
  ControlPortRef,
  DataPortRef,
  SpfModuleRef,
} from '../../../../../src/domain/identity/entity-identity.js';
import {
  classifyLinkCopies,
  LINK_COPY_CLASSIFICATION,
} from '../../../../../src/domain/validation/upload/link-copy-classifier.js';
import {
  LINK_RECORD_ORIGIN,
  type LinkRecordCopy,
  type UploadControlLinkCandidate,
  type UploadDataLinkCandidate,
} from '../../../../../src/domain/validation/upload/upload-link-candidate.js';

// Source module in SG_A, destination module in SG_B (design §9, "How the
// type 2 rules share one decision").
const SG_A = 10;
const SG_B = 20;

// Port references of the candidates. The classifier does not read them; the
// candidate type requires them.
const SOURCE_MODULE: SpfModuleRef = {
  entityType: 'SpfModule',
  systemId: 1,
  identity: {definitionName: 'MFC', naturalId: 0x1001},
};
const DESTINATION_MODULE: SpfModuleRef = {
  entityType: 'SpfModule',
  systemId: 2,
  identity: {definitionName: 'Gain', naturalId: 0x1002},
};
const SOURCE_PORT: DataPortRef = {
  entityType: 'DataPort',
  systemId: 3,
  identity: {node: SOURCE_MODULE, port: {name: null, naturalId: 0x2}},
};
const DESTINATION_PORT: DataPortRef = {
  entityType: 'DataPort',
  systemId: 4,
  identity: {node: DESTINATION_MODULE, port: {name: null, naturalId: 0x1}},
};
const PEER1_PORT: ControlPortRef = {
  entityType: 'ControlPort',
  systemId: 3,
  identity: {node: SOURCE_MODULE, port: {name: null, naturalId: 0x3}},
};
const PEER2_PORT: ControlPortRef = {
  entityType: 'ControlPort',
  systemId: 4,
  identity: {node: DESTINATION_MODULE, port: {name: null, naturalId: 0x4}},
};

function dataCandidate(
  sourceSubgraph: number,
  destSubgraph: number,
  copies: LinkRecordCopy[],
): UploadDataLinkCandidate {
  return {
    link: new DataLink({
      systemId: 0x100,
      sourceNodeSystemId: 1,
      destinationNodeSystemId: 2,
      sourcePortSystemId: 3,
      destinationPortSystemId: 4,
      linkType: DATA_LINK_TYPE.Normal,
      sourceSubgraphSystemId: sourceSubgraph,
      destSubgraphSystemId: destSubgraph,
      fileSystemId: 1,
    }),
    copies,
    sourcePort: SOURCE_PORT,
    destinationPort: DESTINATION_PORT,
    fileIds: {
      sourceInstanceId: 0x1001,
      sourcePortId: 0x2,
      destinationInstanceId: 0x1002,
      destinationPortId: 0x1,
    },
  };
}

function controlCandidate(
  copies: LinkRecordCopy[],
): UploadControlLinkCandidate {
  return {
    link: new ControlLink(
      0x200,
      1,
      1,
      2,
      3,
      4,
      0,
      CONTROL_LINK_TYPE.Normal,
      SG_A,
      SG_B,
    ),
    copies,
    peer1Port: PEER1_PORT,
    peer2Port: PEER2_PORT,
    fileIds: {
      peer1InstanceId: 0x2001,
      peer1PortId: 0x3,
      peer2InstanceId: 0x2002,
      peer2PortId: 0x4,
    },
  };
}

/** A copy from a subgraph's link property. */
function inSubgraph(
  subgraphSystemId: number,
  isInterGraph: boolean,
): LinkRecordCopy {
  return {origin: LINK_RECORD_ORIGIN.Subgraph, subgraphSystemId, isInterGraph};
}

/** A copy from the SG-pair data. */
function inPair(source: number, dest: number): LinkRecordCopy {
  return {
    origin: LINK_RECORD_ORIGIN.SubgraphPair,
    pairSourceSubgraphSystemId: source,
    pairDestSubgraphSystemId: dest,
    isInterGraph: false,
  };
}

describe('classifyLinkCopies', () => {
  describe('OK', () => {
    it('accepts a subgraph-internal link stored once', () => {
      expect(
        classifyLinkCopies(
          dataCandidate(SG_A, SG_A, [inSubgraph(SG_A, false)]),
        ),
      ).toBe(LINK_COPY_CLASSIFICATION.Ok);
    });

    it('accepts an SG-pair link stored once', () => {
      expect(
        classifyLinkCopies(dataCandidate(SG_A, SG_B, [inPair(SG_A, SG_B)])),
      ).toBe(LINK_COPY_CLASSIFICATION.Ok);
    });

    it('accepts a dangling link with one copy in each of its two subgraphs', () => {
      expect(
        classifyLinkCopies(
          dataCandidate(SG_A, SG_B, [
            inSubgraph(SG_A, true),
            inSubgraph(SG_B, true),
          ]),
        ),
      ).toBe(LINK_COPY_CLASSIFICATION.Ok);
    });

    it('accepts SG-pair copies in two different pairs', () => {
      expect(
        classifyLinkCopies(
          dataCandidate(SG_A, SG_B, [inPair(SG_A, SG_B), inPair(SG_B, SG_A)]),
        ),
      ).toBe(LINK_COPY_CLASSIFICATION.Ok);
    });
  });

  describe('DANGLING_AND_SG_PAIR', () => {
    it('flags a data link stored as dangling copies and as an SG-pair copy', () => {
      expect(
        classifyLinkCopies(
          dataCandidate(SG_A, SG_B, [
            inSubgraph(SG_A, true),
            inSubgraph(SG_B, true),
            inPair(SG_A, SG_B),
          ]),
        ),
      ).toBe(LINK_COPY_CLASSIFICATION.DanglingAndSgPair);
    });

    it('flags a control link stored as dangling copies and as an SG-pair copy', () => {
      expect(
        classifyLinkCopies(
          controlCandidate([
            inSubgraph(SG_A, true),
            inSubgraph(SG_B, true),
            inPair(SG_A, SG_B),
          ]),
        ),
      ).toBe(LINK_COPY_CLASSIFICATION.DanglingAndSgPair);
    });
  });

  describe('REPEATED_IN_SAME_PLACE', () => {
    it('flags a subgraph-internal link stored twice in the same subgraph', () => {
      expect(
        classifyLinkCopies(
          dataCandidate(SG_A, SG_A, [
            inSubgraph(SG_A, false),
            inSubgraph(SG_A, false),
          ]),
        ),
      ).toBe(LINK_COPY_CLASSIFICATION.RepeatedInSamePlace);
    });

    it('flags an SG-pair link stored twice in the same SG-pair', () => {
      expect(
        classifyLinkCopies(
          dataCandidate(SG_A, SG_B, [inPair(SG_A, SG_B), inPair(SG_A, SG_B)]),
        ),
      ).toBe(LINK_COPY_CLASSIFICATION.RepeatedInSamePlace);
    });

    it('flags a control link stored twice in the same subgraph', () => {
      expect(
        classifyLinkCopies(
          controlCandidate([
            inSubgraph(SG_A, true),
            inSubgraph(SG_A, true),
            inSubgraph(SG_B, true),
          ]),
        ),
      ).toBe(LINK_COPY_CLASSIFICATION.RepeatedInSamePlace);
    });
  });

  describe('DANGLING_MISSING_COPY', () => {
    it('flags a dangling link stored only in the source subgraph', () => {
      expect(
        classifyLinkCopies(dataCandidate(SG_A, SG_B, [inSubgraph(SG_A, true)])),
      ).toBe(LINK_COPY_CLASSIFICATION.DanglingMissingCopy);
    });

    it('flags a dangling link stored only in the destination subgraph', () => {
      expect(
        classifyLinkCopies(dataCandidate(SG_A, SG_B, [inSubgraph(SG_B, true)])),
      ).toBe(LINK_COPY_CLASSIFICATION.DanglingMissingCopy);
    });

    it('flags a dangling control link stored only in one subgraph', () => {
      expect(
        classifyLinkCopies(controlCandidate([inSubgraph(SG_B, true)])),
      ).toBe(LINK_COPY_CLASSIFICATION.DanglingMissingCopy);
    });
  });

  describe('order of the results', () => {
    it('reports DANGLING_AND_SG_PAIR before REPEATED_IN_SAME_PLACE', () => {
      expect(
        classifyLinkCopies(
          dataCandidate(SG_A, SG_B, [
            inSubgraph(SG_A, true),
            inSubgraph(SG_A, true),
            inPair(SG_A, SG_B),
          ]),
        ),
      ).toBe(LINK_COPY_CLASSIFICATION.DanglingAndSgPair);
    });

    it('reports REPEATED_IN_SAME_PLACE before DANGLING_MISSING_COPY', () => {
      expect(
        classifyLinkCopies(
          dataCandidate(SG_A, SG_B, [
            inSubgraph(SG_A, true),
            inSubgraph(SG_A, true),
          ]),
        ),
      ).toBe(LINK_COPY_CLASSIFICATION.RepeatedInSamePlace);
    });
  });
});

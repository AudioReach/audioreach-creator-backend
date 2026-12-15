/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {describe, expect, it} from '@jest/globals';
import {CONTROL_LINK_TYPE} from '../../../../../src/domain/entities/usecase-data/links/control-link-type.js';
import {DATA_LINK_TYPE} from '../../../../../src/domain/entities/usecase-data/links/data-link-type.js';
import {
  createControlLinkFixPayload,
  createDataLinkFixPayload,
  findRepeatedPlace,
  subgraphRef,
} from '../../../../../src/domain/validation/rules/link/upload-link-rule-helpers.js';
import {
  PLAYBACK,
  SG_A,
  SG_B,
  SUBGRAPH_IDENTITIES,
  controlCandidate,
  dataCandidate,
  inPair,
  inSubgraph,
} from './upload-link-candidate-fixtures.js';

describe('upload link rule helpers', () => {
  describe('createDataLinkFixPayload', () => {
    it("writes the link type and the link's modules and ports as strings, with no upload issue key", () => {
      const {link} = dataCandidate([]);
      expect(createDataLinkFixPayload(DATA_LINK_TYPE.Ec, link)).toEqual({
        linkType: 'EC',
        sourceModuleSystemId: '501',
        sourcePortSystemId: '601',
        destinationModuleSystemId: '502',
        destinationPortSystemId: '602',
      });
    });
  });

  describe('createControlLinkFixPayload', () => {
    it("writes the link type and the link's peers, ports and heap as strings, with no upload issue key", () => {
      const {link} = controlCandidate([]);
      expect(
        createControlLinkFixPayload(CONTROL_LINK_TYPE.InterUsecase, link),
      ).toEqual({
        linkType: 'INTER_USECASE',
        peerNodeASystemId: '701',
        nodeAPortSystemId: '801',
        peerNodeBSystemId: '702',
        nodeBPortSystemId: '802',
        heapId: '5',
      });
    });
  });

  describe('findRepeatedPlace', () => {
    it('finds nothing when every copy is in a different place', () => {
      expect(
        findRepeatedPlace([
          inSubgraph(SG_A, true),
          inSubgraph(SG_B, true),
          inPair(SG_A, SG_B),
          inPair(SG_B, SG_A),
        ]),
      ).toBeUndefined();
    });

    it('finds a subgraph that holds two copies', () => {
      expect(
        findRepeatedPlace([inSubgraph(SG_A, false), inSubgraph(SG_A, false)]),
      ).toEqual({
        placeKind: 'SUBGRAPH',
        subgraphSystemIds: [SG_A],
        copyCount: 2,
      });
    });

    it('finds an SG-pair that holds three copies, source subgraph first', () => {
      expect(
        findRepeatedPlace([
          inPair(SG_A, SG_B),
          inPair(SG_A, SG_B),
          inPair(SG_A, SG_B),
        ]),
      ).toEqual({
        placeKind: 'SUBGRAPH_PAIR',
        subgraphSystemIds: [SG_A, SG_B],
        copyCount: 3,
      });
    });

    it('names the repeated place whose first copy comes first in the file', () => {
      expect(
        findRepeatedPlace([
          inSubgraph(SG_B, true),
          inSubgraph(SG_A, true),
          inSubgraph(SG_A, true),
          inSubgraph(SG_B, true),
        ]),
      ).toEqual({
        placeKind: 'SUBGRAPH',
        subgraphSystemIds: [SG_B],
        copyCount: 2,
      });
    });
  });

  describe('subgraphRef', () => {
    it('fills the identity from the upload', () => {
      expect(subgraphRef(SG_A, SUBGRAPH_IDENTITIES)).toEqual(PLAYBACK);
    });

    it('leaves the identity out when the upload has none', () => {
      const ref = subgraphRef(99, SUBGRAPH_IDENTITIES);
      expect(ref).toEqual({entityType: 'Subgraph', systemId: 99});
      expect(ref).not.toHaveProperty('identity');
    });
  });
});

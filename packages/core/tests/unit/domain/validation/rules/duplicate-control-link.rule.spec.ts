/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {describe, expect, it} from '@jest/globals';
import {CONTROL_LINK_TYPE} from '../../../../../src/domain/entities/usecase-data/links/control-link-type.js';
import {FIX_COMMAND_TYPE} from '../../../../../src/domain/validation/fix-command-types.js';
import {DuplicateControlLinkRule} from '../../../../../src/domain/validation/rules/link/duplicate-control-link.rule.js';
import {ISSUE_CODE} from '../../../../../src/shared/issues/operational-codes.js';
import {
  IssueCategory,
  IssueSeverity,
} from '../../../../../src/shared/issues/severity.js';
import {
  CONTROL_LINK_ENDPOINTS,
  CONTROL_RECORD_KEY,
  PEER1_PORT,
  PEER2_PORT,
  PLAYBACK,
  SG_A,
  SG_B,
  SPEAKER,
  controlCandidate,
  inPair,
  inSubgraph,
  uploadContext,
} from './upload-link-candidate-fixtures.js';

describe('DuplicateControlLinkRule', () => {
  const rule = new DuplicateControlLinkRule();
  const key = `${ISSUE_CODE.LINK_CONTROL_DUPLICATE}:${CONTROL_RECORD_KEY}`;

  it('returns no fact for a link stored once', () => {
    const context = uploadContext({
      controlLinkCandidates: [controlCandidate([inSubgraph(SG_A, false)])],
    });
    expect(rule.validate(context)).toEqual([]);
  });

  it('returns no fact for a normal dangling link (one copy in each of its two subgraphs)', () => {
    const context = uploadContext({
      controlLinkCandidates: [
        controlCandidate([inSubgraph(SG_A, true), inSubgraph(SG_B, true)], {
          linkType: CONTROL_LINK_TYPE.InterUsecase,
        }),
      ],
    });
    expect(rule.validate(context)).toEqual([]);
  });

  it('returns one fact naming the peer ports and the subgraph, with the insert-once fix, for two copies in the same subgraph', () => {
    const context = uploadContext({
      controlLinkCandidates: [
        controlCandidate([inSubgraph(SG_A, false), inSubgraph(SG_A, false)]),
      ],
    });

    expect(rule.validate(context)).toEqual([
      {
        code: ISSUE_CODE.LINK_CONTROL_DUPLICATE,
        severity: IssueSeverity.Error,
        category: IssueCategory.Blocking,
        relatedEntities: {
          peer1Port: PEER1_PORT,
          peer2Port: PEER2_PORT,
          placeSubgraphs: [PLAYBACK],
        },
        params: {copyCount: 2, placeKind: 'SUBGRAPH', uploadIssueKey: key},
        fixOptions: [
          {
            id: 'insert-link-once',
            kind: 'INSERT_ONCE',
            commandType: FIX_COMMAND_TYPE.CreateControlLink,
            commandPayload: {linkType: 'NORMAL', ...CONTROL_LINK_ENDPOINTS},
            requiredClientInputs: [],
          },
        ],
      },
    ]);
  });

  it('names both subgraphs of the SG-pair for two copies in the same SG-pair', () => {
    const context = uploadContext({
      controlLinkCandidates: [
        controlCandidate([inPair(SG_A, SG_B), inPair(SG_A, SG_B)]),
      ],
    });

    const facts = rule.validate(context);

    expect(facts).toHaveLength(1);
    expect(facts[0].relatedEntities.placeSubgraphs).toEqual([
      PLAYBACK,
      SPEAKER,
    ]);
    expect(facts[0].params).toMatchObject({
      copyCount: 2,
      placeKind: 'SUBGRAPH_PAIR',
    });
  });

  it("creates the link with the candidate's link type", () => {
    const context = uploadContext({
      controlLinkCandidates: [
        controlCandidate([inPair(SG_A, SG_B), inPair(SG_A, SG_B)], {
          linkType: CONTROL_LINK_TYPE.InterUsecase,
        }),
      ],
    });

    const [fact] = rule.validate(context);

    expect(fact.fixOptions?.[0].commandPayload.linkType).toBe('INTER_USECASE');
  });

  it(`returns no fact for two copies in the same subgraph plus an SG-pair copy (${ISSUE_CODE.LINK_DANGLING_AND_SG_PAIR} reports it)`, () => {
    const context = uploadContext({
      controlLinkCandidates: [
        controlCandidate([
          inSubgraph(SG_A, true),
          inSubgraph(SG_A, true),
          inPair(SG_A, SG_B),
        ]),
      ],
    });
    expect(rule.validate(context)).toEqual([]);
  });
});

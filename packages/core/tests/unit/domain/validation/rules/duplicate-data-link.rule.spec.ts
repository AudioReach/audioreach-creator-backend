/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {describe, expect, it} from '@jest/globals';
import {DATA_LINK_TYPE} from '../../../../../src/domain/entities/usecase-data/links/data-link-type.js';
import {FIX_COMMAND_TYPE} from '../../../../../src/domain/validation/fix-command-types.js';
import {DuplicateDataLinkRule} from '../../../../../src/domain/validation/rules/link/duplicate-data-link.rule.js';
import {ISSUE_CODE} from '../../../../../src/shared/issues/operational-codes.js';
import {
  IssueCategory,
  IssueSeverity,
} from '../../../../../src/shared/issues/severity.js';
import {
  DATA_LINK_ENDPOINTS,
  DATA_RECORD_KEY,
  DESTINATION_PORT,
  PLAYBACK,
  SG_A,
  SG_B,
  SOURCE_PORT,
  SPEAKER,
  dataCandidate,
  inPair,
  inSubgraph,
  uploadContext,
} from './upload-link-candidate-fixtures.js';

describe('DuplicateDataLinkRule', () => {
  const rule = new DuplicateDataLinkRule();
  const key = `${ISSUE_CODE.LINK_DATA_DUPLICATE}:${DATA_RECORD_KEY}`;

  it('returns no fact for a link stored once', () => {
    const context = uploadContext({
      dataLinkCandidates: [
        dataCandidate([inSubgraph(SG_A, false)], {destSubgraph: SG_A}),
      ],
    });
    expect(rule.validate(context)).toEqual([]);
  });

  it('returns no fact for a normal dangling link (one copy in each of its two subgraphs)', () => {
    const context = uploadContext({
      dataLinkCandidates: [
        dataCandidate([inSubgraph(SG_A, true), inSubgraph(SG_B, true)], {
          linkType: DATA_LINK_TYPE.InterUsecase,
        }),
      ],
    });
    expect(rule.validate(context)).toEqual([]);
  });

  it('returns one fact naming the ports and the subgraph, with the insert-once fix, for two copies in the same subgraph', () => {
    const context = uploadContext({
      dataLinkCandidates: [
        dataCandidate([inSubgraph(SG_A, false), inSubgraph(SG_A, false)], {
          destSubgraph: SG_A,
        }),
      ],
    });

    expect(rule.validate(context)).toEqual([
      {
        code: ISSUE_CODE.LINK_DATA_DUPLICATE,
        severity: IssueSeverity.Error,
        category: IssueCategory.Blocking,
        relatedEntities: {
          sourcePort: SOURCE_PORT,
          destinationPort: DESTINATION_PORT,
          placeSubgraphs: [PLAYBACK],
        },
        params: {copyCount: 2, placeKind: 'SUBGRAPH', uploadIssueKey: key},
        fixOptions: [
          {
            id: 'insert-link-once',
            kind: 'INSERT_ONCE',
            commandType: FIX_COMMAND_TYPE.CreateDataLink,
            commandPayload: {linkType: 'NORMAL', ...DATA_LINK_ENDPOINTS},
            requiredClientInputs: [],
          },
        ],
      },
    ]);
  });

  it('names both subgraphs of the SG-pair for two copies in the same SG-pair', () => {
    const context = uploadContext({
      dataLinkCandidates: [
        dataCandidate([inPair(SG_A, SG_B), inPair(SG_A, SG_B)]),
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
      dataLinkCandidates: [
        dataCandidate([inPair(SG_A, SG_B), inPair(SG_A, SG_B)], {
          linkType: DATA_LINK_TYPE.Ec,
        }),
      ],
    });

    const [fact] = rule.validate(context);

    expect(fact.fixOptions?.[0].commandPayload.linkType).toBe('EC');
  });

  it(`returns no fact for two copies in the same subgraph plus an SG-pair copy (${ISSUE_CODE.LINK_DANGLING_AND_SG_PAIR} reports it)`, () => {
    const context = uploadContext({
      dataLinkCandidates: [
        dataCandidate([
          inSubgraph(SG_A, true),
          inSubgraph(SG_A, true),
          inPair(SG_A, SG_B),
        ]),
      ],
    });
    expect(rule.validate(context)).toEqual([]);
  });
});

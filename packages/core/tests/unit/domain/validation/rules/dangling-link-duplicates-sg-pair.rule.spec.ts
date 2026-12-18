/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {describe, expect, it} from '@jest/globals';
import {CONTROL_LINK_TYPE} from '../../../../../src/domain/entities/usecase-data/links/control-link-type.js';
import {DATA_LINK_TYPE} from '../../../../../src/domain/entities/usecase-data/links/data-link-type.js';
import {FIX_COMMAND_TYPE} from '../../../../../src/domain/validation/fix-command-types.js';
import {DanglingLinkDuplicatesSgPairRule} from '../../../../../src/domain/validation/rules/link/dangling-link-duplicates-sg-pair.rule.js';
import {ISSUE_CODE} from '../../../../../src/shared/issues/operational-codes.js';
import {
  IssueCategory,
  IssueSeverity,
} from '../../../../../src/shared/issues/severity.js';
import {
  CONTROL_LINK_ENDPOINTS,
  CONTROL_RECORD_KEY,
  DATA_LINK_ENDPOINTS,
  DATA_RECORD_KEY,
  DESTINATION_PORT,
  PEER1_PORT,
  PEER2_PORT,
  SG_A,
  SG_B,
  SOURCE_PORT,
  controlCandidate,
  dataCandidate,
  inPair,
  inSubgraph,
  uploadContext,
} from './upload-link-candidate-fixtures.js';

describe('DanglingLinkDuplicatesSgPairRule', () => {
  const rule = new DanglingLinkDuplicatesSgPairRule();
  const dataKey = `${ISSUE_CODE.LINK_DANGLING_AND_SG_PAIR}:${DATA_RECORD_KEY}`;
  const controlKey = `${ISSUE_CODE.LINK_DANGLING_AND_SG_PAIR}:${CONTROL_RECORD_KEY}`;

  it('returns no fact when there are no candidates', () => {
    expect(rule.validate(uploadContext())).toEqual([]);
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

  it('returns no fact for an SG-pair link only', () => {
    const context = uploadContext({
      dataLinkCandidates: [dataCandidate([inPair(SG_A, SG_B)])],
      controlLinkCandidates: [controlCandidate([inPair(SG_A, SG_B)])],
    });
    expect(rule.validate(context)).toEqual([]);
  });

  it('returns no fact for a link repeated in one subgraph with no SG-pair copy', () => {
    const context = uploadContext({
      dataLinkCandidates: [
        dataCandidate([inSubgraph(SG_A, false), inSubgraph(SG_A, false)], {
          destSubgraph: SG_A,
        }),
      ],
    });
    expect(rule.validate(context)).toEqual([]);
  });

  it('returns one fact naming the two ports, with both fixes, for dangling data link copies plus an SG-pair copy', () => {
    const context = uploadContext({
      dataLinkCandidates: [
        dataCandidate(
          [inSubgraph(SG_A, true), inSubgraph(SG_B, true), inPair(SG_A, SG_B)],
          {linkType: DATA_LINK_TYPE.InterUsecase},
        ),
      ],
    });

    expect(rule.validate(context)).toEqual([
      {
        code: ISSUE_CODE.LINK_DANGLING_AND_SG_PAIR,
        severity: IssueSeverity.Error,
        category: IssueCategory.Blocking,
        relatedEntities: {
          sourcePort: SOURCE_PORT,
          destinationPort: DESTINATION_PORT,
        },
        params: {linkKind: 'DATA', uploadIssueKey: dataKey},
        fixOptions: [
          {
            id: 'keep-as-dangling-link',
            kind: 'KEEP_AS_DANGLING',
            commandType: FIX_COMMAND_TYPE.CreateDataLink,
            commandPayload: {linkType: 'INTER_USECASE', ...DATA_LINK_ENDPOINTS},
            requiredClientInputs: [],
          },
          {
            id: 'keep-as-sg-pair-link',
            kind: 'KEEP_AS_SG_PAIR',
            commandType: FIX_COMMAND_TYPE.CreateDataLink,
            commandPayload: {linkType: 'NORMAL', ...DATA_LINK_ENDPOINTS},
            requiredClientInputs: [],
          },
        ],
      },
    ]);
  });

  it('uses EC for the SG-pair fix of an EC data link', () => {
    const context = uploadContext({
      dataLinkCandidates: [
        dataCandidate([inSubgraph(SG_A, true), inPair(SG_A, SG_B)], {
          linkType: DATA_LINK_TYPE.Ec,
        }),
      ],
    });

    const [fact] = rule.validate(context);

    expect(
      fact.fixOptions?.map(option => [
        option.kind,
        option.commandPayload.linkType,
      ]),
    ).toEqual([
      ['KEEP_AS_DANGLING', 'INTER_USECASE'],
      ['KEEP_AS_SG_PAIR', 'EC'],
    ]);
  });

  it('returns one fact naming the two peer ports, whose fixes create a control link, for dangling control link copies plus an SG-pair copy', () => {
    const context = uploadContext({
      controlLinkCandidates: [
        controlCandidate(
          [inSubgraph(SG_A, true), inSubgraph(SG_B, true), inPair(SG_A, SG_B)],
          {linkType: CONTROL_LINK_TYPE.InterUsecase},
        ),
      ],
    });

    expect(rule.validate(context)).toEqual([
      {
        code: ISSUE_CODE.LINK_DANGLING_AND_SG_PAIR,
        severity: IssueSeverity.Error,
        category: IssueCategory.Blocking,
        relatedEntities: {peer1Port: PEER1_PORT, peer2Port: PEER2_PORT},
        params: {linkKind: 'CONTROL', uploadIssueKey: controlKey},
        fixOptions: [
          {
            id: 'keep-as-dangling-link',
            kind: 'KEEP_AS_DANGLING',
            commandType: FIX_COMMAND_TYPE.CreateControlLink,
            commandPayload: {
              linkType: 'INTER_USECASE',
              ...CONTROL_LINK_ENDPOINTS,
            },
            requiredClientInputs: [],
          },
          {
            id: 'keep-as-sg-pair-link',
            kind: 'KEEP_AS_SG_PAIR',
            commandType: FIX_COMMAND_TYPE.CreateControlLink,
            commandPayload: {linkType: 'NORMAL', ...CONTROL_LINK_ENDPOINTS},
            requiredClientInputs: [],
          },
        ],
      },
    ]);
  });

  it('returns data link facts before control link facts', () => {
    const copies = [inSubgraph(SG_A, true), inPair(SG_A, SG_B)];
    const context = uploadContext({
      dataLinkCandidates: [dataCandidate(copies)],
      controlLinkCandidates: [controlCandidate(copies)],
    });

    expect(rule.validate(context).map(fact => fact.params.linkKind)).toEqual([
      'DATA',
      'CONTROL',
    ]);
  });
});

/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {describe, expect, it} from '@jest/globals';
import {CONTROL_LINK_TYPE} from '../../../../../src/domain/entities/usecase-data/links/control-link-type.js';
import {DATA_LINK_TYPE} from '../../../../../src/domain/entities/usecase-data/links/data-link-type.js';
import {FIX_COMMAND_TYPE} from '../../../../../src/domain/validation/fix-command-types.js';
import {DanglingLinkMissingCopyRule} from '../../../../../src/domain/validation/rules/link/dangling-link-missing-copy.rule.js';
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
  PLAYBACK,
  SG_A,
  SG_B,
  SOURCE_PORT,
  SPEAKER,
  controlCandidate,
  dataCandidate,
  inPair,
  inSubgraph,
  uploadContext,
} from './upload-link-candidate-fixtures.js';

const SG_OTHER = 30;

describe('DanglingLinkMissingCopyRule', () => {
  const rule = new DanglingLinkMissingCopyRule();
  const dataKey = `${ISSUE_CODE.LINK_DANGLING_MISSING_COPY}:${DATA_RECORD_KEY}`;
  const controlKey = `${ISSUE_CODE.LINK_DANGLING_MISSING_COPY}:${CONTROL_RECORD_KEY}`;

  it('returns no fact for a dangling link with a copy in each of its two subgraphs', () => {
    const context = uploadContext({
      dataLinkCandidates: [
        dataCandidate([inSubgraph(SG_A, true), inSubgraph(SG_B, true)], {
          linkType: DATA_LINK_TYPE.InterUsecase,
        }),
      ],
      controlLinkCandidates: [
        controlCandidate([inSubgraph(SG_B, true), inSubgraph(SG_A, true)], {
          linkType: CONTROL_LINK_TYPE.InterUsecase,
        }),
      ],
    });
    expect(rule.validate(context)).toEqual([]);
  });

  it('returns no fact for a subgraph-internal link stored once', () => {
    const context = uploadContext({
      dataLinkCandidates: [
        dataCandidate([inSubgraph(SG_A, false)], {destSubgraph: SG_A}),
      ],
    });
    expect(rule.validate(context)).toEqual([]);
  });

  it('returns no fact for an SG-pair link stored once', () => {
    const context = uploadContext({
      dataLinkCandidates: [dataCandidate([inPair(SG_A, SG_B)])],
    });
    expect(rule.validate(context)).toEqual([]);
  });

  it('returns one fact naming the destination subgraph for a dangling data link stored only in the source subgraph', () => {
    const context = uploadContext({
      dataLinkCandidates: [
        dataCandidate([inSubgraph(SG_A, true)], {
          linkType: DATA_LINK_TYPE.InterUsecase,
        }),
      ],
    });

    expect(rule.validate(context)).toEqual([
      {
        code: ISSUE_CODE.LINK_DANGLING_MISSING_COPY,
        severity: IssueSeverity.Error,
        category: IssueCategory.Blocking,
        relatedEntities: {
          sourcePort: SOURCE_PORT,
          destinationPort: DESTINATION_PORT,
          missingCopySubgraphs: [SPEAKER],
        },
        params: {linkKind: 'DATA', uploadIssueKey: dataKey},
        fixOptions: [
          {
            id: 'insert-dangling-link',
            kind: 'INSERT_LINK',
            commandType: FIX_COMMAND_TYPE.CreateDataLink,
            commandPayload: {linkType: 'INTER_USECASE', ...DATA_LINK_ENDPOINTS},
            requiredClientInputs: [],
          },
          {
            id: 'dont-load-dangling-link',
            kind: 'DONT_LOAD',
            commandType: FIX_COMMAND_TYPE.ResolveUploadIssue,
            commandPayload: {uploadIssueKey: dataKey},
            requiredClientInputs: [],
          },
        ],
      },
    ]);
  });

  it('returns one fact naming the source subgraph for a dangling control link stored only in its destination subgraph', () => {
    const context = uploadContext({
      controlLinkCandidates: [
        controlCandidate([inSubgraph(SG_B, true)], {
          linkType: CONTROL_LINK_TYPE.InterUsecase,
        }),
      ],
    });

    expect(rule.validate(context)).toEqual([
      {
        code: ISSUE_CODE.LINK_DANGLING_MISSING_COPY,
        severity: IssueSeverity.Error,
        category: IssueCategory.Blocking,
        relatedEntities: {
          peer1Port: PEER1_PORT,
          peer2Port: PEER2_PORT,
          missingCopySubgraphs: [PLAYBACK],
        },
        params: {linkKind: 'CONTROL', uploadIssueKey: controlKey},
        fixOptions: [
          {
            id: 'insert-dangling-link',
            kind: 'INSERT_LINK',
            commandType: FIX_COMMAND_TYPE.CreateControlLink,
            commandPayload: {
              linkType: 'INTER_USECASE',
              ...CONTROL_LINK_ENDPOINTS,
            },
            requiredClientInputs: [],
          },
          {
            id: 'dont-load-dangling-link',
            kind: 'DONT_LOAD',
            commandType: FIX_COMMAND_TYPE.ResolveUploadIssue,
            commandPayload: {uploadIssueKey: controlKey},
            requiredClientInputs: [],
          },
        ],
      },
    ]);
  });

  it('names the source and then the destination subgraph when no copy is in either', () => {
    const context = uploadContext({
      dataLinkCandidates: [
        dataCandidate([inSubgraph(SG_OTHER, true)], {
          linkType: DATA_LINK_TYPE.InterUsecase,
        }),
      ],
    });

    const [fact] = rule.validate(context);

    expect(fact.relatedEntities.missingCopySubgraphs).toEqual([
      PLAYBACK,
      SPEAKER,
    ]);
  });
});

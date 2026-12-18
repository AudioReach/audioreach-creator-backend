/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {describe, expect, it} from '@jest/globals';
import {ISSUE_CODE} from '../../../../../../src/shared/issues/operational-codes.js';
import {UPLOAD_RULES} from '../../../../../../src/application/file-operations/upload-file/services/upload-rules.js';
import {CONTROL_LINK_TYPE} from '../../../../../../src/domain/entities/usecase-data/links/control-link-type.js';
import {DATA_LINK_TYPE} from '../../../../../../src/domain/entities/usecase-data/links/data-link-type.js';
import {VALIDATION_RULE_GROUP} from '../../../../../../src/domain/validation/validation-rule.js';
import {
  SG_A,
  SG_B,
  controlCandidate,
  dataCandidate,
  inPair,
  inSubgraph,
  uploadContext,
} from '../../../../domain/validation/rules/upload-link-candidate-fixtures.js';

describe('UPLOAD_RULES', () => {
  it('are all upload rules', () => {
    expect(
      UPLOAD_RULES.every(rule =>
        rule.groups.includes(VALIDATION_RULE_GROUP.UploadFile),
      ),
    ).toBe(true);
  });

  it('give each flagged candidate exactly one fact, and none to a good candidate', () => {
    const context = uploadContext({
      dataLinkCandidates: [
        // ARC-LINK-003: dangling copies and an SG-pair copy
        dataCandidate([inSubgraph(SG_A, true), inPair(SG_A, SG_B)]),
        // ARC-LINK-006: repeated in one subgraph
        dataCandidate([inSubgraph(SG_A, false), inSubgraph(SG_A, false)], {
          destSubgraph: SG_A,
        }),
        // no issue: a normal dangling link
        dataCandidate([inSubgraph(SG_A, true), inSubgraph(SG_B, true)], {
          linkType: DATA_LINK_TYPE.InterUsecase,
        }),
      ],
      controlLinkCandidates: [
        // ARC-LINK-007: repeated in one SG-pair
        controlCandidate([inPair(SG_A, SG_B), inPair(SG_A, SG_B)]),
        // ARC-LINK-013: dangling, stored only in its source subgraph
        controlCandidate([inSubgraph(SG_A, true)], {
          linkType: CONTROL_LINK_TYPE.InterUsecase,
        }),
      ],
    });

    const codes = UPLOAD_RULES.flatMap(rule => rule.validate(context)).map(
      fact => fact.code,
    );

    expect(codes).toEqual([
      ISSUE_CODE.LINK_DANGLING_AND_SG_PAIR,
      ISSUE_CODE.LINK_DATA_DUPLICATE,
      ISSUE_CODE.LINK_CONTROL_DUPLICATE,
      ISSUE_CODE.LINK_DANGLING_MISSING_COPY,
    ]);
  });
});

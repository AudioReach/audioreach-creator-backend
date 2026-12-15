/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {describe, expect, it} from '@jest/globals';
import {ISSUE_CODE} from '../../../../../../src/shared/issues/operational-codes.js';
import {runUploadRuleStep} from '../../../../../../src/application/file-operations/upload-file/services/upload-rule-step.js';
import {CONTROL_LINK_TYPE} from '../../../../../../src/domain/entities/usecase-data/links/control-link-type.js';
import {DATA_LINK_TYPE} from '../../../../../../src/domain/entities/usecase-data/links/data-link-type.js';
import {Subgraph} from '../../../../../../src/domain/entities/usecase-data/subgraph/subgraph.js';
import {
  LINK_RECORD_ORIGIN,
  type UploadControlLinkCandidate,
  type UploadDataLinkCandidate,
} from '../../../../../../src/domain/validation/upload/upload-link-candidate.js';
import type {UploadValidationContext} from '../../../../../../src/domain/validation/validation-context.js';
import {EMPTY_PREFERENCES} from '../../../../../../src/domain/validation/validation-preferences.js';
import {
  VALIDATION_RULE_GROUP,
  type ValidationRule,
} from '../../../../../../src/domain/validation/validation-rule.js';
import {IssueSeverity} from '../../../../../../src/shared/issues/index.js';
import {
  CONTROL_FILE_IDS,
  DATA_FILE_IDS,
  SG_A,
  SG_B,
  controlCandidate,
  dataCandidate,
  inSubgraph,
} from '../../../../domain/validation/rules/upload-link-candidate-fixtures.js';

const SUBGRAPHS = [
  new Subgraph({
    systemId: SG_A,
    naturalId: 0x10001,
    name: 'Playback',
    isImported: false,
    fileSystemId: 1,
  }),
  new Subgraph({
    systemId: SG_B,
    naturalId: 0x10002,
    name: 'Speaker',
    isImported: false,
    fileSystemId: 1,
  }),
];

/** A data link stored once in SG_A, with its own file IDs. No rule flags it. */
function goodDataCandidate(): UploadDataLinkCandidate {
  return {
    ...dataCandidate([inSubgraph(SG_A, false)], {destSubgraph: SG_A}),
    fileIds: {...DATA_FILE_IDS, destinationPortId: 0x9},
  };
}

/** ARC-LINK-006: the same data link stored twice in SG_A. Uses DATA_FILE_IDS. */
function repeatedDataCandidate(): UploadDataLinkCandidate {
  return dataCandidate([inSubgraph(SG_A, false), inSubgraph(SG_A, false)], {
    destSubgraph: SG_A,
  });
}

/** A normal dangling control link (one copy in each subgraph), with its own file IDs. */
function goodControlCandidate(): UploadControlLinkCandidate {
  return controlCandidate([inSubgraph(SG_A, true), inSubgraph(SG_B, true)], {
    linkType: CONTROL_LINK_TYPE.InterUsecase,
    fileIds: {...CONTROL_FILE_IDS, peer2PortId: 0x9},
  });
}

/** ARC-LINK-013: a dangling control link stored only in SG_A. Uses CONTROL_FILE_IDS. */
function missingCopyControlCandidate(): UploadControlLinkCandidate {
  return controlCandidate([inSubgraph(SG_A, true)], {
    linkType: CONTROL_LINK_TYPE.InterUsecase,
  });
}

describe('runUploadRuleStep', () => {
  it('gives the rules an upload context with no preferences and the built subgraphs', () => {
    const seen: UploadValidationContext[] = [];
    const recordingRule: ValidationRule<UploadValidationContext> = {
      code: ISSUE_CODE.LINK_DATA_DUPLICATE,
      defaultSeverity: IssueSeverity.Error,
      groups: [VALIDATION_RULE_GROUP.UploadFile],
      requiredEntityTypes: [],
      validate: context => {
        seen.push(context);
        return [];
      },
    };
    const dataLinkCandidates = [goodDataCandidate()];
    const controlLinkCandidates = [goodControlCandidate()];

    runUploadRuleStep(
      {
        fileSystemId: 7,
        dataLinkCandidates,
        controlLinkCandidates,
        subgraphs: SUBGRAPHS,
      },
      [recordingRule],
    );

    expect(seen).toHaveLength(1);
    expect(seen[0].fileSystemId).toBe(7);
    expect(seen[0].preferences).toBe(EMPTY_PREFERENCES);
    expect(seen[0].dataLinkCandidates).toBe(dataLinkCandidates);
    expect(seen[0].controlLinkCandidates).toBe(controlLinkCandidates);
    expect([...seen[0].subgraphIdentities]).toEqual([
      [SG_A, {name: 'Playback', naturalId: 0x10001}],
      [SG_B, {name: 'Speaker', naturalId: 0x10002}],
    ]);
  });

  it('holds back the candidates the rules flag and keeps the others', () => {
    const goodData = goodDataCandidate();
    const flaggedData = repeatedDataCandidate();
    const goodControl = goodControlCandidate();
    const flaggedControl = missingCopyControlCandidate();

    const result = runUploadRuleStep({
      fileSystemId: 1,
      dataLinkCandidates: [flaggedData, goodData],
      controlLinkCandidates: [goodControl, flaggedControl],
      subgraphs: SUBGRAPHS,
    });

    expect(result.dataLinks).toHaveLength(1);
    expect(result.dataLinks[0]).toBe(goodData.link);
    expect(result.controlLinks).toHaveLength(1);
    expect(result.controlLinks[0]).toBe(goodControl.link);
    expect(result.heldBackDataLinkCount).toBe(1);
    expect(result.heldBackControlLinkCount).toBe(1);
    expect(result.uploadIssueFacts.map(fact => fact.code)).toEqual([
      ISSUE_CODE.LINK_DATA_DUPLICATE,
      ISSUE_CODE.LINK_DANGLING_MISSING_COPY,
    ]);
  });

  it('keeps every candidate when no rule flags one', () => {
    const goodData = goodDataCandidate();
    const goodControl = goodControlCandidate();

    const result = runUploadRuleStep({
      fileSystemId: 1,
      dataLinkCandidates: [goodData],
      controlLinkCandidates: [goodControl],
      subgraphs: SUBGRAPHS,
    });

    expect(result.dataLinks).toEqual([goodData.link]);
    expect(result.controlLinks).toEqual([goodControl.link]);
    expect(result.heldBackDataLinkCount).toBe(0);
    expect(result.heldBackControlLinkCount).toBe(0);
    expect(result.uploadIssueFacts).toEqual([]);
  });

  it('passes a copy with no subgraph systemId unchanged, and it covers no side', () => {
    // A dangling copy whose subgraph was not found by the builder (Spec gap 2),
    // plus a copy in SG_B — the link is flagged as ARC-LINK-013 and held back.
    const candidate = dataCandidate(
      [
        {origin: LINK_RECORD_ORIGIN.Subgraph, isInterGraph: true},
        inSubgraph(SG_B, true),
      ],
      {linkType: DATA_LINK_TYPE.InterUsecase},
    );

    const result = runUploadRuleStep({
      fileSystemId: 1,
      dataLinkCandidates: [candidate],
      controlLinkCandidates: [],
      subgraphs: SUBGRAPHS,
    });

    expect(candidate.copies[0].subgraphSystemId).toBeUndefined();
    expect(result.dataLinks).toEqual([]);
    expect(result.uploadIssueFacts.map(fact => fact.code)).toEqual([
      ISSUE_CODE.LINK_DANGLING_MISSING_COPY,
    ]);
  });
});

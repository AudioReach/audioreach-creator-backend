/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {
  IssueSeverity,
  deriveCategoryFromSeverity,
} from '../../../../shared/issues/index.js';
import {ISSUE_CODE} from '../../../../shared/issues/operational-codes.js';
import type {EntityType} from '../../../../shared/entity-type.js';
import type {IssueFact} from '../../../issues/issue-fact.js';
import {FIX_COMMAND_TYPE} from '../../fix-command-types.js';
import {
  LINK_COPY_CLASSIFICATION,
  classifyLinkCopies,
} from '../../upload/link-copy-classifier.js';
import {
  buildUploadIssueKey,
  dataLinkRecordKey,
} from '../../upload/upload-issue-key.js';
import type {ValidationRule} from '../../validation-rule.js';
import {VALIDATION_RULE_GROUP} from '../../validation-rule.js';
import type {UploadValidationContext} from '../../validation-context.js';
import {
  createDataLinkFixPayload,
  findRepeatedPlace,
  subgraphRef,
} from './upload-link-rule-helpers.js';

type DuplicateFact = IssueFact<typeof ISSUE_CODE.LINK_DATA_DUPLICATE>;

/**
 * ARC-LINK-006 — Data Link Stored More Than Once in the Same Place
 *
 * The file stores the same data link more than once in the same subgraph or
 * the same SG-pair (design §9.5). The fix inserts it once through
 * `POST /upload-issues/fix`.
 *
 * An upload rule (§5.9.5): it runs during upload on the link candidates and
 * is not run by `POST /validate`. It decides with `classifyLinkCopies()`, so
 * a candidate gets at most one upload link issue.
 *
 * Groups: UPLOAD_FILE
 */
export class DuplicateDataLinkRule implements ValidationRule<UploadValidationContext> {
  readonly code = ISSUE_CODE.LINK_DATA_DUPLICATE;
  readonly defaultSeverity = IssueSeverity.Error;
  readonly groups = [VALIDATION_RULE_GROUP.UploadFile];
  /** Upload rules read nothing from the DB. */
  readonly requiredEntityTypes: ReadonlyArray<EntityType> = [];

  validate(context: UploadValidationContext): DuplicateFact[] {
    const facts: DuplicateFact[] = [];

    for (const candidate of context.dataLinkCandidates) {
      if (
        classifyLinkCopies(candidate) !==
        LINK_COPY_CLASSIFICATION.RepeatedInSamePlace
      ) {
        continue;
      }
      const place = findRepeatedPlace(candidate.copies);
      if (!place) continue;

      const uploadIssueKey = buildUploadIssueKey(
        this.code,
        dataLinkRecordKey(candidate.fileIds),
      );
      const placeSubgraphs = place.subgraphSystemIds.map(id =>
        subgraphRef(id, context.subgraphIdentities),
      );

      facts.push({
        code: this.code,
        severity: this.defaultSeverity,
        category: deriveCategoryFromSeverity(this.defaultSeverity),
        relatedEntities: {
          sourcePort: candidate.sourcePort,
          destinationPort: candidate.destinationPort,
          placeSubgraphs,
        },
        params: {
          copyCount: place.copyCount,
          placeKind: place.placeKind,
          uploadIssueKey,
        },
        fixOptions: [
          {
            id: 'insert-link-once',
            kind: 'INSERT_ONCE',
            commandType: FIX_COMMAND_TYPE.CreateDataLink,
            commandPayload: createDataLinkFixPayload(
              candidate.link.linkType,
              candidate.link,
            ),
            requiredClientInputs: [],
          },
        ],
      });
    }

    return facts;
  }
}

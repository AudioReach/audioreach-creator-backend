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
  controlLinkRecordKey,
} from '../../upload/upload-issue-key.js';
import type {ValidationRule} from '../../validation-rule.js';
import {VALIDATION_RULE_GROUP} from '../../validation-rule.js';
import type {UploadValidationContext} from '../../validation-context.js';
import {
  createControlLinkFixPayload,
  findRepeatedPlace,
  subgraphRef,
} from './upload-link-rule-helpers.js';

type DuplicateFact = IssueFact<typeof ISSUE_CODE.LINK_CONTROL_DUPLICATE>;

/**
 * ARC-LINK-007 — Control Link Stored More Than Once in the Same Place
 *
 * The file stores the same control link more than once in the same subgraph
 * or the same SG-pair (design §9.5). The fix inserts it once through
 * `POST /upload-issues/fix`.
 *
 * An upload rule (§5.9.5): it runs during upload on the link candidates and
 * is not run by `POST /validate`. It decides with `classifyLinkCopies()`, so
 * a candidate gets at most one upload link issue.
 *
 * Groups: UPLOAD_FILE
 */
export class DuplicateControlLinkRule implements ValidationRule<UploadValidationContext> {
  readonly code = ISSUE_CODE.LINK_CONTROL_DUPLICATE;
  readonly defaultSeverity = IssueSeverity.Error;
  readonly groups = [VALIDATION_RULE_GROUP.UploadFile];
  /** Upload rules read nothing from the DB. */
  readonly requiredEntityTypes: ReadonlyArray<EntityType> = [];

  validate(context: UploadValidationContext): DuplicateFact[] {
    const facts: DuplicateFact[] = [];

    for (const candidate of context.controlLinkCandidates) {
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
        controlLinkRecordKey(candidate.fileIds),
      );
      const placeSubgraphs = place.subgraphSystemIds.map(id =>
        subgraphRef(id, context.subgraphIdentities),
      );

      facts.push({
        code: this.code,
        severity: this.defaultSeverity,
        category: deriveCategoryFromSeverity(this.defaultSeverity),
        relatedEntities: {
          peer1Port: candidate.peer1Port,
          peer2Port: candidate.peer2Port,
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
            commandType: FIX_COMMAND_TYPE.CreateControlLink,
            commandPayload: createControlLinkFixPayload(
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

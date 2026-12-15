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
import {CONTROL_LINK_TYPE} from '../../../entities/usecase-data/links/control-link-type.js';
import {DATA_LINK_TYPE} from '../../../entities/usecase-data/links/data-link-type.js';
import type {IssueContextMap} from '../../../issues/issue-context-map.js';
import type {IssueFact} from '../../../issues/issue-fact.js';
import {FIX_COMMAND_TYPE} from '../../fix-command-types.js';
import {
  LINK_COPY_CLASSIFICATION,
  classifyLinkCopies,
} from '../../upload/link-copy-classifier.js';
import {
  buildUploadIssueKey,
  controlLinkRecordKey,
  dataLinkRecordKey,
} from '../../upload/upload-issue-key.js';
import {LINK_KIND} from '../../upload/upload-link-issue-words.js';
import type {ValidationRule} from '../../validation-rule.js';
import {VALIDATION_RULE_GROUP} from '../../validation-rule.js';
import type {UploadValidationContext} from '../../validation-context.js';
import {
  createControlLinkFixPayload,
  createDataLinkFixPayload,
} from './upload-link-rule-helpers.js';

type SgPairFact = IssueFact<typeof ISSUE_CODE.LINK_DANGLING_AND_SG_PAIR>;

/** The `IssueContextMap` row of ARC-LINK-003. */
type SgPairRow = IssueContextMap[typeof ISSUE_CODE.LINK_DANGLING_AND_SG_PAIR];

/** What differs between a data link fact and a control link fact. */
interface SgPairFactParts {
  /** The link's two port references: source and destination, or peer 1 and peer 2. */
  readonly relatedEntities: SgPairRow['relatedEntities'];
  /** The link's kind and its upload issue key. */
  readonly params: SgPairRow['params'];
  /** `CreateDataLinkCommand` or `CreateControlLinkCommand`. */
  readonly commandType: string;
  /** Payload that creates the link as a dangling link (`INTER_USECASE`). */
  readonly danglingPayload: Readonly<Record<string, string>>;
  /** Payload that creates the link as an SG-pair link. */
  readonly sgPairPayload: Readonly<Record<string, string>>;
}

/**
 * ARC-LINK-003 — Link Stored as Both a Dangling Link and an SG-Pair Link
 *
 * The file stores the same data or control link both as a dangling link in
 * a subgraph and as an SG-pair link (design §9.2). Neither copy is
 * inserted; the user picks which one to keep, and the fix creates the link
 * through `POST /upload-issues/fix`.
 *
 * An upload rule (§5.9.5): it runs during upload on the link candidates and
 * is not run by `POST /validate`. It decides with `classifyLinkCopies()`, so
 * a candidate gets at most one upload link issue. The link was never
 * inserted, so it is named by its two port references from the candidate
 * (§9, "Link upload issue facts").
 *
 * Groups: UPLOAD_FILE
 */
export class DanglingLinkDuplicatesSgPairRule implements ValidationRule<UploadValidationContext> {
  readonly code = ISSUE_CODE.LINK_DANGLING_AND_SG_PAIR;
  readonly defaultSeverity = IssueSeverity.Error;
  readonly groups = [VALIDATION_RULE_GROUP.UploadFile];
  /** Upload rules read nothing from the DB. */
  readonly requiredEntityTypes: ReadonlyArray<EntityType> = [];

  validate(context: UploadValidationContext): SgPairFact[] {
    const facts: SgPairFact[] = [];

    for (const candidate of context.dataLinkCandidates) {
      if (
        classifyLinkCopies(candidate) !==
        LINK_COPY_CLASSIFICATION.DanglingAndSgPair
      ) {
        continue;
      }
      const uploadIssueKey = buildUploadIssueKey(
        this.code,
        dataLinkRecordKey(candidate.fileIds),
      );
      const sgPairLinkType =
        candidate.link.linkType === DATA_LINK_TYPE.Ec
          ? DATA_LINK_TYPE.Ec
          : DATA_LINK_TYPE.Normal;
      facts.push(
        this.fact({
          relatedEntities: {
            sourcePort: candidate.sourcePort,
            destinationPort: candidate.destinationPort,
          },
          params: {linkKind: LINK_KIND.Data, uploadIssueKey},
          commandType: FIX_COMMAND_TYPE.CreateDataLink,
          danglingPayload: createDataLinkFixPayload(
            DATA_LINK_TYPE.InterUsecase,
            candidate.link,
          ),
          sgPairPayload: createDataLinkFixPayload(
            sgPairLinkType,
            candidate.link,
          ),
        }),
      );
    }

    for (const candidate of context.controlLinkCandidates) {
      if (
        classifyLinkCopies(candidate) !==
        LINK_COPY_CLASSIFICATION.DanglingAndSgPair
      ) {
        continue;
      }
      const uploadIssueKey = buildUploadIssueKey(
        this.code,
        controlLinkRecordKey(candidate.fileIds),
      );
      facts.push(
        this.fact({
          relatedEntities: {
            peer1Port: candidate.peer1Port,
            peer2Port: candidate.peer2Port,
          },
          params: {linkKind: LINK_KIND.Control, uploadIssueKey},
          commandType: FIX_COMMAND_TYPE.CreateControlLink,
          danglingPayload: createControlLinkFixPayload(
            CONTROL_LINK_TYPE.InterUsecase,
            candidate.link,
          ),
          // Control links have no EC type.
          sgPairPayload: createControlLinkFixPayload(
            CONTROL_LINK_TYPE.Normal,
            candidate.link,
          ),
        }),
      );
    }

    return facts;
  }

  private fact(parts: SgPairFactParts): SgPairFact {
    return {
      code: this.code,
      severity: this.defaultSeverity,
      category: deriveCategoryFromSeverity(this.defaultSeverity),
      relatedEntities: parts.relatedEntities,
      params: parts.params,
      fixOptions: [
        {
          id: 'keep-as-dangling-link',
          kind: 'KEEP_AS_DANGLING',
          commandType: parts.commandType,
          commandPayload: parts.danglingPayload,
          requiredClientInputs: [],
        },
        {
          id: 'keep-as-sg-pair-link',
          kind: 'KEEP_AS_SG_PAIR',
          commandType: parts.commandType,
          commandPayload: parts.sgPairPayload,
          requiredClientInputs: [],
        },
      ],
    };
  }
}

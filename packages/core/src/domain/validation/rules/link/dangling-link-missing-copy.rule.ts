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
import type {
  EntityRef,
  IdentityFor,
} from '../../../identity/entity-identity.js';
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
import type {
  UploadControlLinkCandidate,
  UploadDataLinkCandidate,
} from '../../upload/upload-link-candidate.js';
import {LINK_KIND} from '../../upload/upload-link-issue-words.js';
import type {ValidationRule} from '../../validation-rule.js';
import {VALIDATION_RULE_GROUP} from '../../validation-rule.js';
import type {UploadValidationContext} from '../../validation-context.js';
import {
  createControlLinkFixPayload,
  createDataLinkFixPayload,
  subgraphRef,
} from './upload-link-rule-helpers.js';

type MissingCopyFact = IssueFact<typeof ISSUE_CODE.LINK_DANGLING_MISSING_COPY>;

/** The `IssueContextMap` row of ARC-LINK-013. */
type MissingCopyRow =
  IssueContextMap[typeof ISSUE_CODE.LINK_DANGLING_MISSING_COPY];

/** What differs between a data link fact and a control link fact. */
interface MissingCopyFactParts {
  /** The link's two port references, and the subgraphs that hold no copy. */
  readonly relatedEntities: MissingCopyRow['relatedEntities'];
  /** The link's kind and its upload issue key. */
  readonly params: MissingCopyRow['params'];
  /** `CreateDataLinkCommand` or `CreateControlLinkCommand`. */
  readonly createCommandType: string;
  /** Payload that creates the link as a dangling link (`INTER_USECASE`). */
  readonly createPayload: Readonly<Record<string, string>>;
}

/**
 * ARC-LINK-013 — Dangling Link Missing a Copy
 *
 * A dangling data or control link must be stored in both its source and its
 * destination subgraph; this one is stored in only one (design §9.8). The
 * link is held back until the user creates it or leaves it out, through
 * `POST /upload-issues/fix`.
 *
 * An upload rule (§5.9.5), decided with `classifyLinkCopies()`. The link is
 * named by its two port references from the candidate; `missingCopySubgraphs`
 * lists the link's source and/or destination subgraph that holds no copy,
 * source first, named from `context.subgraphIdentities`.
 *
 * Groups: UPLOAD_FILE
 */
export class DanglingLinkMissingCopyRule implements ValidationRule<UploadValidationContext> {
  readonly code = ISSUE_CODE.LINK_DANGLING_MISSING_COPY;
  readonly defaultSeverity = IssueSeverity.Error;
  readonly groups = [VALIDATION_RULE_GROUP.UploadFile];
  /** Upload rules read nothing from the DB. */
  readonly requiredEntityTypes: ReadonlyArray<EntityType> = [];

  validate(context: UploadValidationContext): MissingCopyFact[] {
    const facts: MissingCopyFact[] = [];

    for (const candidate of context.dataLinkCandidates) {
      if (
        classifyLinkCopies(candidate) !==
        LINK_COPY_CLASSIFICATION.DanglingMissingCopy
      ) {
        continue;
      }
      const uploadIssueKey = buildUploadIssueKey(
        this.code,
        dataLinkRecordKey(candidate.fileIds),
      );
      facts.push(
        this.fact(uploadIssueKey, {
          relatedEntities: {
            sourcePort: candidate.sourcePort,
            destinationPort: candidate.destinationPort,
            missingCopySubgraphs: missingCopySubgraphs(
              candidate,
              context.subgraphIdentities,
            ),
          },
          params: {linkKind: LINK_KIND.Data, uploadIssueKey},
          createCommandType: FIX_COMMAND_TYPE.CreateDataLink,
          createPayload: createDataLinkFixPayload(
            DATA_LINK_TYPE.InterUsecase,
            candidate.link,
          ),
        }),
      );
    }

    for (const candidate of context.controlLinkCandidates) {
      if (
        classifyLinkCopies(candidate) !==
        LINK_COPY_CLASSIFICATION.DanglingMissingCopy
      ) {
        continue;
      }
      const uploadIssueKey = buildUploadIssueKey(
        this.code,
        controlLinkRecordKey(candidate.fileIds),
      );
      facts.push(
        this.fact(uploadIssueKey, {
          relatedEntities: {
            peer1Port: candidate.peer1Port,
            peer2Port: candidate.peer2Port,
            missingCopySubgraphs: missingCopySubgraphs(
              candidate,
              context.subgraphIdentities,
            ),
          },
          params: {linkKind: LINK_KIND.Control, uploadIssueKey},
          createCommandType: FIX_COMMAND_TYPE.CreateControlLink,
          createPayload: createControlLinkFixPayload(
            CONTROL_LINK_TYPE.InterUsecase,
            candidate.link,
          ),
        }),
      );
    }

    return facts;
  }

  private fact(
    uploadIssueKey: string,
    parts: MissingCopyFactParts,
  ): MissingCopyFact {
    return {
      code: this.code,
      severity: this.defaultSeverity,
      category: deriveCategoryFromSeverity(this.defaultSeverity),
      relatedEntities: parts.relatedEntities,
      params: parts.params,
      fixOptions: [
        {
          id: 'insert-dangling-link',
          kind: 'INSERT_LINK',
          commandType: parts.createCommandType,
          commandPayload: parts.createPayload,
          requiredClientInputs: [],
        },
        {
          id: 'dont-load-dangling-link',
          kind: 'DONT_LOAD',
          commandType: FIX_COMMAND_TYPE.ResolveUploadIssue,
          commandPayload: {uploadIssueKey},
          requiredClientInputs: [],
        },
      ],
    };
  }
}

/**
 * The subgraphs among `link.sourceSubgraphSystemId` and
 * `link.destSubgraphSystemId` that hold no copy, in that order and each
 * once, as references named from the upload (§9.8).
 */
function missingCopySubgraphs(
  candidate: UploadDataLinkCandidate | UploadControlLinkCandidate,
  identities: ReadonlyMap<number, IdentityFor<'Subgraph'>>,
): EntityRef<'Subgraph'>[] {
  const stored = new Set(candidate.copies.map(copy => copy.subgraphSystemId));
  const ends = new Set([
    candidate.link.sourceSubgraphSystemId,
    candidate.link.destSubgraphSystemId,
  ]);
  return [...ends]
    .filter(systemId => !stored.has(systemId))
    .map(systemId => subgraphRef(systemId, identities));
}

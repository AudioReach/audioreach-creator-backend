/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {ControlLink} from '../../../../domain/entities/usecase-data/links/control-link.js';
import type {DataLink} from '../../../../domain/entities/usecase-data/links/data-link.js';
import type {Subgraph} from '../../../../domain/entities/usecase-data/subgraph/subgraph.js';
import type {IdentityFor} from '../../../../domain/identity/entity-identity.js';
import type {IssueFact} from '../../../../domain/issues/issue-fact.js';
import {
  LINK_COPY_CLASSIFICATION,
  classifyLinkCopies,
} from '../../../../domain/validation/upload/link-copy-classifier.js';
import type {
  UploadControlLinkCandidate,
  UploadDataLinkCandidate,
} from '../../../../domain/validation/upload/upload-link-candidate.js';
import type {UploadValidationContext} from '../../../../domain/validation/validation-context.js';
import {EMPTY_PREFERENCES} from '../../../../domain/validation/validation-preferences.js';
import type {ValidationRule} from '../../../../domain/validation/validation-rule.js';
import {UPLOAD_RULES} from './upload-rules.js';

/** Inputs for the upload rule step. */
export interface UploadRuleStepInput {
  /** System ID of the file being uploaded. */
  fileSystemId: number;
  /** Data link candidates built by the data link builder. */
  dataLinkCandidates: ReadonlyArray<UploadDataLinkCandidate>;
  /** Control link candidates built by the control link builder. */
  controlLinkCandidates: ReadonlyArray<UploadControlLinkCandidate>;
  /** Subgraphs built earlier in the upload; used to name subgraphs in issue facts. */
  subgraphs: ReadonlyArray<Subgraph>;
}

/** What the upload rule step produces after running all upload link rules. */
export interface UploadRuleStepResult {
  /** Links that passed the rules, to be inserted into the DB. */
  dataLinks: DataLink[];
  /** Control links that passed the rules, to be inserted into the DB. */
  controlLinks: ControlLink[];
  /** Number of data link candidates the rules held back (not inserted). */
  heldBackDataLinkCount: number;
  /** Number of control link candidates the rules held back (not inserted). */
  heldBackControlLinkCount: number;
  /** Upload issue facts emitted by the rules, stored and surfaced to the user. */
  uploadIssueFacts: IssueFact[];
}

/**
 * Runs the upload link rules (§5.9.5) on the given candidates and splits them
 * into kept and held-back sets. A candidate is held back when
 * `classifyLinkCopies` returns a non-OK classification, which is exactly what
 * the upload link rules flag.
 */
export function runUploadRuleStep(
  input: UploadRuleStepInput,
  rules: ReadonlyArray<ValidationRule<UploadValidationContext>> = UPLOAD_RULES,
): UploadRuleStepResult {
  const subgraphIdentities = buildSubgraphIdentities(input.subgraphs);

  const context: UploadValidationContext = {
    fileSystemId: input.fileSystemId,
    preferences: EMPTY_PREFERENCES,
    dataLinkCandidates: input.dataLinkCandidates,
    controlLinkCandidates: input.controlLinkCandidates,
    subgraphIdentities,
  };

  const uploadIssueFacts: IssueFact[] = [];
  for (const rule of rules) {
    uploadIssueFacts.push(...rule.validate(context));
  }

  const dataLinks: DataLink[] = [];
  let heldBackDataLinkCount = 0;
  for (const candidate of input.dataLinkCandidates) {
    if (classifyLinkCopies(candidate) !== LINK_COPY_CLASSIFICATION.Ok) {
      heldBackDataLinkCount++;
    } else {
      dataLinks.push(candidate.link);
    }
  }

  const controlLinks: ControlLink[] = [];
  let heldBackControlLinkCount = 0;
  for (const candidate of input.controlLinkCandidates) {
    if (classifyLinkCopies(candidate) !== LINK_COPY_CLASSIFICATION.Ok) {
      heldBackControlLinkCount++;
    } else {
      controlLinks.push(candidate.link);
    }
  }

  return {
    dataLinks,
    controlLinks,
    heldBackDataLinkCount,
    heldBackControlLinkCount,
    uploadIssueFacts,
  };
}

function buildSubgraphIdentities(
  subgraphs: ReadonlyArray<Subgraph>,
): ReadonlyMap<number, IdentityFor<'Subgraph'>> {
  return new Map(
    subgraphs.map(sg => [
      sg.systemId,
      {name: sg.name, naturalId: sg.naturalId},
    ]),
  );
}

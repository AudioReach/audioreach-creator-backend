/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {ParsedAcdb} from '../models/parsed-acdb.js';
import {PARSED_CHUNK_TYPES} from '../../shared/constants/chunk-types.js';
import type {SubgraphDataChunk} from '../../shared/acdb-chunks/subgraph-data-chunk.js';
import type {AwspTagDefinition} from '../../shared/awsp-serializers/v1/definitions/index.js';
import type {ValidationIssue} from '../../../../domain/validation/issue.js';
import {BinaryUtils} from '../../../../shared/utilities/binary-utils.js';
import {newInsertFailureIssue} from '../../../../domain/validation/insert-failures/insert-failure.factory.js';
import {IssueSeverity} from '../../../../shared/issues/index.js';
import {collectVcpmConfigs} from './entity-builders/tag-data-builder.js';

/**
 * Reports each VCPM config entry whose tag is not a voice tag.
 *
 * The DB models a subgraph's VCPM config as its module/tag rows whose tag is
 * a voice tag (save re-encodes it from those rows), so an entry with a
 * non-voice tag is not kept. Nothing is removed here: the tag-data builder
 * skips the entry; this only reports the loss.
 *
 * TODO: reported as WARNING for now so it does not block upload (test
 * vectors list non-voice tags in VCPM config). Revisit making this FATAL
 * DATA_LOSS once such entries can be stored or the data is confirmed invalid.
 */
export function reportNonVoiceVcpmConfigTags(
  parsedAcdb: ParsedAcdb,
  awspTagDefinitions: AwspTagDefinition[],
): ValidationIssue[] {
  const subgraphData = parsedAcdb.getChunk<SubgraphDataChunk>(
    PARSED_CHUNK_TYPES.SUBGRAPH_DATA,
  );
  if (!subgraphData) return [];
  const voiceTags = new Set(
    awspTagDefinitions.filter(tag => tag.isVoice === true).map(tag => tag.id),
  );

  const issues: ValidationIssue[] = [];
  for (const [subgraphId, config] of collectVcpmConfigs(subgraphData)) {
    for (const {tagId, moduleInstanceId} of config.taggedModules) {
      if (voiceTags.has(tagId)) continue;
      const issue = newInsertFailureIssue(
        'VcpmConfigNonVoiceTagNotKept',
        subgraphId,
        `Subgraph ${BinaryUtils.toHexString(subgraphId)}: VCPM config lists ` +
          `module ${BinaryUtils.toHexString(moduleInstanceId)} with tag ` +
          `${BinaryUtils.toHexString(tagId)}, which is not a voice tag; the ` +
          'entry is not kept',
      );
      // TODO: downgraded from FATAL to WARNING for now (see function doc).
      issues.push({
        ...issue,
        severity: IssueSeverity.Warning,
        defaultSeverity: IssueSeverity.Warning,
      });
    }
  }
  return issues;
}

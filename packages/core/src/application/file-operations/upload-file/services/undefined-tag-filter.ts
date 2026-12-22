/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {ParsedAcdb} from '../models/parsed-acdb.js';
import {PARSED_CHUNK_TYPES} from '../../shared/constants/chunk-types.js';
import type {TagDataChunk} from '../../shared/acdb-chunks/tag-data-chunk.js';
import type {TaggedModuleMapChunk} from '../../shared/acdb-chunks/tagged-module-map-chunk.js';
import type {AwspTagDefinition} from '../../shared/awsp-serializers/v1/definitions/index.js';
import type {ValidationIssue} from '../../../../domain/validation/issue.js';
import {BinaryUtils} from '../../../../shared/utilities/binary-utils.js';
import {newInsertFailureIssue} from '../../../../domain/validation/insert-failures/insert-failure.factory.js';

/**
 * Removes tag data and tagged-module entries whose tag is not in the AWSP tag
 * definitions, before any entity is built. Tag data references its definition,
 * so the DB cannot hold it without one.
 *
 * Each removed entry is reported as a DATA_LOSS issue (user decision: other
 * test vectors can reference a tag the AWSP lacks).
 */
export function excludeUndefinedTags(
  parsedAcdb: ParsedAcdb,
  awspTagDefinitions: AwspTagDefinition[],
): ValidationIssue[] {
  const definedTagIds = new Set(awspTagDefinitions.map(def => def.id));
  const issues: ValidationIssue[] = [];
  const isDefined = (
    entry: {subgraphId: number; tagId: number},
    what: string,
  ): boolean => {
    if (definedTagIds.has(entry.tagId)) return true;
    issues.push(
      newInsertFailureIssue(
        'TagDataWithoutDefinitionNotImported',
        entry.tagId,
        `${what} for tag ${BinaryUtils.toHexString(entry.tagId)} in subgraph ` +
          `${BinaryUtils.toHexString(entry.subgraphId)} is not imported: the ` +
          'tag is not in the AWSP tag definitions',
      ),
    );
    return false;
  };

  const tagData = parsedAcdb.getChunk<TagDataChunk>(
    PARSED_CHUNK_TYPES.TAG_DATA,
  );
  if (tagData) {
    tagData.tagIndexEntries = tagData.tagIndexEntries.filter(e =>
      isDefined(e, 'Tag data'),
    );
  }

  const taggedModules = parsedAcdb.getChunk<TaggedModuleMapChunk>(
    PARSED_CHUNK_TYPES.TAGGED_MODULE_MAP,
  );
  if (taggedModules) {
    taggedModules.taggedModuleEntries =
      taggedModules.taggedModuleEntries.filter(e =>
        isDefined(e, 'The tagged-module map'),
      );
  }
  return issues;
}

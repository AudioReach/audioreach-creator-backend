/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {ParsedAcdb} from '../models/parsed-acdb.js';
import {PARSED_CHUNK_TYPES} from '../../shared/constants/chunk-types.js';
import type {SubgraphDataChunk} from '../../shared/acdb-chunks/subgraph-data-chunk.js';
import type {ValidationIssue} from '../../../../domain/validation/issue.js';
import {BinaryUtils} from '../../../../shared/utilities/binary-utils.js';
import {newInsertFailureIssue} from '../../../../domain/validation/insert-failures/insert-failure.factory.js';
import {IssueSeverity} from '../../../../shared/issues/index.js';

/**
 * Reports each container a subgraph's container config lists although none
 * of that subgraph's modules are in it.
 *
 * The DB links a container to a subgraph only through the subgraph's
 * modules, and save rebuilds each container config from them, so such a
 * reference is not kept. The container itself is still imported from the
 * subgraphs whose modules use it. Nothing is removed here: this only reports
 * the loss (user decision: DATA_LOSS category, no new storage).
 *
 * TODO: reported as WARNING for now so it does not block upload (test
 * vectors list containers with no modules in the subgraph). Revisit making
 * this FATAL DATA_LOSS once the container/SG reference can be stored or the
 * data is confirmed invalid.
 */
export function reportUnusedSubgraphContainers(
  parsedAcdb: ParsedAcdb,
): ValidationIssue[] {
  const subgraphData = parsedAcdb.getChunk<SubgraphDataChunk>(
    PARSED_CHUNK_TYPES.SUBGRAPH_DATA,
  );
  if (!subgraphData) return [];

  const issues: ValidationIssue[] = [];
  for (const entry of subgraphData.subgraphData) {
    const {containerConfig, moduleList} = entry.spfProperties;
    if (!containerConfig) continue;

    const usedContainerIds = new Set(
      (moduleList?.spfModuleInfos ?? [])
        .filter(info => info.spfModules.length > 0)
        .map(info => info.containerId),
    );
    for (const {containerId} of containerConfig.containerProperties) {
      if (usedContainerIds.has(containerId)) continue;
      const issue = newInsertFailureIssue(
        'ContainerWithoutSubgraphModulesNotKept',
        containerId,
        `Container ${BinaryUtils.toHexString(containerId)} is listed in ` +
          `subgraph ${BinaryUtils.toHexString(entry.subgraphId)}'s ` +
          "container config, but none of that subgraph's modules are in " +
          "it; that subgraph's reference to it is not kept",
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

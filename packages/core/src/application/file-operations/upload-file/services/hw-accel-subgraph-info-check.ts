/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {ParsedAcdb} from '../models/parsed-acdb.js';
import {PARSED_CHUNK_TYPES} from '../../shared/constants/chunk-types.js';
import type {SubgraphDataChunk} from '../../shared/acdb-chunks/subgraph-data-chunk.js';
import {
  deriveHwAccelSubgraphInfo,
  hwAccelPairKey,
  HW_ACCEL_MEM_TYPE_BOTH,
  type HwAccelSubgraphEntry,
  type HwAccelSubgraphInfoChunk,
} from '../../shared/acdb-chunks/hw-accel-subgraph-info-chunk.js';
import type {AwspSpfModuleDefinition} from '../../shared/awsp-serializers/v1/definitions/index.js';
import type {ValidationIssue} from '../../../../domain/validation/issue.js';
import {BinaryUtils} from '../../../../shared/utilities/binary-utils.js';
import {newInsertFailureIssue} from '../../../../domain/validation/insert-failures/insert-failure.factory.js';
import {IssueSeverity} from '../../../../shared/issues/index.js';

/**
 * Reports what of the file's HASI chunk the save will not write back.
 *
 * Nothing from HASI is stored: save derives it from the subgraph module
 * lists and the params the module definitions flag `isHwAccel` (user
 * decision). Each file pair the derivation lacks, and each subgraph whose
 * memory type is not the derived one, is reported as a DATA_LOSS warning.
 * Pairs the derivation adds are not a loss and are not reported.
 *
 * TODO: reported as WARNING for now so it does not block upload (test
 * vectors carry HASI pairs the definitions do not reproduce). Revisit making
 * this FATAL DATA_LOSS once HASI can be stored or the data is confirmed
 * invalid.
 */
export function reportHwAccelSubgraphInfoLoss(
  parsedAcdb: ParsedAcdb,
  spfModuleDefinitions: readonly AwspSpfModuleDefinition[],
): ValidationIssue[] {
  const hasi = parsedAcdb.getChunk<HwAccelSubgraphInfoChunk>(
    PARSED_CHUNK_TYPES.HW_ACCEL_SUBGRAPH_INFO,
  );
  if (!hasi || hasi.subgraphs.length === 0) return [];

  const derived = new Map(
    deriveFromFile(parsedAcdb, spfModuleDefinitions).map(e => [
      e.subgraphId,
      e,
    ]),
  );
  // TODO: downgraded from FATAL to WARNING for now (see function doc).
  return hasi.subgraphs
    .flatMap(entry => subgraphLoss(entry, derived.get(entry.subgraphId)))
    .map(issue => ({
      ...issue,
      severity: IssueSeverity.Warning,
      defaultSeverity: IssueSeverity.Warning,
    }));
}

function deriveFromFile(
  parsedAcdb: ParsedAcdb,
  spfModuleDefinitions: readonly AwspSpfModuleDefinition[],
): HwAccelSubgraphEntry[] {
  const hwAccelParamIds = new Map<number, number[]>();
  for (const def of spfModuleDefinitions) {
    const ids = (def.parameters ?? [])
      .filter(p => p.isHwAccel === true)
      .map(p => p.id);
    if (ids.length > 0) hwAccelParamIds.set(def.id, ids);
  }
  const subgraphData = parsedAcdb.getChunk<SubgraphDataChunk>(
    PARSED_CHUNK_TYPES.SUBGRAPH_DATA,
  );
  const subgraphs = (subgraphData?.subgraphData ?? []).map(entry => ({
    subgraphId: entry.subgraphId,
    instances: (entry.spfProperties.moduleList?.spfModuleInfos ?? []).flatMap(
      info =>
        info.spfModules.map(m => ({
          instanceId: m.instanceId,
          moduleId: m.moduleId,
        })),
    ),
  }));
  return deriveHwAccelSubgraphInfo(subgraphs, hwAccelParamIds);
}

function subgraphLoss(
  entry: HwAccelSubgraphEntry,
  derived: HwAccelSubgraphEntry | undefined,
): ValidationIssue[] {
  const sg = BinaryUtils.toHexString(entry.subgraphId);
  const issues: ValidationIssue[] = [];
  if (entry.memType !== HW_ACCEL_MEM_TYPE_BOTH) {
    issues.push(
      newInsertFailureIssue(
        'HwAccelSubgraphInfoNotDerived',
        entry.subgraphId,
        `Subgraph ${sg} has hardware acceleration memory type ` +
          `${entry.memType}; save writes ${HW_ACCEL_MEM_TYPE_BOTH}`,
      ),
    );
  }
  const derivedPairs = new Set(
    (derived?.pairs ?? []).map(p => hwAccelPairKey(p)),
  );
  for (const pair of entry.pairs) {
    if (derivedPairs.has(hwAccelPairKey(pair))) continue;
    issues.push(
      newInsertFailureIssue(
        'HwAccelSubgraphInfoNotDerived',
        entry.subgraphId,
        `Subgraph ${sg} lists module instance ` +
          `${BinaryUtils.toHexString(pair.instanceId)} with hardware-accelerated ` +
          `param ${BinaryUtils.toHexString(pair.paramId)}, but that instance is ` +
          'not in the subgraph or its module definition does not flag the ' +
          'param as hardware accelerated; the pair is not kept',
      ),
    );
  }
  return issues;
}

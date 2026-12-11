/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {ParsedAcdb} from '../models/parsed-acdb.js';
import {PARSED_CHUNK_TYPES} from '../../shared/constants/chunk-types.js';
import type {UsecaseDataChunk} from '../../shared/acdb-chunks/usecase-data-chunk.js';
import type {
  SubgraphDataChunk,
  SubgraphDataEntry,
} from '../../shared/acdb-chunks/subgraph-data-chunk.js';
import type {SubgraphPairDataChunk} from '../../shared/acdb-chunks/subgraph-pair-data-chunk.js';
import type {AudioCalibrationChunk} from '../../shared/acdb-chunks/audio-calibration-chunk.js';
import type {VoiceCalibrationChunk} from '../../shared/acdb-chunks/voice-calibration-chunk.js';
import type {TagDataChunk} from '../../shared/acdb-chunks/tag-data-chunk.js';
import type {TaggedModuleMapChunk} from '../../shared/acdb-chunks/tagged-module-map-chunk.js';
import type {ValidationIssue} from '../../../../domain/validation/issue.js';
import {newInsertFailureIssue} from '../../../../domain/validation/insert-failures/insert-failure.factory.js';
import {BinaryUtils} from '../../../../shared/utilities/binary-utils.js';
import {IssueSeverity} from '../../../../shared/issues/index.js';
import type {InsertFailureType} from '../../../../domain/validation/insert-failures/insert-failure-codes.js';

/**
 * A DATA_LOSS issue at WARNING severity: the file still opens, and the user
 * is told what was not imported. (The insert-failure factory uses FATAL,
 * which the UI treats as a failed open.)
 */
export function dataLossWarning(
  type: InsertFailureType,
  systemId: number,
  detail: string,
): ValidationIssue {
  return {
    ...newInsertFailureIssue(type, systemId, detail),
    severity: IssueSeverity.Warning,
    defaultSeverity: IssueSeverity.Warning,
  };
}

/**
 * Removes use cases that have no keys from the parsed ACDB, before any entity
 * is built. A use case is identified by its key vector, so the DB cannot hold
 * one without keys.
 *
 * Subgraphs that only those use cases reference are removed too, with
 * everything scoped to them: their subgraph data, the subgraph pairs they
 * belong to, and their audio, voice and tag calibration. Subgraphs shared
 * with a use case that has keys are kept.
 *
 * Links that a kept subgraph stores to a module in a removed subgraph are
 * removed as well, since their peer no longer exists.
 *
 * Each removed use case, subgraph and link is reported as a DATA_LOSS issue.
 */
export function excludeKeylessUsecases(
  parsedAcdb: ParsedAcdb,
): ValidationIssue[] {
  const usecaseChunk = parsedAcdb.getChunk<UsecaseDataChunk>(
    PARSED_CHUNK_TYPES.USECASE_DATA,
  );
  if (!usecaseChunk) return [];

  const keylessIndexes: number[] = [];
  const keptSubgraphIds = new Set<number>();
  for (const [i, usecase] of usecaseChunk.usecases.entries()) {
    if (usecase.keyValuePairList.keyValueList.length === 0) {
      keylessIndexes.push(i);
    } else {
      for (const sgId of usecase.sgList) keptSubgraphIds.add(sgId);
    }
  }
  if (keylessIndexes.length === 0) return [];

  const issues: ValidationIssue[] = [];
  const excludedSubgraphIds = new Set<number>();
  for (const index of keylessIndexes) {
    const usecase = usecaseChunk.usecases[index];
    const ownSubgraphs = usecase.sgList.filter(
      sgId => !keptSubgraphIds.has(sgId),
    );
    for (const sgId of ownSubgraphs) excludedSubgraphIds.add(sgId);
    issues.push(
      dataLossWarning(
        'UseCaseWithoutKeysNotImported',
        index,
        `Use case entry ${index} has no keys and was not imported (${usecase.sgList.length} subgraphs, ${ownSubgraphs.length} used by no other use case)`,
      ),
    );
  }
  for (const sgId of excludedSubgraphIds) {
    issues.push(
      dataLossWarning(
        'SubgraphOfKeylessUseCaseNotImported',
        sgId,
        `Subgraph ${BinaryUtils.toHexString(sgId)} is used only by a use case without keys and was not imported`,
      ),
    );
  }

  removeUsecases(parsedAcdb, usecaseChunk, new Set(keylessIndexes));
  issues.push(...removeSubgraphs(parsedAcdb, excludedSubgraphIds));
  return issues;
}

function removeUsecases(
  parsedAcdb: ParsedAcdb,
  usecaseChunk: UsecaseDataChunk,
  indexes: Set<number>,
): void {
  usecaseChunk.usecases = usecaseChunk.usecases.filter(
    (_, i) => !indexes.has(i),
  );
  // usecaseSubgraphs is indexed like usecases; remove from the end so the
  // remaining indexes stay valid.
  const sgChunk = parsedAcdb.getChunk<SubgraphDataChunk>(
    PARSED_CHUNK_TYPES.SUBGRAPH_DATA,
  );
  if (!sgChunk) return;
  for (const i of [...indexes].sort((a, b) => b - a)) {
    sgChunk.usecaseSubgraphs.splice(i, 1);
  }
}

function removeSubgraphs(
  parsedAcdb: ParsedAcdb,
  sgIds: Set<number>,
): ValidationIssue[] {
  if (sgIds.size === 0) return [];
  const keep = (sgId: number): boolean => !sgIds.has(sgId);

  const issues: ValidationIssue[] = [];
  const sgChunk = parsedAcdb.getChunk<SubgraphDataChunk>(
    PARSED_CHUNK_TYPES.SUBGRAPH_DATA,
  );
  if (sgChunk) {
    const removedInstanceIds = collectInstanceIds(
      sgChunk.subgraphData.filter(e => !keep(e.subgraphId)),
    );
    sgChunk.subgraphData = sgChunk.subgraphData.filter(e => keep(e.subgraphId));
    for (const entry of sgChunk.subgraphData) {
      issues.push(...removeLinksToInstances(entry, removedInstanceIds));
    }
  }

  const pairChunk = parsedAcdb.getChunk<SubgraphPairDataChunk>(
    PARSED_CHUNK_TYPES.SUBGRAPH_PAIR_DATA,
  );
  if (pairChunk) {
    pairChunk.subgraphPairs = pairChunk.subgraphPairs.filter(
      p => keep(p.sourceSubgraphId) && keep(p.destinationSubgraphId),
    );
  }

  const audioCal = parsedAcdb.getChunk<AudioCalibrationChunk>(
    PARSED_CHUNK_TYPES.AUDIO_CALIBRATION_DATA,
  );
  if (audioCal) {
    audioCal.subgraphLookupEntries = audioCal.subgraphLookupEntries.filter(e =>
      keep(e.subgraphId),
    );
  }

  const voiceCal = parsedAcdb.getChunk<VoiceCalibrationChunk>(
    PARSED_CHUNK_TYPES.VOICE_CALIBRATION_DATA,
  );
  if (voiceCal) {
    voiceCal.subgraphCalTables = voiceCal.subgraphCalTables.filter(e =>
      keep(e.subgraphId),
    );
  }

  const tagData = parsedAcdb.getChunk<TagDataChunk>(
    PARSED_CHUNK_TYPES.TAG_DATA,
  );
  if (tagData) {
    tagData.tagIndexEntries = tagData.tagIndexEntries.filter(e =>
      keep(e.subgraphId),
    );
  }

  const taggedModules = parsedAcdb.getChunk<TaggedModuleMapChunk>(
    PARSED_CHUNK_TYPES.TAGGED_MODULE_MAP,
  );
  if (taggedModules) {
    taggedModules.taggedModuleEntries =
      taggedModules.taggedModuleEntries.filter(e => keep(e.subgraphId));
  }
  return issues;
}

function collectInstanceIds(entries: SubgraphDataEntry[]): Set<number> {
  const instanceIds = new Set<number>();
  for (const entry of entries) {
    for (const info of entry.spfProperties.moduleList?.spfModuleInfos ?? []) {
      for (const module of info.spfModules) instanceIds.add(module.instanceId);
    }
  }
  return instanceIds;
}

/** Remove, in place, a kept subgraph's links whose peer was removed. */
function removeLinksToInstances(
  entry: SubgraphDataEntry,
  instanceIds: Set<number>,
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const sgLabel = `Subgraph ${BinaryUtils.toHexString(entry.subgraphId)}`;

  const dataLinks = entry.spfProperties.dataLinks?.dataLinks ?? [];
  for (let i = dataLinks.length - 1; i >= 0; i--) {
    const link = dataLinks[i];
    if (
      !instanceIds.has(link.sourceInstanceId) &&
      !instanceIds.has(link.destinationInstanceId)
    ) {
      continue;
    }
    dataLinks.splice(i, 1);
    issues.push(
      dataLossWarning(
        'DataLinkToKeylessSubgraphNotImported',
        link.sourceInstanceId,
        `${sgLabel}: data link ${BinaryUtils.toHexString(link.sourceInstanceId)}:${link.sourcePortId} -> ${BinaryUtils.toHexString(link.destinationInstanceId)}:${link.destinationPortId} ends in a subgraph that was not imported`,
      ),
    );
  }

  const controlLinks = entry.spfProperties.controlLinks?.controlLinks ?? [];
  for (let i = controlLinks.length - 1; i >= 0; i--) {
    const link = controlLinks[i];
    if (
      !instanceIds.has(link.peer1InstanceId) &&
      !instanceIds.has(link.peer2InstanceId)
    ) {
      continue;
    }
    controlLinks.splice(i, 1);
    issues.push(
      dataLossWarning(
        'ControlLinkToKeylessSubgraphNotImported',
        link.peer1InstanceId,
        `${sgLabel}: control link ${BinaryUtils.toHexString(link.peer1InstanceId)}:${link.peer1PortId} <-> ${BinaryUtils.toHexString(link.peer2InstanceId)}:${link.peer2PortId} ends in a subgraph that was not imported`,
      ),
    );
  }
  return issues;
}

/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {VoiceCalibrationChunk} from '../../../shared/acdb-chunks/voice-calibration-chunk.js';
import type {
  VoiceSubgraphCalTable,
  VoiceMasterKeyTable,
  VoiceCalKeyTable,
  VoiceCkvDataTable,
  VoiceCalDataObject,
  VoiceCkvLookupTable,
  VoiceCalDefinitionEntry,
} from '../../../shared/acdb-chunks/voice-calibration-chunk.js';
import type {CalibrationDataDownloadModel} from '../../../../ports/persistence/query-services/bulk-read/bulk-read-query-service.js';
import type {DatapoolChunk} from '../../../shared/acdb-chunks/datapool-chunk.js';

type VoiceSubgraphData = CalibrationDataDownloadModel;
type VoiceParamPayload =
  VoiceSubgraphData['keyValueCombinations'][number]['modules'][number]['parameters'][number]['payload'];

interface VoiceComboObject {
  valueIds: number[];
  pairs: Array<{
    moduleInstanceId: number;
    paramId: number;
    payload: VoiceParamPayload;
  }>;
}

interface VoiceKeyGroup {
  keyIds: number[];
  combos: VoiceComboObject[];
}

function compareNumberArrays(a: number[], b: number[]): number {
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    if (a[i] !== b[i]) return a[i] - b[i];
  }
  return a.length - b.length;
}

/**
 * Group a subgraph's key-value combinations into the VCPM_CALDATA layout: one
 * group per key set (ordered by key count, then key ids), one object per value
 * combination (ordered by value ids) holding all modules' pairs (ordered by MIID,
 * then PID). Combinations with equal keys and values, e.g. the SPF and VCPM
 * halves of one source object, merge into one object.
 */
function groupCombosByKeys(sgData: VoiceSubgraphData): VoiceKeyGroup[] {
  const groups = new Map<string, VoiceKeyGroup>();
  const objects = new Map<string, VoiceComboObject>();

  for (const kvCombo of sgData.keyValueCombinations) {
    if (kvCombo.keyIds.length !== kvCombo.valueIds.length) {
      throw new Error(
        `Save: voice subgraph ${hex(sgData.naturalId)} has a combination with ${kvCombo.keyIds.length} keys but ${kvCombo.valueIds.length} values.`,
      );
    }
    const keySig = kvCombo.keyIds.join(',');
    let group = groups.get(keySig);
    if (!group) {
      group = {keyIds: kvCombo.keyIds, combos: []};
      groups.set(keySig, group);
    }
    const comboSig = `${keySig}|${kvCombo.valueIds.join(',')}`;
    let obj = objects.get(comboSig);
    if (!obj) {
      obj = {valueIds: kvCombo.valueIds, pairs: []};
      objects.set(comboSig, obj);
      group.combos.push(obj);
    }
    obj.pairs.push(
      ...kvCombo.modules.flatMap(module =>
        module.parameters.map(p => ({
          moduleInstanceId: module.naturalId,
          paramId: p.naturalId,
          payload: p.payload,
        })),
      ),
    );
  }

  for (const group of groups.values()) {
    group.combos.sort((a, b) => compareNumberArrays(a.valueIds, b.valueIds));
    for (const obj of group.combos) sortAndCheckPairs(sgData.naturalId, obj);
  }

  return [...groups.values()].sort(
    (a, b) =>
      a.keyIds.length - b.keyIds.length ||
      compareNumberArrays(a.keyIds, b.keyIds),
  );
}

/** Order an object's pairs by MIID then PID; a repeated pair means the DB is inconsistent. */
function sortAndCheckPairs(subgraphId: number, obj: VoiceComboObject): void {
  obj.pairs.sort(
    (a, b) => a.moduleInstanceId - b.moduleInstanceId || a.paramId - b.paramId,
  );
  for (let i = 1; i < obj.pairs.length; i++) {
    const prev = obj.pairs[i - 1];
    const cur = obj.pairs[i];
    if (
      prev.moduleInstanceId === cur.moduleInstanceId &&
      prev.paramId === cur.paramId
    ) {
      const values = obj.valueIds.map(v => hex(v)).join(', ');
      throw new Error(
        `Save: voice subgraph ${hex(subgraphId)} values [${values}] has module ${hex(cur.moduleInstanceId)} param ${hex(cur.paramId)} twice.`,
      );
    }
  }
}

function hex(value: number): string {
  return `0x${value.toString(16)}`;
}

/**
 * Input for building voice calibration chunk.
 */
export interface VoiceCalibrationChunkBuildInput {
  voiceCalibrationData: CalibrationDataDownloadModel[];
  datapool: DatapoolChunk;
}

/**
 * Result of voice calibration chunk building.
 */
export interface VoiceCalibrationChunkBuildResult {
  chunk: VoiceCalibrationChunk;
}

/**
 * Builder for voice calibration chunk from database entities.
 * Converts database structure back to chunk structure for serialization.
 *
 * Voice calibration building is sequential because it mutates the shared
 * datapool while assigning optimized calibration data offsets.
 */
export const VoiceCalibrationChunkBuilder = {
  /**
   * Build voice calibration chunk from database entities.
   * This is the worker handler function.
   *
   * @param input - Voice calibration data from database with natural IDs
   * @returns Chunk structure and metadata for DOT entry creation
   */
  buildChunk(
    input: VoiceCalibrationChunkBuildInput,
  ): VoiceCalibrationChunkBuildResult {
    const chunk = new VoiceCalibrationChunk();
    const {datapool} = input;

    for (let sgIdx = 0; sgIdx < input.voiceCalibrationData.length; sgIdx++) {
      const sgData = input.voiceCalibrationData[sgIdx];
      // Build master key table and get offset
      const masterKeyTable: VoiceMasterKeyTable = {
        keyInfos: sgData.masterKeys.map(mk => ({
          voiceKeyId: mk.keyNaturalId,
          isDynamic: mk.isDynamic,
        })),
      };
      const masterKeyOffset = chunk.addMasterKeyTable(masterKeyTable);

      // Build CKV data tables: one per distinct key set, ordered by key count
      // then key ids. Each holds one CalDataObj per value combination, whose
      // DEF lists every module's (SPF and VCPM) MIID/PID pairs ordered by MIID
      // then PID. This is the layout the format's writers use (checked on hawi).
      const voiceCkvDataTables: VoiceCkvDataTable[] = [];

      for (const group of groupCombosByKeys(sgData)) {
        const calKeyTable: VoiceCalKeyTable = {voiceKeyIds: group.keyIds};
        const calKeyOffset = chunk.addCalKeyTable(calKeyTable);

        const calDataObjects: VoiceCalDataObject[] = [];
        for (const combo of group.combos) {
          const ckvLutTable: VoiceCkvLookupTable = {
            numVoiceCalKeyValues: group.keyIds.length,
            voiceCkvLookupEntries: [{voiceCalKeyValues: combo.valueIds}],
          };
          const ckvLutOffset = chunk.addCkvLookupTable(ckvLutTable);

          const defEntry: VoiceCalDefinitionEntry = {
            moduleInstanceParamPairs: combo.pairs.map(p => ({
              moduleInstanceId: p.moduleInstanceId,
              paramId: p.paramId,
            })),
          };
          const defOffset = chunk.addCalDefinitionEntry(defEntry);

          calDataObjects.push({
            offsetVoiceCkvLookupTable: ckvLutOffset,
            offsetVoiceCalDefinitionTable: defOffset,
            numModuleInstanceParamPairs: combo.pairs.length,
            offsetsInGlobalDataPool: combo.pairs.map(p =>
              datapool.addOrReuse(p.payload),
            ),
          });
        }

        voiceCkvDataTables.push({
          voiceCkvDataTableSize: 0, // Will be calculated during serialization
          offsetVoiceCalKeyTable: calKeyOffset,
          dataOffsetTableSize: 0, // Will be calculated during serialization
          calDataObjects,
        });
      }

      // Build subgraph cal table with actual offset
      const sgCalTable: VoiceSubgraphCalTable = {
        subgraphId: sgData.naturalId,
        subgraphCalTableSize: 0, // Will be calculated during serialization
        majorVersion: 1,
        minorVersion: 0,
        offsetVoiceMasterKeyTable: masterKeyOffset,
        voiceCkvDataTables,
      };

      chunk.subgraphCalTables.push(sgCalTable);
    }

    return {chunk};
  },
};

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
  VoiceCkvLookupEntry,
  VoiceCalDefinitionEntry,
} from '../../../shared/acdb-chunks/voice-calibration-chunk.js';
import type {CalibrationDataDownloadModel} from '../../../../ports/persistence/query-services/bulk-read/bulk-read-query-service.js';
import type {DatapoolChunk} from '../../../shared/acdb-chunks/datapool-chunk.js';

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

      // Build CKV data tables: one per distinct key set, holding one cal
      // data object per value combination. Combos arrive sorted by key set,
      // so equal key sets are adjacent.
      const voiceCkvDataTables: VoiceCkvDataTable[] = [];
      let currentKeyHash: string | undefined;
      let currentTable: VoiceCkvDataTable | undefined;

      for (const kvCombo of sgData.keyValueCombinations) {
        const keyHash = kvCombo.keyIds.join(',');
        if (currentTable === undefined || keyHash !== currentKeyHash) {
          const calKeyTable: VoiceCalKeyTable = {
            voiceKeyIds: kvCombo.keyIds,
          };
          currentTable = {
            voiceCkvDataTableSize: 0, // Will be calculated during serialization
            offsetVoiceCalKeyTable: chunk.addCalKeyTable(calKeyTable),
            dataOffsetTableSize: 0, // Will be calculated during serialization
            calDataObjects: [],
          };
          currentKeyHash = keyHash;
          voiceCkvDataTables.push(currentTable);
        }

        const ckvLutEntry: VoiceCkvLookupEntry = {
          voiceCalKeyValues: kvCombo.valueIds,
        };
        const ckvLutTable: VoiceCkvLookupTable = {
          numVoiceCalKeyValues: kvCombo.keyIds.length,
          voiceCkvLookupEntries: [ckvLutEntry],
        };
        const ckvLutOffset = chunk.addCkvLookupTable(ckvLutTable);

        // One DEF for all modules of this combo, in (miid, pid) order
        const params = kvCombo.modules.flatMap(module =>
          module.parameters.map(p => ({moduleInstanceId: module.naturalId, p})),
        );
        const defEntry: VoiceCalDefinitionEntry = {
          moduleInstanceParamPairs: params.map(({moduleInstanceId, p}) => ({
            moduleInstanceId,
            paramId: p.naturalId,
          })),
        };
        const defOffset = chunk.addCalDefinitionEntry(defEntry);

        const calDataObj: VoiceCalDataObject = {
          offsetVoiceCkvLookupTable: ckvLutOffset,
          offsetVoiceCalDefinitionTable: defOffset,
          numModuleInstanceParamPairs: params.length,
          offsetsInGlobalDataPool: params.map(({p}) =>
            datapool.addOrReuse(p.payload),
          ),
        };
        currentTable.calDataObjects.push(calDataObj);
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

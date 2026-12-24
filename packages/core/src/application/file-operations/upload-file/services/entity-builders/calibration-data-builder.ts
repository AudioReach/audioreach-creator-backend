/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {Logger} from '../../../../../shared/types/logger.interface.js';
import type {ParsedAcdb} from '../../models/parsed-acdb.js';
import type {ForeignKeyMapper} from '../foreign-key-mapper.js';
import type {IdGenerationPort} from '../../../../ports/id-generation/id-generation.port.js';
import {KvData} from '../../../../../domain/entities/common/entities/kv-data.js';
import {ModuleParameterData} from '../../../../../domain/entities/common/value-objects/module-parameter-data.js';
import {
  asSystemId,
  asNaturalId,
  type SystemId,
} from '../../../../../shared/types/branded-ids.js';
import type {KeyVectorInput} from '../../../../../domain/entities/usecase-data/usecase/usecase.js';
import type {UiMetadata} from '../../../shared/awsp-serializers/v1/ui-metadata/index.js';
import {parseKeyValueString} from '../../../shared/awsp-serializers/v1/ui-metadata/index.js';
import {PARSED_CHUNK_TYPES} from '../../../shared/constants/chunk-types.js';
import {SPF_VCPM_MODULE_ID} from '../../../../../domain/entities/definitions/spf-ids.js';
import type {
  VoiceCalibrationChunk,
  VoiceSubgraphCalTable,
  VoiceCkvDataTable,
  VoiceCalDataObject,
  VoiceCkvLookupTable,
} from '../../../shared/acdb-chunks/voice-calibration-chunk.js';
import type {AudioCalibrationChunk} from '../../../shared/acdb-chunks/audio-calibration-chunk.js';
import type {DatapoolChunk} from '../../../shared/acdb-chunks/datapool-chunk.js';
import {VcpmInstance} from '../../../../../domain/entities/usecase-data/subgraph/entities/vcpm-module-instance.js';
import type {Subgraph} from '../../../../../domain/entities/usecase-data/subgraph/subgraph.js';

/**
 * Intermediate structure for module-parameter-payload extraction
 */
interface ModuleParameterPayload {
  moduleInstanceId: number;
  parameterId: number;
  payload: Uint8Array;
}

/**
 * Intermediate structure to track KvData with its associated module during building
 */
interface KvDataWithModule {
  kvData: KvData;
  moduleSystemId: number;
}

/** Normalised shape for DEF+DOT data — shared across voice and audio extract paths */
interface CalDefAndOffset {
  pairs: Array<{moduleInstanceId: number; paramId: number}>;
  offsets: number[];
}

/**
 * Builder for creating calibration data (KvData) entities from parsed ACDB chunks.
 * Handles voice SPF calibration, voice VCPM calibration, and audio calibration.
 * Uses ForeignKeyMapper for KeyVector deduplication.
 */
export class CalibrationDataBuilder {
  constructor(
    private readonly idGenerator: IdGenerationPort,
    private readonly logger?: Logger,
  ) {}

  // ────────────────────────────────────────────────────────────────────────────
  // SPF Calibration path (voice + audio → KvData grouped by SPF module)
  // ────────────────────────────────────────────────────────────────────────────

  /**
   * Build calibration data with KeyVector deduplication.
   * Returns KvData entities grouped by module systemId, ready for attachment to SpfModules.
   */
  async buildCalibrationDataByModule(
    parsedAcdb: ParsedAcdb,
    foreignKeyMapper: ForeignKeyMapper,
    fileSystemId: number,
  ): Promise<Map<number, KvData[]>> {
    // Step 1: Build raw KvData with module associations (systemId = 0, no KeyVector systemId yet)
    const rawResult = this.buildCalibrationData(parsedAcdb, foreignKeyMapper);

    // Step 2: Assign systemIds to KeyVectors and KvData entities
    const kvDataWithModules = await this.assignSystemIds(
      rawResult.kvDataWithModules,
      fileSystemId,
    );

    // Step 3: Group KvData by module systemId
    const kvDataByModule = new Map<number, KvData[]>();
    for (const {kvData, moduleSystemId} of kvDataWithModules) {
      const moduleKvData = kvDataByModule.get(moduleSystemId) || [];
      moduleKvData.push(kvData);
      kvDataByModule.set(moduleSystemId, moduleKvData);
    }

    this.logger?.logInfo({
      eventName: 'calibration_data_built',
      description: `Built calibration data: ${kvDataWithModules.length} KvData entries for ${kvDataByModule.size} modules`,
      component: 'CalibrationDataBuilder',
      tag: 'calibration-building',
    });

    return kvDataByModule;
  }

  /**
   * Internal: Build raw calibration data (systemId = 0, keyVectorSystemId = 0)
   */
  private buildCalibrationData(
    parsedAcdb: ParsedAcdb,
    foreignKeyMapper: ForeignKeyMapper,
  ): {
    keyVectorInputs: KeyVectorInput[];
    kvDataWithModules: KvDataWithModule[];
  } {
    const result: {
      keyVectorInputs: KeyVectorInput[];
      kvDataWithModules: KvDataWithModule[];
    } = {
      keyVectorInputs: [],
      kvDataWithModules: [],
    };

    // Process voice calibration if available
    const voiceCalChunk = parsedAcdb.getChunk<VoiceCalibrationChunk>(
      PARSED_CHUNK_TYPES.VOICE_CALIBRATION_DATA,
    );
    if (voiceCalChunk) {
      const voiceResult = this.processVoiceCalibration(
        voiceCalChunk,
        foreignKeyMapper,
        parsedAcdb,
      );
      result.keyVectorInputs.push(...voiceResult.keyVectorInputs);
      result.kvDataWithModules.push(...voiceResult.kvDataWithModules);
    }

    // Process audio calibration if available
    const audioCalChunk = parsedAcdb.getChunk<AudioCalibrationChunk>(
      PARSED_CHUNK_TYPES.AUDIO_CALIBRATION_DATA,
    );
    if (audioCalChunk) {
      const audioResult = this.processAudioCalibration(
        audioCalChunk,
        foreignKeyMapper,
        parsedAcdb,
      );
      result.keyVectorInputs.push(...audioResult.keyVectorInputs);
      result.kvDataWithModules.push(...audioResult.kvDataWithModules);
    }

    return result;
  }

  /**
   * Assign systemIds to KeyVectors and KvData entities.
   * Handles KeyVector deduplication via ForeignKeyMapper.
   * Mutates the KvData objects in place.
   */
  private async assignSystemIds(
    rawKvDataWithModules: KvDataWithModule[],
    fileSystemId: number,
  ): Promise<KvDataWithModule[]> {
    for (const {kvData} of rawKvDataWithModules) {
      // Assign keyVectorSystemId
      kvData.systemId = asSystemId(
        await this.idGenerator.getNextId(fileSystemId),
      );
    }

    return rawKvDataWithModules;
  }

  /**
   * Process a single calibration data object
   */
  private processCalDataObject(
    calDataObj: VoiceCalDataObject,
    keyIds: number[],
    voiceCalChunk: VoiceCalibrationChunk,
    foreignKeyMapper: ForeignKeyMapper,
    parsedAcdb: ParsedAcdb,
  ): {
    keyVectorInput: KeyVectorInput;
    kvDataWithModules: KvDataWithModule[];
  } | null {
    // Get cached CKV LUT table
    const ckvLutTbl = voiceCalChunk.getCkvLookupTable(
      calDataObj.offsetVoiceCkvLookupTable,
    );
    if (!ckvLutTbl) {
      throw new Error(
        `CKV LUT table not found for offset ${calDataObj.offsetVoiceCkvLookupTable}`,
      );
    }

    // Get cached DEF entry
    const defEntry = voiceCalChunk.getCalDefinitionEntry(
      calDataObj.offsetVoiceCalDefinitionTable,
    );
    if (!defEntry) {
      throw new Error(
        `DEF entry not found for offset ${calDataObj.offsetVoiceCalDefinitionTable}`,
      );
    }

    // Datapool offsets are per object. Objects can share a DEF entry, so the
    // DEF offset cannot key them.

    // Resolve value system IDs from CKV LUT entries
    const valueSystemIds = this.resolveValueSystemIdsFromCKVLUT(
      ckvLutTbl,
      keyIds,
      foreignKeyMapper,
    );

    const keyVectorInput: KeyVectorInput = {valueSystemIds};

    const moduleParamPayloads = this.extractModuleParameterPayloads(
      {
        pairs: defEntry.moduleInstanceParamPairs,
        offsets: calDataObj.offsetsInGlobalDataPool,
      },
      parsedAcdb,
    );

    // Create KvData entities
    const kvDataWithModules = this.createKvDataFromPayloads(
      moduleParamPayloads,
      keyVectorInput,
      foreignKeyMapper,
    );

    return {keyVectorInput, kvDataWithModules};
  }

  /**
   * Process a voice CKV data table
   */
  private processVoiceCkvDataTable(
    ckvDataTbl: VoiceCkvDataTable,
    voiceCalChunk: VoiceCalibrationChunk,
    foreignKeyMapper: ForeignKeyMapper,
    parsedAcdb: ParsedAcdb,
  ): {
    keyVectorInputs: KeyVectorInput[];
    kvDataWithModules: KvDataWithModule[];
  } {
    const keyVectorInputs: KeyVectorInput[] = [];
    const kvDataWithModules: KvDataWithModule[] = [];

    // Get cached calibration key table
    const calKeyTbl = voiceCalChunk.getCalKeyTable(
      ckvDataTbl.offsetVoiceCalKeyTable,
    );
    if (!calKeyTbl) {
      throw new Error(
        `Calibration key table not found for offset ${ckvDataTbl.offsetVoiceCalKeyTable}`,
      );
    }

    // Extract key IDs from calibration key table
    const keyIds = calKeyTbl.voiceKeyIds;

    // Process each calibration data object
    for (const calDataObj of ckvDataTbl.calDataObjects) {
      try {
        const result = this.processCalDataObject(
          calDataObj,
          keyIds,
          voiceCalChunk,
          foreignKeyMapper,
          parsedAcdb,
        );
        if (result) {
          keyVectorInputs.push(result.keyVectorInput);
          kvDataWithModules.push(...result.kvDataWithModules);
        }
      } catch (error) {
        const errorMessage =
          error instanceof Error ? error.message : 'Unknown error';
        throw new Error(
          `Failed to process calibration data object: ${errorMessage}`,
          {cause: error},
        );
      }
    }

    return {keyVectorInputs, kvDataWithModules};
  }

  /**
   * Process a subgraph calibration table
   */
  private processSubgraphCalTable(
    sgCalTbl: VoiceSubgraphCalTable,
    voiceCalChunk: VoiceCalibrationChunk,
    foreignKeyMapper: ForeignKeyMapper,
    parsedAcdb: ParsedAcdb,
  ): {
    keyVectorInputs: KeyVectorInput[];
    kvDataWithModules: KvDataWithModule[];
  } {
    const keyVectorInputs: KeyVectorInput[] = [];
    const kvDataWithModules: KvDataWithModule[] = [];

    // Process each CKV data table
    for (const ckvDataTbl of sgCalTbl.voiceCkvDataTables) {
      try {
        const result = this.processVoiceCkvDataTable(
          ckvDataTbl,
          voiceCalChunk,
          foreignKeyMapper,
          parsedAcdb,
        );
        keyVectorInputs.push(...result.keyVectorInputs);
        kvDataWithModules.push(...result.kvDataWithModules);
      } catch (error) {
        const errorMessage =
          error instanceof Error ? error.message : 'Unknown error';
        throw new Error(
          `Failed to process voice CKV data table: ${errorMessage}`,
          {cause: error},
        );
      }
    }

    return {keyVectorInputs, kvDataWithModules};
  }

  /**
   * Process voice calibration data (VCPM_CALDATA chunk)
   */
  private processVoiceCalibration(
    voiceCalChunk: VoiceCalibrationChunk,
    foreignKeyMapper: ForeignKeyMapper,
    parsedAcdb: ParsedAcdb,
  ): {
    keyVectorInputs: KeyVectorInput[];
    kvDataWithModules: KvDataWithModule[];
  } {
    const keyVectorInputs: KeyVectorInput[] = [];
    const kvDataWithModules: KvDataWithModule[] = [];

    // Process each subgraph calibration table
    for (const sgCalTbl of voiceCalChunk.subgraphCalTables) {
      try {
        const result = this.processSubgraphCalTable(
          sgCalTbl,
          voiceCalChunk,
          foreignKeyMapper,
          parsedAcdb,
        );
        keyVectorInputs.push(...result.keyVectorInputs);
        kvDataWithModules.push(...result.kvDataWithModules);
      } catch (error) {
        const errorMessage =
          error instanceof Error ? error.message : 'Unknown error';
        throw new Error(
          `Failed to process voice calibration for subgraph ${sgCalTbl.subgraphId}: ${errorMessage}`,
          {cause: error},
        );
      }
    }

    return {keyVectorInputs, kvDataWithModules};
  }

  /**
   * Resolve the key vector of a voice SPF cal data object. It builds one key
   * vector, so its CKV LUT must hold exactly one entry.
   */
  private resolveValueSystemIdsFromCKVLUT(
    ckvLutTbl: VoiceCkvLookupTable,
    keyIds: number[],
    foreignKeyMapper: ForeignKeyMapper,
  ): number[] {
    const entries = ckvLutTbl.voiceCkvLookupEntries;
    if (entries.length !== 1) {
      throw new Error(
        `Voice CKV LUT has ${entries.length} entries; a voice SPF cal data object needs exactly 1`,
      );
    }
    return this.resolveKeyValuePairs(
      keyIds,
      entries[0].voiceCalKeyValues,
      foreignKeyMapper,
    );
  }

  /**
   * Extract module-parameter-payloads from a normalised DEF+DOT pair.
   * Shared by the voice-SPF and audio-SPF paths.
   * Skips VCPM_CFG_INSTANCE_ID entries (no-op for audio — that ID never appears).
   */
  private extractModuleParameterPayloads(
    defAndOffset: CalDefAndOffset,
    parsedAcdb: ParsedAcdb,
  ): ModuleParameterPayload[] {
    const payloads: ModuleParameterPayload[] = [];

    const datapoolChunk = parsedAcdb.getChunk<DatapoolChunk>(
      PARSED_CHUNK_TYPES.DATAPOOL,
    );
    if (!datapoolChunk) {
      throw new Error('Datapool chunk not found for calibration');
    }

    if (defAndOffset.pairs.length !== defAndOffset.offsets.length) {
      throw new Error(
        `DEF and DOT entry count mismatch: ${defAndOffset.pairs.length} vs ${defAndOffset.offsets.length}`,
      );
    }

    for (let i = 0; i < defAndOffset.pairs.length; i++) {
      const {moduleInstanceId, paramId} = defAndOffset.pairs[i];
      const dataOffset = defAndOffset.offsets[i];

      if (moduleInstanceId === SPF_VCPM_MODULE_ID) {
        continue;
      }

      const payload = this.extractPayloadFromDatapool(
        datapoolChunk,
        dataOffset,
      );
      if (payload) {
        payloads.push({moduleInstanceId, parameterId: paramId, payload});
      }
    }

    return payloads;
  }

  // ─── audio SPF traversal ────────────────────────────────────────────────────

  /**
   * Process audio calibration data (CALIBRATION_SUBGRAPH_LUT chunk)
   */
  private processAudioCalibration(
    audioCalChunk: AudioCalibrationChunk,
    foreignKeyMapper: ForeignKeyMapper,
    parsedAcdb: ParsedAcdb,
  ): {
    keyVectorInputs: KeyVectorInput[];
    kvDataWithModules: KvDataWithModule[];
  } {
    const keyVectorInputs: KeyVectorInput[] = [];
    const kvDataWithModules: KvDataWithModule[] = [];

    // Process each subgraph LUT entry
    for (const sgLutEntry of audioCalChunk.subgraphLookupEntries) {
      try {
        const result = this.processSubgraphCalKeyTableEntries(
          sgLutEntry.calKeyTableEntries,
          audioCalChunk,
          foreignKeyMapper,
          parsedAcdb,
        );
        keyVectorInputs.push(...result.keyVectorInputs);
        kvDataWithModules.push(...result.kvDataWithModules);
      } catch (error) {
        const errorMessage =
          error instanceof Error ? error.message : 'Unknown error';
        throw new Error(
          `Failed to process audio calibration for subgraph ${sgLutEntry.subgraphId}: ${errorMessage}`,
          {cause: error},
        );
      }
    }

    return {keyVectorInputs, kvDataWithModules};
  }

  /**
   * Process calibration key table entries for a subgraph
   */
  private processSubgraphCalKeyTableEntries(
    calKeyTableEntries: Array<{
      offsetCalKeyTable: number;
      offsetCalLookupTable: number;
    }>,
    audioCalChunk: AudioCalibrationChunk,
    foreignKeyMapper: ForeignKeyMapper,
    parsedAcdb: ParsedAcdb,
  ): {
    keyVectorInputs: KeyVectorInput[];
    kvDataWithModules: KvDataWithModule[];
  } {
    const keyVectorInputs: KeyVectorInput[] = [];
    const kvDataWithModules: KvDataWithModule[] = [];

    for (const calKeyTableEntry of calKeyTableEntries) {
      // Get cached key table
      const keyIds = audioCalChunk.getCalKeyTable(
        calKeyTableEntry.offsetCalKeyTable,
      );
      if (!keyIds) {
        throw new Error(
          `Key table not found for offset ${calKeyTableEntry.offsetCalKeyTable}`,
        );
      }

      // Get cached CKV LUT table
      const ckvLutTbl = audioCalChunk.getCkvLookupTable(
        calKeyTableEntry.offsetCalLookupTable,
      );
      if (!ckvLutTbl) {
        throw new Error(
          `CKV LUT table not found for offset ${calKeyTableEntry.offsetCalLookupTable}`,
        );
      }

      // Process each CKV LUT entry
      const result = this.processCkvLookupEntries(
        ckvLutTbl.ckvLookupEntries,
        keyIds,
        audioCalChunk,
        foreignKeyMapper,
        parsedAcdb,
      );
      keyVectorInputs.push(...result.keyVectorInputs);
      kvDataWithModules.push(...result.kvDataWithModules);
    }

    return {keyVectorInputs, kvDataWithModules};
  }

  /**
   * Process CKV LUT entries
   */
  private processCkvLookupEntries(
    ckvLookupEntries: Array<{
      calKeyValues: number[];
      offsetCalDefinition: number;
      offsetCalDataOffset: number;
      offsetDOT2: number;
    }>,
    keyIds: number[],
    audioCalChunk: AudioCalibrationChunk,
    foreignKeyMapper: ForeignKeyMapper,
    parsedAcdb: ParsedAcdb,
  ): {
    keyVectorInputs: KeyVectorInput[];
    kvDataWithModules: KvDataWithModule[];
  } {
    const keyVectorInputs: KeyVectorInput[] = [];
    const kvDataWithModules: KvDataWithModule[] = [];

    for (const ckvEntry of ckvLookupEntries) {
      // Resolve value system IDs from key IDs and cal key values
      const valueSystemIds = this.resolveKeyValuePairs(
        keyIds,
        ckvEntry.calKeyValues,
        foreignKeyMapper,
      );

      const keyVectorInput: KeyVectorInput = {valueSystemIds};
      keyVectorInputs.push(keyVectorInput);

      // Get cached DEF and DOT entries
      const defEntry = audioCalChunk.getCalDefinitionEntry(
        ckvEntry.offsetCalDefinition,
      );
      const dotEntry = audioCalChunk.getCalDataOffsetEntry(
        ckvEntry.offsetCalDataOffset,
      );

      if (!defEntry || !dotEntry) {
        throw new Error(
          `Missing DEF or DOT entry for offsets: DEF=${ckvEntry.offsetCalDefinition}, DOT=${ckvEntry.offsetCalDataOffset}`,
        );
      }

      const moduleParamPayloads = this.extractModuleParameterPayloads(
        {
          pairs: defEntry.calIdEntries,
          offsets: dotEntry.calDataOffsets,
        },
        parsedAcdb,
      );

      // Create KvData entities
      const entryKvDataWithModules = this.createKvDataFromPayloads(
        moduleParamPayloads,
        keyVectorInput,
        foreignKeyMapper,
      );
      kvDataWithModules.push(...entryKvDataWithModules);
    }

    return {keyVectorInputs, kvDataWithModules};
  }

  // ────────────────────────────────────────────────────────────────────────────
  // VCPM Calibration path (voice → VcpmInstance attached to Subgraph)
  // ────────────────────────────────────────────────────────────────────────────

  /**
   * Builds VcpmInstance entities from the VCPM_CALDATA chunk and attaches them
   * to the matching Subgraph entities by subgraphNaturalId.
   */
  async attachVcpmDataToSubgraphs(
    parsedAcdb: ParsedAcdb,
    foreignKeyMapper: ForeignKeyMapper,
    subgraphs: Subgraph[],
    fileSystemId: number,
  ): Promise<void> {
    const voiceCalChunk = parsedAcdb.getChunk<VoiceCalibrationChunk>(
      PARSED_CHUNK_TYPES.VOICE_CALIBRATION_DATA,
    );

    if (!voiceCalChunk || voiceCalChunk.subgraphCalTables.length === 0) {
      return;
    }

    const datapoolChunk = parsedAcdb.getChunk<DatapoolChunk>(
      PARSED_CHUNK_TYPES.DATAPOOL,
    );

    if (!datapoolChunk) {
      throw new Error('Datapool chunk not found');
    }

    const vcpmDefinitionSystemId =
      foreignKeyMapper.getVcpmModuleDefinitionSystemId(
        asNaturalId(voiceCalChunk.voiceModuleInstanceId),
      );

    if (vcpmDefinitionSystemId === undefined) {
      throw new Error(
        `VCPM module definition not found for voiceModuleInstanceNaturalId=${voiceCalChunk.voiceModuleInstanceId}`,
      );
    }

    const subgraphByNaturalId = new Map(subgraphs.map(s => [s.naturalId, s]));

    for (const sgCalTbl of voiceCalChunk.subgraphCalTables) {
      const subgraph = subgraphByNaturalId.get(sgCalTbl.subgraphId);
      if (!subgraph) {
        throw new Error(
          `Subgraph not found for subgraphNaturalId=${sgCalTbl.subgraphId}`,
        );
      }

      try {
        const vcpmInstance = await this.buildVcpmInstance(
          sgCalTbl,
          subgraph.systemId,
          vcpmDefinitionSystemId,
          voiceCalChunk,
          datapoolChunk,
          foreignKeyMapper,
          fileSystemId,
        );
        subgraph.setVcpmDataInstance(vcpmInstance);
      } catch (error) {
        throw new Error(
          `Failed to build VCPM instance for subgraphNaturalId=${sgCalTbl.subgraphId}: ${error instanceof Error ? error.message : 'Unknown error'}`,
          {cause: error},
        );
      }
    }

    this.logger?.logInfo({
      eventName: 'vcpm_data_attached',
      description: `Attached VCPM data to ${subgraphs.filter(s => s.vcpmDataInstance !== null).length} subgraphs`,
      component: 'CalibrationDataBuilder',
      tag: 'vcpm-building',
    });
  }

  private async buildVcpmInstance(
    sgCalTbl: VoiceSubgraphCalTable,
    subgraphSystemId: number,
    vcpmDefinitionSystemId: number,
    voiceCalChunk: VoiceCalibrationChunk,
    datapoolChunk: DatapoolChunk,
    foreignKeyMapper: ForeignKeyMapper,
    fileSystemId: number,
  ): Promise<VcpmInstance> {
    const instanceSystemId = await this.idGenerator.getNextId(fileSystemId);

    const vcpmInstance = new VcpmInstance({
      systemId: instanceSystemId,
      subgraphSystemId,
      vcpmModuleDefinitionSystemId: vcpmDefinitionSystemId,
    });

    const sgLabel = `VCPM SG 0x${sgCalTbl.subgraphId.toString(16)}`;
    if (!voiceCalChunk.getMasterKeyTable(sgCalTbl.offsetVoiceMasterKeyTable)) {
      throw new Error(
        `${sgLabel}: no master key table at offset 0x${sgCalTbl.offsetVoiceMasterKeyTable.toString(16)}`,
      );
    }

    for (const ckvDataTbl of sgCalTbl.voiceCkvDataTables) {
      await this.processVcpmCkvDataTable(
        ckvDataTbl,
        sgLabel,
        voiceCalChunk,
        datapoolChunk,
        vcpmInstance,
        vcpmDefinitionSystemId,
        foreignKeyMapper,
        fileSystemId,
      );
    }

    return vcpmInstance;
  }

  private async processVcpmCkvDataTable(
    ckvDataTbl: VoiceCkvDataTable,
    sgLabel: string,
    voiceCalChunk: VoiceCalibrationChunk,
    datapoolChunk: DatapoolChunk,
    vcpmInstance: VcpmInstance,
    vcpmDefinitionSystemId: number,
    foreignKeyMapper: ForeignKeyMapper,
    fileSystemId: number,
  ): Promise<void> {
    const calKeyTbl = voiceCalChunk.getCalKeyTable(
      ckvDataTbl.offsetVoiceCalKeyTable,
    );
    if (!calKeyTbl) {
      throw new Error(
        `${sgLabel}: no cal key table at offset 0x${ckvDataTbl.offsetVoiceCalKeyTable.toString(16)}`,
      );
    }

    // CKV LUT values pair with this table's cal keys, not the SG master keys.
    const calKeyIds = calKeyTbl.voiceKeyIds;

    for (const calDataObj of ckvDataTbl.calDataObjects) {
      try {
        await this.processVcpmCalDataObject(
          calDataObj,
          calKeyIds,
          voiceCalChunk,
          datapoolChunk,
          vcpmInstance,
          vcpmDefinitionSystemId,
          foreignKeyMapper,
          fileSystemId,
        );
      } catch (error) {
        throw new Error(
          `Failed to process VCPM cal data object: ${error instanceof Error ? error.message : 'Unknown error'}`,
          {cause: error},
        );
      }
    }
  }

  private async processVcpmCalDataObject(
    calDataObj: VoiceCalDataObject,
    calKeyIds: number[],
    voiceCalChunk: VoiceCalibrationChunk,
    datapoolChunk: DatapoolChunk,
    vcpmInstance: VcpmInstance,
    vcpmDefinitionSystemId: number,
    foreignKeyMapper: ForeignKeyMapper,
    fileSystemId: number,
  ): Promise<void> {
    const ckvLutTbl = voiceCalChunk.getCkvLookupTable(
      calDataObj.offsetVoiceCkvLookupTable,
    );
    const defEntry = voiceCalChunk.getCalDefinitionEntry(
      calDataObj.offsetVoiceCalDefinitionTable,
    );
    // Datapool offsets are per object (objects can share a DEF entry).
    const dotEntry = {
      offsetsInGlobalDataPool: calDataObj.offsetsInGlobalDataPool,
    };

    const objLabel = `cal data object (LUT 0x${calDataObj.offsetVoiceCkvLookupTable.toString(16)}, DEF 0x${calDataObj.offsetVoiceCalDefinitionTable.toString(16)})`;
    if (!ckvLutTbl || !defEntry) {
      throw new Error(
        `${objLabel}: missing ${[!ckvLutTbl && 'CKV LUT', !defEntry && 'DEF entry'].filter(Boolean).join(', ')}`,
      );
    }

    if (
      defEntry.moduleInstanceParamPairs.length !==
      dotEntry.offsetsInGlobalDataPool.length
    ) {
      throw new Error(
        `${objLabel}: DEF has ${defEntry.moduleInstanceParamPairs.length} module/param pairs but DOT has ${dotEntry.offsetsInGlobalDataPool.length} offsets`,
      );
    }

    // Resolve parameter payloads once — shared by all CKV entries for this CalDataObj
    const paramPayloads = this.resolveVcpmParamPayloads(
      defEntry,
      dotEntry,
      datapoolChunk,
      vcpmDefinitionSystemId,
      foreignKeyMapper,
    );

    if (paramPayloads.length === 0) return;

    // One KvData per CKV LUT entry (each entry has its own key-value combination)
    for (const ckvEntry of ckvLutTbl.voiceCkvLookupEntries) {
      if (ckvEntry.voiceCalKeyValues.length !== calKeyIds.length) {
        throw new Error(
          `${objLabel}: CKV LUT entry has ${ckvEntry.voiceCalKeyValues.length} values but the cal key table has ${calKeyIds.length} keys`,
        );
      }
      const valueDefinitionSystemIds = this.resolveKeyValuePairs(
        calKeyIds,
        ckvEntry.voiceCalKeyValues,
        foreignKeyMapper,
      );

      const kvDataSystemId = await this.idGenerator.getNextId(fileSystemId);
      const kvData = new KvData({
        systemId: kvDataSystemId,
        valueDefinitionSystemIds,
        uiPersistence: null,
      });

      for (const {paramSystemId, payload} of paramPayloads) {
        kvData.addParameterPayload(
          new ModuleParameterData(paramSystemId, payload),
        );
      }

      vcpmInstance.addCkv(kvData);
    }
  }

  private resolveVcpmParamPayloads(
    defEntry: {
      moduleInstanceParamPairs: Array<{
        moduleInstanceId: number;
        paramId: number;
      }>;
    },
    dotEntry: {offsetsInGlobalDataPool: number[]},
    datapoolChunk: DatapoolChunk,
    vcpmDefinitionSystemId: number,
    foreignKeyMapper: ForeignKeyMapper,
  ): Array<{paramSystemId: SystemId; payload: Uint8Array}> {
    const results: Array<{paramSystemId: SystemId; payload: Uint8Array}> = [];

    for (const [
      i,
      {moduleInstanceId, paramId},
    ] of defEntry.moduleInstanceParamPairs.entries()) {
      const dataOffset = dotEntry.offsetsInGlobalDataPool[i];

      if (moduleInstanceId !== SPF_VCPM_MODULE_ID) {
        continue;
      }

      const paramSystemId = foreignKeyMapper.getVcpmParamDefinitionSystemId(
        asSystemId(vcpmDefinitionSystemId),
        asNaturalId(paramId),
      );

      if (paramSystemId === undefined) {
        throw new Error(
          `VCPM param definition not found for paramId=${paramId}`,
        );
      }

      const payload = datapoolChunk.getDataAtOffset(dataOffset);
      if (!payload) {
        throw new Error(
          `VCPM paramId=0x${paramId.toString(16)}: no datapool entry at offset 0x${dataOffset.toString(16)}`,
        );
      }

      results.push({paramSystemId, payload});
    }

    return results;
  }

  // ────────────────────────────────────────────────────────────────────────────
  // Shared helpers
  // ────────────────────────────────────────────────────────────────────────────

  private extractPayloadFromDatapool(
    datapoolChunk: DatapoolChunk,
    dataOffset: number,
  ): Uint8Array | null {
    const data = datapoolChunk.getDataAtOffset(dataOffset);
    if (!data) {
      throw new Error(`No data found at datapool offset ${dataOffset}`);
    }
    return data;
  }

  /**
   * Resolve key IDs and value IDs to value system IDs. Keys and values pair
   * by index, so the lists must be the same length and every pair must exist.
   */
  private resolveKeyValuePairs(
    keyIds: number[],
    valueIds: number[],
    foreignKeyMapper: ForeignKeyMapper,
  ): number[] {
    if (keyIds.length !== valueIds.length) {
      throw new Error(
        `Key vector has ${keyIds.length} keys [${keyIds.map(k => '0x' + k.toString(16)).join(', ')}] but ${valueIds.length} values [${valueIds.map(v => '0x' + v.toString(16)).join(', ')}]`,
      );
    }

    return keyIds.map((keyId, i) => {
      const valueSystemId = foreignKeyMapper.getValueSystemId(
        asNaturalId(keyId),
        asNaturalId(valueIds[i]),
      );
      if (valueSystemId === undefined) {
        throw new Error(
          `Key 0x${keyId.toString(16)} has no value 0x${valueIds[i].toString(16)} in the workspace key definitions`,
        );
      }
      return valueSystemId;
    });
  }

  /**
   * Create KvData entities from module-parameter-payloads
   */
  private createKvDataFromPayloads(
    payloads: ModuleParameterPayload[],
    keyVectorInput: KeyVectorInput,
    foreignKeyMapper: ForeignKeyMapper,
  ): KvDataWithModule[] {
    const kvDataWithModules: KvDataWithModule[] = [];
    const payloadsByModule = this.groupPayloadsByModule(payloads);

    // Create KvData for each module
    for (const [moduleInstanceId, modulePayloads] of payloadsByModule) {
      const kvDataWithModule = this.createKvDataForModule(
        moduleInstanceId,
        modulePayloads,
        keyVectorInput,
        foreignKeyMapper,
      );
      if (kvDataWithModule) {
        kvDataWithModules.push(kvDataWithModule);
      }
    }

    return kvDataWithModules;
  }

  /**
   * Group payloads by module instance ID
   */
  private groupPayloadsByModule(
    payloads: ModuleParameterPayload[],
  ): Map<number, ModuleParameterPayload[]> {
    const payloadsByModule = new Map<number, ModuleParameterPayload[]>();
    for (const payload of payloads) {
      // Skip APM config and VCPM module housekeeping entries
      if (payload.moduleInstanceId === SPF_VCPM_MODULE_ID) {
        continue;
      }

      if (!payloadsByModule.has(payload.moduleInstanceId)) {
        payloadsByModule.set(payload.moduleInstanceId, []);
      }
      payloadsByModule.get(payload.moduleInstanceId)!.push(payload);
    }
    return payloadsByModule;
  }

  /**
   * Create KvData for a single module
   */
  private createKvDataForModule(
    moduleInstanceId: number,
    modulePayloads: ModuleParameterPayload[],
    keyVectorInput: KeyVectorInput,
    foreignKeyMapper: ForeignKeyMapper,
  ): KvDataWithModule | null {
    const moduleSystemId = foreignKeyMapper.getSpfModuleSystemId(
      asNaturalId(moduleInstanceId),
    );
    if (!moduleSystemId) {
      throw new Error(
        `Failed to resolve module system ID for instance ${moduleInstanceId}`,
      );
    }

    // Create KvData entity (systemId will be assigned later)
    const kvData = new KvData({
      systemId: asSystemId(0), // Will be assigned later
      valueDefinitionSystemIds: keyVectorInput.valueSystemIds,
      uiPersistence: null, // Empty for now
    });

    // Add parameter payloads as ModuleParameterData
    this.addParameterPayloadsToKvData(
      kvData,
      modulePayloads,
      moduleInstanceId,
      moduleSystemId,
      foreignKeyMapper,
    );

    return {kvData, moduleSystemId};
  }

  /**
   * Add parameter payloads to KvData entity
   */
  private addParameterPayloadsToKvData(
    kvData: KvData,
    modulePayloads: ModuleParameterPayload[],
    moduleInstanceId: number,
    moduleSystemId: number,
    foreignKeyMapper: ForeignKeyMapper,
  ): void {
    for (const payload of modulePayloads) {
      const moduleDefinitionSystemId =
        foreignKeyMapper.getModuleDefinitionSystemIdFromInstance(
          asSystemId(moduleSystemId),
        );

      if (!moduleDefinitionSystemId) {
        throw new Error(
          `Failed to resolve module definition system ID for instance ${moduleInstanceId} (systemId: ${moduleSystemId})`,
        );
      }

      const parameterSystemId = foreignKeyMapper.getParamDefinitionSystemId(
        moduleDefinitionSystemId,
        asNaturalId(payload.parameterId),
      );

      if (parameterSystemId === undefined) {
        throw new Error(
          `Failed to resolve parameter system ID for param ${payload.parameterId} in module definition ${moduleDefinitionSystemId}`,
        );
      }

      const moduleParamData = new ModuleParameterData(
        parameterSystemId,
        payload.payload,
      );
      kvData.addParameterPayload(moduleParamData);
    }
  }

  applyUiMetadataToCkvs(
    ckvList: KvData[],
    instanceId: number,
    uiMetadata: UiMetadata,
    foreignKeyMapper: ForeignKeyMapper,
  ): void {
    const moduleEntry = uiMetadata.modules.find(
      m => m.instanceId === instanceId,
    );
    if (!moduleEntry || moduleEntry.calViewUiPersistences.length === 0) return;

    const payloadByUuid = new Map<string, Uint8Array>(
      uiMetadata.payloadMap.map(p => [
        p.id,
        Uint8Array.from(Buffer.from(p.data, 'base64')),
      ]),
    );

    for (const persistence of moduleEntry.calViewUiPersistences) {
      const payload = persistence.payloadId
        ? payloadByUuid.get(persistence.payloadId)
        : undefined;
      if (persistence.payloadId && !payload) {
        throw new Error(
          `payloadId ${persistence.payloadId} not found in payloadMap for module 0x${instanceId.toString(16)}`,
        );
      }

      let targetValueSystemIds: number[];
      if (persistence.calKeyValue) {
        const pairs = parseKeyValueString(persistence.calKeyValue);
        targetValueSystemIds = pairs
          .map(({keyId, valueId}) => {
            const id = foreignKeyMapper.getValueSystemId(
              asNaturalId(keyId),
              asNaturalId(valueId),
            );
            if (id === undefined) {
              throw new Error(
                `Module 0x${instanceId.toString(16)} cal view persistence calKeyValue=${persistence.calKeyValue}: key 0x${keyId.toString(16)} has no value 0x${valueId.toString(16)}`,
              );
            }
            return id;
          })
          .sort((a, b) => a - b);
      } else {
        targetValueSystemIds = [];
      }

      const match = ckvList.find(ckv => {
        const sorted = [...ckv.valueDefinitionSystemIds].sort((a, b) => a - b);
        if (sorted.length !== targetValueSystemIds.length) return false;
        return sorted.every((v, i) => v === targetValueSystemIds[i]);
      });

      if (!match) {
        throw new Error(
          `No CKV of module 0x${instanceId.toString(16)} matches its cal view persistence payloadId=${persistence.payloadId} calKeyValue=${persistence.calKeyValue ?? '(zero-CKV)'}`,
        );
      }
      match.uiPersistence = payload ?? null;
      match.uiPersistencePayloadId = payload
        ? persistence.payloadId
        : undefined;
    }
  }
}

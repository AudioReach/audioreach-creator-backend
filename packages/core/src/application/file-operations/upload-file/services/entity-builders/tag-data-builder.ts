/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {Logger} from '../../../../../shared/types/logger.interface.js';
import type {ParsedAcdb} from '../../models/parsed-acdb.js';
import type {ForeignKeyMapper} from '../foreign-key-mapper.js';
import type {IdGenerationPort} from '../../../../ports/id-generation/id-generation.port.js';
import type {AwspTagDefinition} from '../../../shared/awsp-serializers/v1/definitions/index.js';
import {KvData} from '../../../../../domain/entities/common/entities/kv-data.js';
import {TagData} from '../../../../../domain/entities/usecase-data/module/entities/spf-module-tag-data.js';
import {ModuleParameterData} from '../../../../../domain/entities/common/value-objects/module-parameter-data.js';
import {
  asSystemId,
  asNaturalId,
  type NaturalId,
  type SystemId,
} from '../../../../../shared/types/branded-ids.js';
import {PARSED_CHUNK_TYPES} from '../../../shared/constants/chunk-types.js';
import type {
  TagDataChunk,
  TagIndexEntry,
  TagKeyVectorEntry,
} from '../../../shared/acdb-chunks/tag-data-chunk.js';
import type {DatapoolChunk} from '../../../shared/acdb-chunks/datapool-chunk.js';
import type {SubgraphDataChunk} from '../../../shared/acdb-chunks/subgraph-data-chunk.js';
import type {DecodedVcpmConfig} from '../../../shared/acdb-chunks/spf-properties/vcpm-config-property.js';
import {
  TaggedModuleMapChunk,
  type TaggedModuleEntry,
} from '../../../shared/acdb-chunks/tagged-module-map-chunk.js';

/**
 * Builder for creating TagData entities from parsed tag data chunks.
 * Follows the same pattern as CalibrationDataBuilder.
 */
export class TagDataBuilder {
  constructor(
    private readonly idGenerator: IdGenerationPort,
    private readonly logger?: Logger,
  ) {}

  /**
   * Build TagData entities grouped by module system ID.
   * Returns Map<moduleSystemId, TagData[]>
   */
  async buildTagDataByModule(
    parsedAcdb: ParsedAcdb,
    foreignKeyMapper: ForeignKeyMapper,
    fileSystemId: number,
    awspTagDefinitions: AwspTagDefinition[],
    instanceToDefinitionMap: Map<NaturalId, SystemId>,
  ): Promise<Map<number, TagData[]>> {
    const tagDataChunk = parsedAcdb.getChunk<TagDataChunk>(
      PARSED_CHUNK_TYPES.TAG_DATA,
    );
    if (!tagDataChunk) {
      return new Map();
    }

    // Validate AWSP tag definitions are provided
    if (!awspTagDefinitions || awspTagDefinitions.length === 0) {
      throw new Error(
        'The ACDB has tag data but the AWSP has no tag definitions to resolve its key values',
      );
    }

    const datapoolChunk = parsedAcdb.getChunk<DatapoolChunk>(
      PARSED_CHUNK_TYPES.DATAPOOL,
    );
    if (!datapoolChunk) {
      throw new Error(
        'Datapool chunk not found; cannot read tag data payloads',
      );
    }

    const tagDataByModule = new Map<number, TagData[]>();

    // Process each tag index entry
    for (const tagIndexEntry of tagDataChunk.tagIndexEntries) {
      try {
        const result = await this.processTagDataForOneEntry(
          tagIndexEntry,
          tagDataChunk,
          foreignKeyMapper,
          fileSystemId,
          datapoolChunk,
          awspTagDefinitions,
          instanceToDefinitionMap,
        );

        // Merge results into tagDataByModule
        for (const [moduleSystemId, tagDataList] of result.entries()) {
          const existing = tagDataByModule.get(moduleSystemId) || [];
          existing.push(...tagDataList);
          tagDataByModule.set(moduleSystemId, existing);
        }
      } catch (error) {
        throw new Error(
          `Failed to process tag data for subgraph ${tagIndexEntry.subgraphId}, tag ${tagIndexEntry.tagId}: ${error instanceof Error ? error.message : 'Unknown error'}`,
          {cause: error},
        );
      }
    }

    this.logger?.logInfo({
      eventName: 'tag_data_built',
      description: `Built tag data for ${tagDataByModule.size} modules`,
      component: 'TagDataBuilder',
      tag: 'tag-data-building',
    });

    return tagDataByModule;
  }

  /**
   * Process tag data for a single subgraph-tag combination
   */
  private async processTagDataForOneEntry(
    tagIndexEntry: TagIndexEntry,
    tagDataChunk: TagDataChunk,
    foreignKeyMapper: ForeignKeyMapper,
    fileSystemId: number,
    datapoolChunk: DatapoolChunk,
    awspTagDefinitions: AwspTagDefinition[],
    instanceToDefinitionMap: Map<NaturalId, SystemId>,
  ): Promise<Map<number, TagData[]>> {
    const tagDataByModule = new Map<number, TagData[]>();

    // Resolve tag definition system ID
    const tagDefinitionSystemId = this.resolveTagDefinitionSystemId(
      tagIndexEntry.tagId,
      foreignKeyMapper,
    );
    // Get tag LUT data table
    const tagLutTable = tagDataChunk.getTagLutDataTable(
      tagIndexEntry.offsetTagDataTable,
    );
    if (!tagLutTable) {
      throw new Error(
        `No tag LUT table at offset 0x${tagIndexEntry.offsetTagDataTable.toString(16)}`,
      );
    }

    // Process each tag key vector entry
    for (const tagKeyVectorEntry of tagLutTable.tagKeyVectorEntries) {
      await this.processTagKeyVectorEntry(
        tagKeyVectorEntry,
        tagIndexEntry,
        tagDataChunk,
        tagDefinitionSystemId,
        foreignKeyMapper,
        fileSystemId,
        datapoolChunk,
        tagDataByModule,
        awspTagDefinitions,
        instanceToDefinitionMap,
      );
    }

    return tagDataByModule;
  }

  /**
   * Resolve tag definition system ID. A tag missing from the AWSP fails.
   */
  private resolveTagDefinitionSystemId(
    tagId: number,
    foreignKeyMapper: ForeignKeyMapper,
  ): number {
    const tagDefinitionSystemId = foreignKeyMapper.getTagDefinitionSystemId(
      asNaturalId(tagId),
    );
    if (tagDefinitionSystemId === undefined) {
      throw new Error(
        `Tag 0x${tagId.toString(16)} is not in the AWSP tag definitions`,
      );
    }
    return tagDefinitionSystemId;
  }

  /**
   * Get or create TagData for a module-tag combination.
   * Ensures one TagData per (module, tag) combination.
   */
  private async getOrCreateTagData(
    moduleSystemId: number,
    tagDefinitionSystemId: number,
    fileSystemId: number,
    tagDataByModule: Map<number, TagData[]>,
  ): Promise<TagData> {
    // Get existing TagData list for this module
    let moduleTagDataList = tagDataByModule.get(moduleSystemId);
    if (!moduleTagDataList) {
      moduleTagDataList = [];
      tagDataByModule.set(moduleSystemId, moduleTagDataList);
    }

    // Check if TagData for this tag already exists
    let tagData = moduleTagDataList.find(
      td => td.tagDefinitionSystemId === tagDefinitionSystemId,
    );

    if (!tagData) {
      // Create new TagData
      const tagDataSystemId = asSystemId(
        await this.idGenerator.getNextId(fileSystemId),
      );

      tagData = new TagData({
        systemId: tagDataSystemId,
        tagDefinitionSystemId,
      });

      moduleTagDataList.push(tagData);
    }

    return tagData;
  }

  /**
   * Resolve tag key values to value system IDs using tag definition.
   * Matches tagKeyValues[i] with keys[i] by position.
   *
   * @param tagKeyValues - Array of value natural IDs from ACDB tag data
   * @param tagId - Natural tag ID to find the AWSP tag definition
   * @param foreignKeyMapper - Mapper to resolve value system IDs
   * @param awspTagDefinitions - AWSP tag definitions from parsed AWSP file
   * @returns Array of resolved value system IDs
   */
  private resolveTagKeyValuesToValueSystemIds(
    tagKeyValues: number[],
    tagId: number,
    foreignKeyMapper: ForeignKeyMapper,
    tagDefinition: AwspTagDefinition,
  ): number[] {
    if (!tagDefinition || !tagDefinition.keys) {
      throw new Error(
        `Tag definition not found or has no supported keys for tagId ${tagId}`,
      );
    }

    const valueSystemIds: number[] = [];

    // Match tagKeyValues[i] with keys[i] by position
    for (const [i, valueNaturalId] of tagKeyValues.entries()) {
      const supportedKey = tagDefinition.keys[i];

      if (!supportedKey) {
        throw new Error(`No supported key at position ${i} for tag ${tagId}`);
      }

      // Resolve value system ID using key natural ID and value natural ID
      const valueSystemId = foreignKeyMapper.getValueSystemId(
        asNaturalId(supportedKey.id), // Key natural ID from AWSP
        asNaturalId(valueNaturalId), // Value natural ID from ACDB
      );

      if (valueSystemId === undefined) {
        throw new Error(
          `Value system ID not found for value ${valueNaturalId} in key ${supportedKey.id} for tag ${tagId}`,
        );
      }

      valueSystemIds.push(valueSystemId);
    }

    return valueSystemIds;
  }

  /**
   * Process tag data for all parameter entries belonging to one module instance.
   * Creates a single KvData (shared key vector) and attaches one parameterPayload per entry.
   */
  private async processModuleTagData(
    moduleInstanceId: number,
    entries: Array<{paramId: number; dataOffset: number}>,
    valueSystemIds: number[],
    tagDefinitionSystemId: number,
    foreignKeyMapper: ForeignKeyMapper,
    fileSystemId: number,
    datapoolChunk: DatapoolChunk,
    tagDataByModule: Map<number, TagData[]>,
    instanceToDefinitionMap: Map<NaturalId, SystemId>,
  ): Promise<void> {
    // 1. Resolve module system ID
    const moduleSystemId = foreignKeyMapper.getSpfModuleSystemId(
      asNaturalId(moduleInstanceId),
    );
    if (!moduleSystemId) {
      throw new Error(
        `Module system ID not found for instance ${moduleInstanceId}`,
      );
    }

    // 2. Resolve module definition system ID from instance ID
    const moduleDefinitionSystemId = instanceToDefinitionMap.get(
      asNaturalId(moduleInstanceId),
    );
    if (!moduleDefinitionSystemId) {
      throw new Error(
        `Module definition system ID not found for instance ${moduleInstanceId}`,
      );
    }

    // 3. Generate system ID for KvData (one per module+keyVector combination)
    const kvDataSystemId = asSystemId(
      await this.idGenerator.getNextId(fileSystemId),
    );

    // 4. Create KvData with resolved values
    const kvData = new KvData({
      systemId: kvDataSystemId,
      valueDefinitionSystemIds: valueSystemIds,
      uiPersistence: null,
    });

    // 5. Attach one parameterPayload per (paramId, dataOffset) entry
    for (const {paramId, dataOffset} of entries) {
      const parameterSystemId = foreignKeyMapper.getParamDefinitionSystemId(
        moduleDefinitionSystemId,
        asNaturalId(paramId),
      );
      if (parameterSystemId === undefined) {
        throw new Error(
          `Parameter system ID not found for module ${moduleInstanceId}, param ${paramId}`,
        );
      }

      const payloadData = datapoolChunk.getDataAtOffset(dataOffset);
      if (!payloadData) {
        throw new Error(`No data found at datapool offset ${dataOffset}`);
      }

      kvData.addParameterPayload(
        new ModuleParameterData(parameterSystemId, payloadData),
      );
    }

    if (kvData.parameterPayloads.length === 0) {
      throw new Error(
        `No valid parameter payloads for module instance ${moduleInstanceId}`,
      );
    }

    // 6. Get or create TagData for this module-tag combination
    const tagData = await this.getOrCreateTagData(
      moduleSystemId,
      tagDefinitionSystemId,
      fileSystemId,
      tagDataByModule,
    );

    // 7. Add KvData to TagData
    tagData.addTkv(kvData);
  }

  /**
   * Process a single tag key vector entry.
   * Creates separate KvData for each module with this entry's tag key values.
   */
  private async processTagKeyVectorEntry(
    tagKeyVectorEntry: TagKeyVectorEntry,
    tagIndexEntry: TagIndexEntry,
    tagDataChunk: TagDataChunk,
    tagDefinitionSystemId: number,
    foreignKeyMapper: ForeignKeyMapper,
    fileSystemId: number,
    datapoolChunk: DatapoolChunk,
    tagDataByModule: Map<number, TagData[]>,
    awspTagDefinitions: AwspTagDefinition[],
    instanceToDefinitionMap: Map<NaturalId, SystemId>,
  ): Promise<void> {
    // Get tagged ID entries and offsets
    const tagDataDefEntry = tagDataChunk.getTagDataDefEntry(
      tagKeyVectorEntry.offsetTagDataDEF,
    );
    const tagDataDotEntry = tagDataChunk.getTagDataDotEntry(
      tagKeyVectorEntry.offsetTagDataDOT,
    );

    const tkvLabel = `Tag key vector [${tagKeyVectorEntry.tagKeyValues.join(', ')}]`;
    if (!tagDataDefEntry) {
      const offset = tagKeyVectorEntry.offsetTagDataDEF.toString(16);
      throw new Error(`${tkvLabel}: missing DEF entry at 0x${offset}`);
    }
    if (!tagDataDotEntry) {
      const offset = tagKeyVectorEntry.offsetTagDataDOT.toString(16);
      throw new Error(`${tkvLabel}: missing DOT entry at 0x${offset}`);
    }

    if (
      tagDataDefEntry.taggedIdEntries.length !==
      tagDataDotEntry.taggedDataOffsets.length
    ) {
      throw new Error(
        `Tag DEF and DOT entry count mismatch: ${tagDataDefEntry.taggedIdEntries.length} vs ${tagDataDotEntry.taggedDataOffsets.length}`,
      );
    }

    // Find the AWSP tag definition by natural tagId
    const tagDefinition = awspTagDefinitions.find(
      def => def.id === tagIndexEntry.tagId,
    );

    if (!tagDefinition || !tagDefinition.keys) {
      throw new Error(
        `Tag definition not found or has no supported keys for tagId ${tagIndexEntry.tagId}`,
      );
    }

    // Resolve value system IDs from tag key values
    const valueSystemIds = this.resolveTagKeyValuesToValueSystemIds(
      tagKeyVectorEntry.tagKeyValues,
      tagIndexEntry.tagId,
      foreignKeyMapper,
      tagDefinition,
    );

    // Group (paramId, dataOffset) pairs by module so each module gets one KvData
    const entriesByModule = new Map<
      number,
      Array<{paramId: number; dataOffset: number}>
    >();
    for (let i = 0; i < tagDataDefEntry.taggedIdEntries.length; i++) {
      const {moduleInstanceId, paramId} = tagDataDefEntry.taggedIdEntries[i];
      const dataOffset = tagDataDotEntry.taggedDataOffsets[i];
      if (!entriesByModule.has(moduleInstanceId)) {
        entriesByModule.set(moduleInstanceId, []);
      }
      entriesByModule.get(moduleInstanceId)!.push({paramId, dataOffset});
    }

    for (const [moduleInstanceId, entries] of entriesByModule) {
      try {
        await this.processModuleTagData(
          moduleInstanceId,
          entries,
          valueSystemIds,
          tagDefinitionSystemId,
          foreignKeyMapper,
          fileSystemId,
          datapoolChunk,
          tagDataByModule,
          instanceToDefinitionMap,
        );
      } catch (error) {
        throw new Error(
          `Failed to process tag data for module instance ${moduleInstanceId}, tagId ${tagIndexEntry.tagId}, valueSystemIds [${valueSystemIds.join(', ')}], tagKeyValues [${tagKeyVectorEntry.tagKeyValues.join(', ')}]: ${error instanceof Error ? error.message : String(error)}`,
          {cause: error},
        );
      }
    }
  }

  /**
   * Build TagData entities from tagged module map (TMLU/TMDE chunks).
   * Creates TagData with empty tkvs array for simple module-tag associations.
   *
   * @returns Map<moduleSystemId, TagData[]>
   */
  async buildTagDataFromTaggedModuleMap(
    parsedAcdb: ParsedAcdb,
    foreignKeyMapper: ForeignKeyMapper,
    fileSystemId: number,
  ): Promise<Map<number, TagData[]>> {
    const taggedModuleMapChunk = parsedAcdb.getChunk<TaggedModuleMapChunk>(
      PARSED_CHUNK_TYPES.TAGGED_MODULE_MAP,
    );

    if (!taggedModuleMapChunk) {
      return new Map();
    }

    const tagDataByModule = new Map<number, TagData[]>();

    // Process each tagged module entry
    for (const entry of taggedModuleMapChunk.taggedModuleEntries) {
      try {
        await this.processTaggedModuleEntry(
          entry,
          taggedModuleMapChunk,
          foreignKeyMapper,
          fileSystemId,
          tagDataByModule,
        );
      } catch (error) {
        throw new Error(
          `Failed to process tagged module entry for subgraph ${entry.subgraphId}, tag ${entry.tagId}: ${error instanceof Error ? error.message : 'Unknown error'}`,
          {cause: error},
        );
      }
    }

    return tagDataByModule;
  }

  /**
   * Process a single tagged module entry
   */
  private async processTaggedModuleEntry(
    entry: TaggedModuleEntry,
    chunk: TaggedModuleMapChunk,
    foreignKeyMapper: ForeignKeyMapper,
    fileSystemId: number,
    tagDataByModule: Map<number, TagData[]>,
  ): Promise<void> {
    // Resolve tag definition system ID
    const tagDefinitionSystemId = foreignKeyMapper.getTagDefinitionSystemId(
      asNaturalId(entry.tagId),
    );

    if (!tagDefinitionSystemId) {
      throw new Error(
        `Tag definition system ID not found for tag ${entry.tagId}`,
      );
    }

    // Get module-instance pairs
    const defEntry = chunk.getTaggedModuleDef(entry.offsetTaggedModuleDef);
    if (!defEntry) {
      throw new Error(
        `No tagged module DEF at offset 0x${entry.offsetTaggedModuleDef.toString(16)}`,
      );
    }

    // Process each module-instance pair
    for (const pair of defEntry.moduleInstancePairs) {
      // Resolve module instance system ID
      const moduleSystemId = foreignKeyMapper.getSpfModuleSystemId(
        asNaturalId(pair.instanceId),
      );

      if (!moduleSystemId) {
        throw new Error(
          `Module system ID not found for instance ${pair.instanceId}`,
        );
      }

      // Generate system ID for TagData
      const tagDataSystemId = asSystemId(
        await this.idGenerator.getNextId(fileSystemId),
      );

      // Create TagData with empty tkvs array
      const tagData = new TagData({
        systemId: tagDataSystemId,
        tagDefinitionSystemId,
      });

      // Add to result map
      const moduleTagDataList = tagDataByModule.get(moduleSystemId) || [];
      moduleTagDataList.push(tagData);
      tagDataByModule.set(moduleSystemId, moduleTagDataList);
    }
  }

  /**
   * Build voice TagData from each voice subgraph's VCPM config
   * (PARAM_ID_VOICE_SG_CONFIG). This is the only place the file stores
   * voice-tagged modules: TMLU/TMDE hold audio tags only.
   *
   * The DB models a VCPM config as the SG's module/tag rows whose tag is a
   * voice tag. A listed non-voice tag cannot be represented that way; it is
   * reported and skipped.
   *
   * @param moduleSubgraphs - module systemId → subgraph systemId
   * @returns Map<moduleSystemId, TagData[]>
   */
  async buildTagDataFromVcpmConfig(
    parsedAcdb: ParsedAcdb,
    foreignKeyMapper: ForeignKeyMapper,
    fileSystemId: number,
    awspTagDefinitions: AwspTagDefinition[],
    moduleSubgraphs: Map<number, number>,
  ): Promise<Map<number, TagData[]>> {
    const subgraphDataChunk = parsedAcdb.getChunk<SubgraphDataChunk>(
      PARSED_CHUNK_TYPES.SUBGRAPH_DATA,
    );
    const tagDataByModule = new Map<number, TagData[]>();
    const configBySubgraph = subgraphDataChunk
      ? collectVcpmConfigs(subgraphDataChunk)
      : new Map<number, DecodedVcpmConfig>();
    const isVoiceByTag = new Map(
      awspTagDefinitions.map(tag => [tag.id, tag.isVoice === true]),
    );

    for (const [subgraphId, config] of configBySubgraph) {
      await this.addVcpmConfigTagData(
        subgraphId,
        config,
        foreignKeyMapper,
        fileSystemId,
        isVoiceByTag,
        moduleSubgraphs,
        tagDataByModule,
      );
    }

    return tagDataByModule;
  }

  /** Add the voice-tag rows of one subgraph's VCPM config. */
  private async addVcpmConfigTagData(
    subgraphId: number,
    config: DecodedVcpmConfig,
    foreignKeyMapper: ForeignKeyMapper,
    fileSystemId: number,
    isVoiceByTag: Map<number, boolean>,
    moduleSubgraphs: Map<number, number>,
    tagDataByModule: Map<number, TagData[]>,
  ): Promise<void> {
    const subgraphSystemId = foreignKeyMapper.getSubgraphSystemId?.(
      asNaturalId(subgraphId),
    );
    if (!subgraphSystemId) {
      throw new Error(
        `VCPM config subgraph 0x${subgraphId.toString(16)} is not a known subgraph`,
      );
    }
    for (const {tagId, moduleInstanceId} of config.taggedModules) {
      const where = `VCPM config of subgraph 0x${subgraphId.toString(16)}: tag 0x${tagId.toString(16)}, module 0x${moduleInstanceId.toString(16)}`;
      const tagDefinitionSystemId = this.resolveTagDefinitionSystemId(
        tagId,
        foreignKeyMapper,
      );
      const moduleSystemId = foreignKeyMapper.getSpfModuleSystemId(
        asNaturalId(moduleInstanceId),
      );
      if (!moduleSystemId) {
        throw new Error(`${where}: module is not in the file`);
      }
      if (moduleSubgraphs.get(moduleSystemId) !== subgraphSystemId) {
        throw new Error(`${where}: module is not in this subgraph`);
      }
      if (!isVoiceByTag.get(tagId)) {
        this.logger?.logWarn({
          eventName: 'tag_data.vcpm_config.non_voice_tag_skipped',
          description: `${where}: the tag is not a voice tag, so it is not saved as VCPM config`,
          component: 'TagDataBuilder',
          tag: 'tag-data-building',
        });
        continue;
      }
      await this.getOrCreateTagData(
        moduleSystemId,
        tagDefinitionSystemId,
        fileSystemId,
        tagDataByModule,
      );
    }
  }
}

/**
 * The decoded VCPM config of each subgraph. Every use case must carry the
 * same config for a subgraph, addressed to that subgraph.
 */
function collectVcpmConfigs(
  subgraphDataChunk: SubgraphDataChunk,
): Map<number, DecodedVcpmConfig> {
  const configBySubgraph = new Map<number, DecodedVcpmConfig>();
  for (const entry of subgraphDataChunk.getAllSubgraphData()) {
    const vcpmConfig = entry.spfProperties.vcpmConfig;
    if (!vcpmConfig) continue;
    const decoded = vcpmConfig.decode();
    if (decoded.subgraphId !== entry.subgraphId) {
      throw new Error(
        `VCPM config of subgraph 0x${entry.subgraphId.toString(16)} is for subgraph 0x${decoded.subgraphId.toString(16)}`,
      );
    }
    const previous = configBySubgraph.get(entry.subgraphId);
    if (previous === undefined) {
      configBySubgraph.set(entry.subgraphId, decoded);
    } else if (!sameTaggedModules(previous, decoded)) {
      throw new Error(
        `Subgraph 0x${entry.subgraphId.toString(16)} has different VCPM configs in different use cases`,
      );
    }
  }
  return configBySubgraph;
}

function sameTaggedModules(
  a: DecodedVcpmConfig,
  b: DecodedVcpmConfig,
): boolean {
  return (
    a.taggedModules.length === b.taggedModules.length &&
    a.taggedModules.every(
      (m, i) =>
        m.tagId === b.taggedModules[i].tagId &&
        m.moduleInstanceId === b.taggedModules[i].moduleInstanceId,
    )
  );
}

/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {
  BulkReadQueryService,
  DownloadEntities,
  ProjectHeaderMetadata,
  UsecaseDataDownloadModel,
  SubgraphDownloadModel,
  ContainerDownloadModel,
  CalibrationDataDownloadModel,
  TagKeysDownloadModel,
  TagDataDownloadModel,
  TaggedModuleDownloadModel,
  DriverCalibrationDownloadModel,
  KeyDefinitionDownloadModel,
  TagDefinitionDownloadModel,
  TagKeyDownloadModel,
  ValueDefinitionDownloadModel,
  SpfModuleDefinitionDownloadModel,
  SpfParamDefDownloadModel,
  DataPortGroupDownloadModel,
  DataPortDownloadModel,
  StaticControlPortDownloadModel,
  StaticIntentDownloadModel,
  DynamicIntentDownloadModel,
  DriverModuleDefinitionDownloadModel,
  DriverParamDefDownloadModel,
  VcpmModuleDefinitionDownloadModel,
  VcpmParamDefDownloadModel,
  SpfPropertyDefinitionDownloadModel,
  DriverPropertyDefinitionDownloadModel,
  ConfigurationDownloadModel,
  ProcessorDefinitionDownloadModel,
  ContainerTypeDefinitionDownloadModel,
  ModuleManagerDownloadModel,
  BootUpModuleDownloadModel,
  UiUsecaseDownloadModel,
  UiSubgraphDownloadModel,
  UiModuleDownloadModel,
  UiCkvDownloadModel,
  UiSubsystemDownloadModel,
  UiDataLinkDownloadModel,
  UiFileExtrasDownloadModel,
  SubgraphPairDownloadModel,
  Logger,
} from '@arc/core';
import {
  compareNumberArrays,
  DATA_LINK_TYPE,
  CONTROL_LINK_TYPE,
  PORT_IO_TYPE,
  SPF_VCPM_MODULE_ID,
  PROPERTY_TYPE,
} from '@arc/core';
import type {DataSource, SelectQueryBuilder, ObjectLiteral} from 'typeorm';
import {DbFileQuery} from '../db-file-query.js';
import {ENTITY_NAMES} from '../../entity-schema/entity-table-names.js';
import type {
  CkvRow,
  CkvParameterPayloadRow,
  CkvValuesRow,
} from '../../entity-schema/usecase-data/module/spf-module-calibration-data.schema.js';
import type {UseCaseRow} from '../../entity-schema/usecase-data/use-case.js';
import type {UseCaseSubgraphPairRow} from '../../entity-schema/usecase-data/use-case-subgraph-pair.schema.js';
import type {ContainerRow} from '../../entity-schema/usecase-data/container/container.schema.js';
import type {SubgraphRow} from '../../entity-schema/usecase-data/subgraph/subgraph.schema.js';
import type {SubgraphPropertyDataRow} from '../../entity-schema/usecase-data/subgraph/subgraph-property-data.js';
import type {SpfModuleRow} from '../../entity-schema/usecase-data/module/spf-module.schema.js';
import type {DataLinkRow} from '../../entity-schema/usecase-data/Links/data-link.js';
import type {ControlLinkRow} from '../../entity-schema/usecase-data/Links/control-link.js';
import type {
  SubsystemFilteredKeyRow,
  SubsystemRow,
} from '../../entity-schema/usecase-data/subsystem/subsystem.js';
import type {ArcDbFileRow} from '../../entity-schema/project-data/arc-db-file.schema.js';
import {EntityReviewedAtSchema} from '../../entity-schema/usecase-data/entity-reviewed-at.schema.js';
import type {
  ModuleTagIdMapRow,
  TkvRow,
  TkvValuesRow,
  TkvParameterPayloadRow,
} from '../../entity-schema/usecase-data/module/spf-module-tag-data.schema.js';
import type {TagDefinitionRow} from '../../entity-schema/definitions/tag-key-value/tag-definition.schema.js';
import type {TagKeyDefLinkRow} from '../../entity-schema/definitions/tag-key-value/tag-key-def-link.schema.js';
import type {
  DkvRow,
  DkvParameterPayloadRow,
  DkvValuesRow,
} from '../../entity-schema/driver-module-data/driver-module.js';
import type {KeyDefinitionRow} from '../../entity-schema/definitions/key-value/key-definition.schema.js';
import type {ValueDefinitionRow} from '../../entity-schema/definitions/key-value/value-definition.schema.js';
import type {SpfModuleDefinitionRow} from '../../entity-schema/definitions/module/spf/spf-module-definition.schema.js';
import type {SpfModuleParameterDefinitionRow} from '../../entity-schema/definitions/module/spf/spf-module-parameter-definition.schema.js';
import type {DataPortGroupRow} from '../../entity-schema/definitions/module/spf/data-group-definition.schema.js';
import type {DataPortDefinitionRow} from '../../entity-schema/definitions/module/spf/data-port-definition.schema.js';
import type {StaticControlPortDefinitionRow} from '../../entity-schema/definitions/module/spf/static-control-port-definition.schema.js';
import type {StaticIntentDefinitionRow} from '../../entity-schema/definitions/module/spf/static-intent-definition.schema.js';
import type {DynamicIntentDefinitionRow} from '../../entity-schema/definitions/module/spf/dynamic-intent-definition.schema.js';
import type {ModuleDefinitionContainerTypeLinkRow} from '../../entity-schema/definitions/module/spf/module-definition-container-type-link.schema.js';
import type {DriverModuleDefinitionRow} from '../../entity-schema/definitions/module/driver/driver-module-definition.schema.js';
import type {DriverModuleParameterDefinitionRow} from '../../entity-schema/definitions/module/driver/driver-module-parameter-definition.schema.js';
import type {VcpmModuleDefinitionRow} from '../../entity-schema/definitions/subgraph/vcpm/vcpm-module-definition.schema.js';
import type {VcpmModuleParameterDefinitionRow} from '../../entity-schema/definitions/subgraph/vcpm/vcpm-module-parameter-definition.schema.js';
import type {SubgraphPropertyRow} from '../../entity-schema/definitions/subgraph/subgraph-property-definition.schema.js';
import type {ContainerPropertyRow} from '../../entity-schema/definitions/container/container-property-definition.schema.js';
import type {ProcessorDefinitionRow} from '../../entity-schema/definitions/common/processor-definition.schema.js';
import type {ContainerTypeRow} from '../../entity-schema/definitions/container/container-definition.schema.js';
import type {ModuleManagerDataRow} from '../../entity-schema/module-manager/module-manager-data.js';
import type {ConfigurationRow} from '../../entity-schema/project-data/configuration.schema.js';
import type {
  VcpmCkvRow,
  VcpmCkvValuesRow,
  VcpmParameterPayloadRow,
} from '../../entity-schema/usecase-data/subgraph/subgraph-vcpm-data.js';

/**
 * Every TKV value must belong to one of its tag's keys; `tagKeyLink` is
 * mapped by fetchTkvValues and is missing when it doesn't.
 */
function assertValuesAreTagKeys(
  values: TkvValuesRow[],
  describeTag: () => string,
): void {
  for (const value of values) {
    if (value.tagKeyLink) continue;
    const keyId = requireJoined(
      value.valueDef?.keys?.naturalId,
      'value.valueDef.keys.naturalId',
    );
    throw new Error(
      `Save: ${describeTag()} has a TKV value for key 0x${keyId.toString(16)}, which is not one of the tag's keys.`,
    );
  }
}

/**
 * TypeORM implementation of BulkReadQueryService.
 * All queries use TypeORM Query Builder — no raw dataSource.query() calls.
 * Reads all entity types for a file in parallel using Promise.all.
 */

export class TypeOrmBulkReadQueryService implements BulkReadQueryService {
  /**
   * SQLite's SQLITE_MAX_VARIABLE_NUMBER limit (sqlite3 package).
   * Used by queryInChunks for IN-clause queries (calibration parameters only).
   */
  private readonly SQLITE_MAX_VARIABLES = 999;

  constructor(
    private readonly dataSource: DataSource,
    private readonly logger?: Logger,
  ) {
    if (!this.dataSource) {
      throw new Error('DataSource is required');
    }
  }

  async readAllEntitiesForFile(
    fileSystemId: number,
  ): Promise<DownloadEntities> {
    const timed = <T>(name: string, promise: Promise<T>): Promise<T> => {
      const t0 = performance.now();
      return promise.then(result => {
        this.logger?.logInfo({
          eventName: 'download-db-performance',
          description: `db:${name} ${(performance.now() - t0).toFixed(1)}ms`,
          component: 'TypeOrmBulkReadQueryService',
          tag: 'download-file',
        });
        return result;
      });
    };

    const [
      headerMetadata,
      fileHeader,
      usecaseData,
      subgraphData,
      containerData,
      calibrationData,
      tagKeys,
      tagData,
      taggedModules,
      driverCalibrationData,
      vcpmCalibrationData,
      configurationData,
      keyDefinitions,
      tagDefinitions,
      spfModuleDefinitions,
      driverModuleDefinitions,
      vcpmModuleDefinitions,
      spfPropertyDefinitions,
      driverPropertyDefinitions,
      processorDefinitions,
      containerTypeDefinitions,
      moduleManagerData,
      bootUpModules,
      uiMetadataResult,
      subgraphPairLinksResult,
    ] = await Promise.all([
      timed('readFileProperties', this.readFileProperties(fileSystemId)),
      timed(
        'readFileHeader',
        new DbFileQuery(this.dataSource).readFileHeader(fileSystemId),
      ),
      timed('readUsecaseData', this.readUsecaseData(fileSystemId)),
      timed('readSubgraphData', this.readSubgraphData(fileSystemId)),
      timed('readContainerData', this.readContainerData(fileSystemId)),
      timed('readCalibrationData', this.readCalibrationData(fileSystemId)),
      timed('readTagKeys', this.readTagKeys(fileSystemId)),
      timed('readTagData', this.readTagData(fileSystemId)),
      timed('readTaggedModuleData', this.readTaggedModuleData(fileSystemId)),
      timed(
        'readDriverCalibrationData',
        this.readDriverCalibrationData(fileSystemId),
      ),
      timed(
        'readVcpmCalibrationData',
        this.readVcpmCalibrationData(fileSystemId),
      ),
      timed('readConfiguration', this.readConfiguration(fileSystemId)),
      timed('readKeyDefinitions', this.readKeyDefinitions(fileSystemId)),
      timed('readTagDefinitions', this.readTagDefinitions(fileSystemId)),
      timed(
        'readSpfModuleDefinitions',
        this.readSpfModuleDefinitions(fileSystemId),
      ),
      timed(
        'readDriverModuleDefinitions',
        this.readDriverModuleDefinitions(fileSystemId),
      ),
      timed(
        'readVcpmModuleDefinitions',
        this.readVcpmModuleDefinitions(fileSystemId),
      ),
      timed(
        'readSpfPropertyDefinitions',
        this.readSpfPropertyDefinitions(fileSystemId),
      ),
      timed(
        'readDriverPropertyDefinitions',
        this.readDriverPropertyDefinitions(fileSystemId),
      ),
      timed(
        'readProcessorDefinitions',
        this.readProcessorDefinitions(fileSystemId),
      ),
      timed(
        'readContainerTypeDefinitions',
        this.readContainerTypeDefinitions(fileSystemId),
      ),
      timed('readModuleManagerData', this.readModuleManagerData(fileSystemId)),
      timed('readBootUpModules', this.readBootUpModules(fileSystemId)),
      timed('readUiMetadata', this.readUiMetadata(fileSystemId)),
      timed('readSubgraphPairLinks', this.readSubgraphPairLinks(fileSystemId)),
    ]);

    return {
      headerMetadata,
      fileHeader,
      usecaseData,
      subgraphData,
      containerData,
      calibrationData,
      vcpmCalibrationData,
      tagKeys,
      tagData,
      taggedModules,
      driverCalibrationData,
      configurationData: configurationData ?? undefined,
      keyDefinitions,
      tagDefinitions,
      spfModuleDefinitions,
      driverModuleDefinitions,
      vcpmModuleDefinitions,
      spfPropertyDefinitions,
      driverPropertyDefinitions,
      processorDefinitions,
      containerTypeDefinitions,
      moduleManagerData,
      bootUpModules,
      subgraphPairs: subgraphPairLinksResult,
      ...uiMetadataResult,
    };
  }

  async readFileProperties(
    fileSystemId: number,
  ): Promise<ProjectHeaderMetadata> {
    return new DbFileQuery(this.dataSource).readFileProperties(fileSystemId);
  }

  // ─── Usecase ─────────────────────────────────────────────────────────────

  /**
   * Read usecase data with natural IDs, sorted for GKV chunk generation.
   *
   * Runs two QB queries in parallel (usecases + subgraph pairs), then sorts
   * and builds models from hydrated objects. Sort correctness note: SQL
   * GROUP_CONCAT sorts strings, so "1,10" < "1,2" — incorrect for IDs. With
   * hydrated arrays we compare numbers directly in sortUsecaseEntries().
   */
  async readUsecaseData(
    fileSystemId: number,
  ): Promise<UsecaseDataDownloadModel[]> {
    const [usecaseRows, pairRows] = await Promise.all([
      this.fetchAllUsecases(fileSystemId),
      this.fetchSubgraphPairs(fileSystemId),
    ]);

    const sortedRows = this.sortUsecaseEntries(usecaseRows);

    const pairsMap = new Map<
      number,
      Array<{
        sourceSubgraphNaturalId: number;
        destSubgraphNaturalId: number;
      }>
    >();
    for (const pair of pairRows) {
      const ucId = pair.useCase!.systemId;
      if (!pairsMap.has(ucId)) pairsMap.set(ucId, []);
      pairsMap.get(ucId)!.push({
        sourceSubgraphNaturalId: pair.sourceSubgraph!.naturalId,
        destSubgraphNaturalId: pair.destSubgraph!.naturalId,
      });
    }

    return sortedRows.map(uc => ({
      systemId: uc.systemId,
      keyIds: this.extractKeyIds(uc),
      valueIds: this.extractValueIds(uc),
      subgraphIds: (uc.subgraphMemberships ?? [])
        .map(membership => membership.subgraph!.naturalId)
        .sort((a, b) => a - b),
      subgraphPairs: pairsMap.get(uc.systemId) ?? [],
      aliasId: uc.aliasId || undefined,
      alias: uc.alias || undefined,
    }));
  }

  private async fetchAllUsecases(fileSystemId: number): Promise<UseCaseRow[]> {
    return this.dataSource
      .getRepository(ENTITY_NAMES.UseCase)
      .createQueryBuilder('uc')
      .leftJoinAndSelect('uc.gkvEntries', 'gkv')
      .leftJoinAndSelect('gkv.valueDef', 'vd')
      .leftJoinAndSelect('vd.keys', 'k')
      .leftJoinAndSelect('uc.subgraphMemberships', 'ucsg')
      .leftJoinAndSelect('ucsg.subgraph', 'sg')
      .where('uc.fileSystemId = :fileSystemId', {fileSystemId})
      .getMany() as Promise<UseCaseRow[]>;
  }

  private async fetchSubgraphPairs(
    fileSystemId: number,
  ): Promise<UseCaseSubgraphPairRow[]> {
    return this.dataSource
      .getRepository(ENTITY_NAMES.UseCaseSubgraphPair)
      .createQueryBuilder('ucsp')
      .leftJoinAndSelect('ucsp.useCase', 'uc')
      .leftJoinAndSelect('ucsp.sourceSubgraph', 'src')
      .leftJoinAndSelect('ucsp.destSubgraph', 'dst')
      .where('uc.fileSystemId = :fileSystemId', {fileSystemId})
      .orderBy('uc.systemId', 'ASC')
      .addOrderBy('src.naturalId', 'ASC')
      .addOrderBy('dst.naturalId', 'ASC')
      .getMany() as Promise<UseCaseSubgraphPairRow[]>;
  }

  /**
   * Extract distinct key IDs from a usecase, sorted numerically by keyId.
   * Keys are ordered by keyId so valueIds stay parallel.
   */
  private extractKeyIds(uc: UseCaseRow): number[] {
    const sorted = [...(uc.gkvEntries ?? [])].sort(
      (a, b) =>
        requireJoined(
          a.valueDef?.keys?.naturalId,
          'sort key a.valueDef.keys.naturalId',
        ) -
        requireJoined(
          b.valueDef?.keys?.naturalId,
          'sort key b.valueDef.keys.naturalId',
        ),
    );
    return [...new Set(sorted.map(g => g.valueDef!.keys.naturalId))];
  }

  /**
   * Extract value IDs in the same order as extractKeyIds (parallel arrays).
   */
  private extractValueIds(uc: UseCaseRow): number[] {
    const sorted = [...(uc.gkvEntries ?? [])].sort(
      (a, b) =>
        requireJoined(
          a.valueDef?.keys?.naturalId,
          'sort key a.valueDef.keys.naturalId',
        ) -
        requireJoined(
          b.valueDef?.keys?.naturalId,
          'sort key b.valueDef.keys.naturalId',
        ),
    );
    return [...new Set(sorted.map(g => g.valueDef!.naturalId))];
  }

  /**
   * Sort usecase rows by numKeys → keyIds (numeric lexicographic) → valueIds.
   * Uses actual number arrays — no comma-separated string parsing needed.
   */
  private sortUsecaseEntries(rows: UseCaseRow[]): UseCaseRow[] {
    return rows.sort((a, b) => {
      const aKeys = this.extractKeyIds(a);
      const bKeys = this.extractKeyIds(b);
      const aValues = this.extractValueIds(a);
      const bValues = this.extractValueIds(b);

      if (aKeys.length !== bKeys.length) return aKeys.length - bKeys.length;

      for (const [i, aKey] of aKeys.entries()) {
        if (aKey !== bKeys[i]) return aKey - bKeys[i];
      }
      for (const [i, aValue] of aValues.entries()) {
        if (aValue !== bValues[i]) return aValue - bValues[i];
      }
      return 0;
    });
  }

  // ─── Subgraph ─────────────────────────────────────────────────────────────

  /**
   * Read all subgraph data for file download.
   * Uses 6 parallel QB queries for optimal performance.
   */
  async readSubgraphData(
    fileSystemId: number,
  ): Promise<SubgraphDownloadModel[]> {
    const [
      subgraphRows,
      propertyRows,
      moduleRows,
      dataLinkRows,
      controlLinkRows,
      voiceTagRows,
    ] = await Promise.all([
      this.querySubgraphs(fileSystemId),
      this.querySubgraphProperties(fileSystemId),
      this.queryModules(fileSystemId),
      this.queryDataLinks(fileSystemId),
      this.queryControlLinks(fileSystemId),
      this.queryVoiceTags(fileSystemId),
    ]);

    const {spfMap, driverMap} = this.buildPropertyMaps(propertyRows);
    const moduleMap = this.buildModuleMap(moduleRows);
    const dataLinkMap = this.buildDataLinkMap(dataLinkRows);
    const controlLinkMap = this.buildControlLinkMap(controlLinkRows);
    const voiceTagMap = this.buildVoiceTagMap(voiceTagRows);

    return subgraphRows.map(sg => ({
      naturalId: sg.naturalId,
      spfProperties: spfMap.get(sg.naturalId) ?? [],
      driverProperties: driverMap.get(sg.naturalId) ?? [],
      modules: moduleMap.get(sg.naturalId) ?? [],
      dataLinks: dataLinkMap.get(sg.naturalId) ?? [],
      controlLinks: controlLinkMap.get(sg.naturalId) ?? [],
      voiceTags: voiceTagMap.get(sg.naturalId) ?? [],
    }));
  }

  async readSubgraphPairLinks(
    fileSystemId: number,
  ): Promise<SubgraphPairDownloadModel[]> {
    const [dataLinkRows, controlLinkRows] = await Promise.all([
      this.querySubgraphPairDataLinks(fileSystemId),
      this.querySubgraphPairControlLinks(fileSystemId),
    ]);

    const mergedMap = new Map<string, SubgraphPairDownloadModel>();

    for (const dl of dataLinkRows) {
      const srcSgId = dl.sourceSubgraph!.naturalId;
      const dstSgId = dl.destSubgraph!.naturalId;
      const key = `${srcSgId}:${dstSgId}`;
      if (!mergedMap.has(key)) {
        mergedMap.set(key, {
          srcSubgraphNaturalId: srcSgId,
          dstSubgraphNaturalId: dstSgId,
          dataLinks: [],
          controlLinks: [],
        });
      }
      mergedMap.get(key)!.dataLinks.push({
        sourceInstanceNaturalId: dl.sourceNode!.spfModule!.naturalId,
        sourcePortNaturalId: dl.sourcePort!.naturalId,
        destinationInstanceNaturalId: dl.destinationNode!.spfModule!.naturalId,
        destinationPortNaturalId: dl.destinationPort!.naturalId,
        isInterGraph: false,
      });
    }

    for (const cl of controlLinkRows) {
      const srcSgId = cl.sourceSubgraph!.naturalId;
      const dstSgId = cl.destSubgraph!.naturalId;
      const key = `${srcSgId}:${dstSgId}`;
      if (!mergedMap.has(key)) {
        mergedMap.set(key, {
          srcSubgraphNaturalId: srcSgId,
          dstSubgraphNaturalId: dstSgId,
          dataLinks: [],
          controlLinks: [],
        });
      }
      const intentIds = this.linkIntentIds(cl);
      mergedMap.get(key)!.controlLinks.push({
        peer1InstanceNaturalId: cl.peerNodeA!.spfModule!.naturalId,
        peer1PortNaturalId: cl.nodeAPort!.naturalId,
        peer2InstanceNaturalId: cl.peerNodeB!.spfModule!.naturalId,
        peer2PortNaturalId: cl.nodeBPort!.naturalId,
        isInterGraph: false,
        heapId: cl.heapId,
        intentIds,
      });
    }

    return [...mergedMap.values()];
  }

  private async querySubgraphPairDataLinks(
    fileSystemId: number,
  ): Promise<DataLinkRow[]> {
    // SCLU links: all cross-subgraph data links (Normal and InterUsecase).
    // In the ACDB format, cross-subgraph links appear in BOTH the per-subgraph
    // SubgraphDataChunk (as isInterGraph=true / InterUsecase) AND in the SCLU
    // SubgraphPairDataChunk. Both types must be included here so that links
    // stored as InterUsecase (from the SubgraphDataChunk dedup winning) are
    // still reproduced in the downloaded SCLU.
    return this.dataSource
      .getRepository(ENTITY_NAMES.DataLink)
      .createQueryBuilder('dl')
      .leftJoinAndSelect('dl.sourceSubgraph', 'sg')
      .leftJoinAndSelect('dl.destSubgraph', 'dest_sg')
      .leftJoinAndSelect('dl.sourceNode', 'src_node')
      .leftJoinAndSelect('src_node.spfModule', 'src_mod')
      .leftJoinAndSelect('dl.sourcePort', 'src_port')
      .leftJoinAndSelect('dl.destinationNode', 'dest_node')
      .leftJoinAndSelect('dest_node.spfModule', 'dest_mod')
      .leftJoinAndSelect('dl.destinationPort', 'dest_port')
      .where('dl.fileSystemId = :fileSystemId', {fileSystemId})
      .andWhere('dl.sourceSubgraphSystemId != dl.destSubgraphSystemId')
      .orderBy('sg.naturalId', 'ASC')
      .addOrderBy('dest_sg.naturalId', 'ASC')
      .getMany() as Promise<DataLinkRow[]>;
  }

  private async querySubgraphPairControlLinks(
    fileSystemId: number,
  ): Promise<ControlLinkRow[]> {
    // SCLU links: cross-subgraph control links that are not InterUsecase type.
    // InterUsecase links cross subgraphs but belong to the per-subgraph SubgraphDataChunk.
    return this.dataSource
      .getRepository(ENTITY_NAMES.ControlLink)
      .createQueryBuilder('cl')
      .leftJoinAndSelect('cl.sourceSubgraph', 'sg')
      .leftJoinAndSelect('cl.destSubgraph', 'dest_sg')
      .leftJoinAndSelect('cl.peerNodeA', 'peer1_node')
      .leftJoinAndSelect('peer1_node.spfModule', 'peer1_mod')
      .leftJoinAndSelect('cl.nodeAPort', 'peer1_port')
      .leftJoinAndSelect('peer1_port.allocatedIntents', 'i1')
      .leftJoinAndSelect('cl.peerNodeB', 'peer2_node')
      .leftJoinAndSelect('peer2_node.spfModule', 'peer2_mod')
      .leftJoinAndSelect('cl.nodeBPort', 'peer2_port')
      .leftJoinAndSelect('peer2_port.allocatedIntents', 'i2')
      .where('cl.fileSystemId = :fileSystemId', {fileSystemId})
      .andWhere('cl.sourceSubgraphSystemId != cl.destSubgraphSystemId')
      .andWhere('cl.linkType != :iuType', {
        iuType: CONTROL_LINK_TYPE.InterUsecase,
      })
      .orderBy('sg.naturalId', 'ASC')
      .addOrderBy('dest_sg.naturalId', 'ASC')
      .getMany() as Promise<ControlLinkRow[]>;
  }

  private async querySubgraphs(fileSystemId: number): Promise<SubgraphRow[]> {
    return this.dataSource
      .getRepository(ENTITY_NAMES.Subgraph)
      .createQueryBuilder('sg')
      .where('sg.fileSystemId = :fileSystemId', {fileSystemId})
      .orderBy('sg.naturalId', 'ASC')
      .getMany() as Promise<SubgraphRow[]>;
  }

  private async querySubgraphProperties(
    fileSystemId: number,
  ): Promise<SubgraphPropertyDataRow[]> {
    return this.dataSource
      .getRepository(ENTITY_NAMES.SubgraphPropertyData)
      .createQueryBuilder('spd')
      .leftJoinAndSelect('spd.subgraph', 'sg')
      .leftJoinAndSelect('spd.subgraphPropertyDefinition', 'def')
      .where('sg.fileSystemId = :fileSystemId', {fileSystemId})
      .orderBy('sg.naturalId', 'ASC')
      .addOrderBy('def.naturalId', 'ASC')
      .getMany() as Promise<SubgraphPropertyDataRow[]>;
  }

  private async queryModules(fileSystemId: number): Promise<SpfModuleRow[]> {
    return this.dataSource
      .getRepository(ENTITY_NAMES.SpfModule)
      .createQueryBuilder('sm')
      .leftJoinAndSelect('sm.subgraph', 'sg')
      .leftJoinAndSelect('sm.definition', 'smd')
      .leftJoinAndSelect('sm.container', 'c')
      .leftJoinAndSelect('sm.spfModulePropertiesData', 'smpd')
      .leftJoinAndSelect('smpd.propertyDefinition', 'mpd')
      .leftJoinAndSelect('sm.node', 'n')
      .leftJoinAndSelect('n.dataPorts', 'dp')
      .where('sm.fileSystemId = :fileSystemId', {fileSystemId})
      .orderBy('sg.naturalId', 'ASC')
      .addOrderBy('sm.naturalId', 'ASC')
      .getMany() as Promise<SpfModuleRow[]>;
  }

  private async queryDataLinks(fileSystemId: number): Promise<DataLinkRow[]> {
    return this.dataSource
      .getRepository(ENTITY_NAMES.DataLink)
      .createQueryBuilder('dl')
      .leftJoinAndSelect('dl.sourceSubgraph', 'sg')
      .leftJoinAndSelect('dl.destSubgraph', 'dest_sg')
      .leftJoinAndSelect('dl.sourceNode', 'src_node')
      .leftJoinAndSelect('src_node.spfModule', 'src_mod')
      .leftJoinAndSelect('dl.sourcePort', 'src_port')
      .leftJoinAndSelect('dl.destinationNode', 'dest_node')
      .leftJoinAndSelect('dest_node.spfModule', 'dest_mod')
      .leftJoinAndSelect('dl.destinationPort', 'dest_port')
      .where('dl.fileSystemId = :fileSystemId', {fileSystemId})
      .andWhere('dl.linkType IN (:...types)', {
        types: Object.values(DATA_LINK_TYPE),
      })
      .orderBy('sg.naturalId', 'ASC')
      .addOrderBy('src_mod.naturalId', 'ASC')
      .getMany() as Promise<DataLinkRow[]>;
  }

  private async queryControlLinks(
    fileSystemId: number,
  ): Promise<ControlLinkRow[]> {
    return this.dataSource
      .getRepository(ENTITY_NAMES.ControlLink)
      .createQueryBuilder('cl')
      .leftJoinAndSelect('cl.sourceSubgraph', 'sg')
      .leftJoinAndSelect('cl.destSubgraph', 'dest_sg')
      .leftJoinAndSelect('cl.peerNodeA', 'peer1_node')
      .leftJoinAndSelect('peer1_node.spfModule', 'peer1_mod')
      .leftJoinAndSelect('cl.nodeAPort', 'peer1_port')
      .leftJoinAndSelect('peer1_port.allocatedIntents', 'i1')
      .leftJoinAndSelect('cl.peerNodeB', 'peer2_node')
      .leftJoinAndSelect('peer2_node.spfModule', 'peer2_mod')
      .leftJoinAndSelect('cl.nodeBPort', 'peer2_port')
      .leftJoinAndSelect('peer2_port.allocatedIntents', 'i2')
      .where('cl.fileSystemId = :fileSystemId', {fileSystemId})
      .andWhere('cl.linkType IN (:...types)', {
        types: Object.values(CONTROL_LINK_TYPE),
      })
      .orderBy('sg.naturalId', 'ASC')
      .addOrderBy('peer1_mod.naturalId', 'ASC')
      .getMany() as Promise<ControlLinkRow[]>;
  }

  private async queryVoiceTags(
    fileSystemId: number,
  ): Promise<ModuleTagIdMapRow[]> {
    return this.dataSource
      .getRepository(ENTITY_NAMES.ModuleTagIdMap)
      .createQueryBuilder('mtim')
      .leftJoinAndSelect('mtim.module', 'sm')
      .leftJoinAndSelect('sm.subgraph', 'sg')
      .leftJoinAndSelect('mtim.tagDefinition', 'td')
      .where('sm.fileSystemId = :fileSystemId', {fileSystemId})
      .andWhere('td.isVoice = :isVoice', {isVoice: true})
      .orderBy('sg.naturalId', 'ASC')
      .addOrderBy('td.naturalId', 'ASC')
      .addOrderBy('sm.naturalId', 'ASC')
      .getMany() as Promise<ModuleTagIdMapRow[]>;
  }

  // ─── Subgraph build helpers ───────────────────────────────────────────────

  private buildPropertyMaps(rows: SubgraphPropertyDataRow[]): {
    spfMap: Map<
      number,
      Array<{propertyNaturalId: number; payload: Uint8Array}>
    >;
    driverMap: Map<
      number,
      Array<{propertyNaturalId: number; payload: Uint8Array}>
    >;
  } {
    const spfMap = new Map<
      number,
      Array<{propertyNaturalId: number; payload: Uint8Array}>
    >();
    const driverMap = new Map<
      number,
      Array<{propertyNaturalId: number; payload: Uint8Array}>
    >();

    for (const row of rows) {
      if (row.subgraph == null || row.payload == null) continue;
      const sgId = row.subgraph.naturalId;
      const isDriver =
        row.subgraphPropertyDefinition.propertyType === PROPERTY_TYPE.Driver;
      const target = isDriver ? driverMap : spfMap;
      if (!target.has(sgId)) target.set(sgId, []);
      target.get(sgId)!.push({
        propertyNaturalId: row.subgraphPropertyDefinition.naturalId,
        payload: row.payload,
      });
    }

    return {spfMap, driverMap};
  }

  private buildModuleMap(rows: SpfModuleRow[]): Map<
    number,
    Array<{
      instanceNaturalId: number;
      moduleNaturalId: number;
      containerNaturalId: number;
      maxInputPorts: number;
      maxOutputPorts: number;
      properties: Array<{propertyNaturalId: number; payload: Uint8Array}>;
    }>
  > {
    const map = new Map<
      number,
      Array<{
        instanceNaturalId: number;
        moduleNaturalId: number;
        containerNaturalId: number;
        maxInputPorts: number;
        maxOutputPorts: number;
        properties: Array<{propertyNaturalId: number; payload: Uint8Array}>;
      }>
    >();

    for (const sm of rows) {
      const sgId = sm.subgraph!.naturalId;
      if (!map.has(sgId)) map.set(sgId, []);

      const dataPorts = sm.node?.dataPorts ?? [];

      map.get(sgId)!.push({
        instanceNaturalId: sm.naturalId,
        moduleNaturalId: sm.definition!.naturalId,
        containerNaturalId: sm.container!.naturalId,
        maxInputPorts: dataPorts.filter(
          dp => dp.portIoType === PORT_IO_TYPE.Input,
        ).length,
        maxOutputPorts: dataPorts.filter(
          dp => dp.portIoType === PORT_IO_TYPE.Output,
        ).length,
        properties: (sm.spfModulePropertiesData ?? []).map(d => ({
          propertyNaturalId: d.propertyDefinition.naturalId,
          payload: d.payload,
        })),
      });
    }
    return map;
  }

  private buildDataLinkMap(rows: DataLinkRow[]): Map<
    number,
    Array<{
      sourceInstanceNaturalId: number;
      sourcePortNaturalId: number;
      destinationInstanceNaturalId: number;
      destinationPortNaturalId: number;
      isInterGraph: boolean;
    }>
  > {
    const map = new Map<
      number,
      Array<{
        sourceInstanceNaturalId: number;
        sourcePortNaturalId: number;
        destinationInstanceNaturalId: number;
        destinationPortNaturalId: number;
        isInterGraph: boolean;
      }>
    >();

    for (const dl of rows) {
      // SCLU links (cross-subgraph, non-InterUsecase) belong to SubgraphPairDataChunk, not per-subgraph blocks
      if (
        dl.sourceSubgraphSystemId !== dl.destSubgraphSystemId &&
        dl.linkType !== DATA_LINK_TYPE.InterUsecase
      )
        continue;
      const isInterGraph = dl.linkType === DATA_LINK_TYPE.InterUsecase;
      const srcSgId = dl.sourceSubgraph!.naturalId;
      if (!map.has(srcSgId)) map.set(srcSgId, []);
      const entry = {
        sourceInstanceNaturalId: dl.sourceNode!.spfModule!.naturalId,
        sourcePortNaturalId: dl.sourcePort!.naturalId,
        destinationInstanceNaturalId: dl.destinationNode!.spfModule!.naturalId,
        destinationPortNaturalId: dl.destinationPort!.naturalId,
        isInterGraph,
      };
      map.get(srcSgId)!.push(entry);

      // Cross-subgraph links appear in both source and destination subgraph blocks
      // in the original ACDB. Emit in the dest block as well when they differ.
      const destSgId = dl.destSubgraph?.naturalId;
      if (destSgId !== undefined && destSgId !== srcSgId) {
        if (!map.has(destSgId)) map.set(destSgId, []);
        map.get(destSgId)!.push(entry);
      }
    }
    return map;
  }

  private buildControlLinkMap(rows: ControlLinkRow[]): Map<
    number,
    Array<{
      peer1InstanceNaturalId: number;
      peer1PortNaturalId: number;
      peer2InstanceNaturalId: number;
      peer2PortNaturalId: number;
      isInterGraph: boolean;
      heapId: number;
      intentIds: number[];
    }>
  > {
    const map = new Map<
      number,
      Array<{
        peer1InstanceNaturalId: number;
        peer1PortNaturalId: number;
        peer2InstanceNaturalId: number;
        peer2PortNaturalId: number;
        isInterGraph: boolean;
        heapId: number;
        intentIds: number[];
      }>
    >();

    for (const cl of rows) {
      // Cross-subgraph Normal links come from SubgraphPairDataChunk and are written there.
      // Cross-subgraph InterUsecase links come from per-subgraph data (APM param
      // 0x08001061), where the original ACDB lists them in both peers' subgraphs.
      if (
        cl.sourceSubgraphSystemId !== cl.destSubgraphSystemId &&
        cl.linkType !== CONTROL_LINK_TYPE.InterUsecase
      )
        continue;

      const sgId = cl.sourceSubgraph!.naturalId;
      if (!map.has(sgId)) map.set(sgId, []);

      const intentIds = this.linkIntentIds(cl);

      const entry = {
        peer1InstanceNaturalId: cl.peerNodeA!.spfModule!.naturalId,
        peer1PortNaturalId: cl.nodeAPort!.naturalId,
        peer2InstanceNaturalId: cl.peerNodeB!.spfModule!.naturalId,
        peer2PortNaturalId: cl.nodeBPort!.naturalId,
        isInterGraph: cl.linkType === CONTROL_LINK_TYPE.InterUsecase,
        heapId: cl.heapId,
        intentIds,
      };
      map.get(sgId)!.push(entry);

      // Also emit in the peer's subgraph block, as the original ACDB does.
      const destSgId = cl.destSubgraph?.naturalId;
      if (destSgId !== undefined && destSgId !== sgId) {
        if (!map.has(destSgId)) map.set(destSgId, []);
        map.get(destSgId)!.push(entry);
      }
    }
    return map;
  }

  /**
   * A link's intents are the intents allocated on both of its ports, in
   * port A's allocation order (intent system id = upload/insert order).
   */
  private linkIntentIds(cl: ControlLinkRow): number[] {
    const portBIntentIds = new Set(
      (cl.nodeBPort?.allocatedIntents ?? []).map(i => i.naturalId),
    );
    const portAIntentIds = [...(cl.nodeAPort?.allocatedIntents ?? [])]
      .sort((a, b) => a.systemId - b.systemId)
      .map(i => i.naturalId);
    return [...new Set(portAIntentIds)].filter(id => portBIntentIds.has(id));
  }

  private buildVoiceTagMap(
    rows: ModuleTagIdMapRow[],
  ): Map<
    number,
    Array<{tagNaturalId: number; moduleInstanceNaturalId: number}>
  > {
    const map = new Map<
      number,
      Array<{tagNaturalId: number; moduleInstanceNaturalId: number}>
    >();
    for (const row of rows) {
      const sgId = row.module!.subgraph!.naturalId;
      if (!map.has(sgId)) map.set(sgId, []);
      map.get(sgId)!.push({
        tagNaturalId: row.tagDefinition!.naturalId,
        moduleInstanceNaturalId: row.module!.naturalId,
      });
    }
    return map;
  }

  // ─── Container ───────────────────────────────────────────────────────────

  async readContainerData(
    fileSystemId: number,
  ): Promise<ContainerDownloadModel[]> {
    const containers = (await this.dataSource
      .getRepository(ENTITY_NAMES.Container)
      .createQueryBuilder('c')
      .leftJoinAndSelect('c.containerPropertyData', 'cpd')
      .leftJoinAndSelect('cpd.containerProperty', 'cp')
      .where('c.fileSystemId = :fileSystemId', {fileSystemId})
      .orderBy('c.naturalId', 'ASC')
      .addOrderBy('cp.naturalId', 'ASC')
      .getMany()) as ContainerRow[];

    return containers.map(c => ({
      containerNaturalId: c.naturalId,
      properties: (c.containerPropertyData ?? [])
        .filter(cpd => cpd.containerProperty != null && cpd.payload != null)
        .map(cpd => ({
          propertyNaturalId: cpd.containerProperty.naturalId,
          payload: cpd.payload!,
        })),
    }));
  }

  // ─── Calibration ─────────────────────────────────────────────────────────

  async readCalibrationData(
    fileSystemId: number,
  ): Promise<CalibrationDataDownloadModel[]> {
    const ckvEntries = await this.fetchAllCkvEntries(fileSystemId);
    if (ckvEntries.length === 0) return [];

    const ckvIds = ckvEntries.map(e => e.systemId);
    const [valRows, paramRows] = await Promise.all([
      this.fetchCkvValues(ckvIds),
      this.fetchParametersForCkvs(ckvIds),
    ]);

    const valMap = new Map<number, CkvValuesRow[]>();
    for (const v of valRows) {
      if (!valMap.has(v.ckvSystemId)) valMap.set(v.ckvSystemId, []);
      valMap.get(v.ckvSystemId)!.push(v);
    }
    for (const ckv of ckvEntries) ckv.values = valMap.get(ckv.systemId) ?? [];

    const sortedEntries = this.sortCkvEntries(ckvEntries);
    return this.buildCalibrationModels(sortedEntries, paramRows);
  }

  private async fetchAllCkvEntries(fileSystemId: number): Promise<CkvRow[]> {
    return this.dataSource
      .getRepository(ENTITY_NAMES.Ckv)
      .createQueryBuilder('ckv')
      .leftJoinAndSelect('ckv.module', 'sm')
      .leftJoinAndSelect('sm.subgraph', 'sg')
      .where('sm.fileSystemId = :fileSystemId', {fileSystemId})
      .orderBy('sg.naturalId', 'ASC')
      .addOrderBy('sm.naturalId', 'ASC')
      .getMany() as Promise<CkvRow[]>;
  }

  private fetchCkvValues(ckvIds: number[]): Promise<CkvValuesRow[]> {
    return this.queryInChunks(ckvIds, ids =>
      this.dataSource
        .getRepository(ENTITY_NAMES.CkvValues)
        .createQueryBuilder('cv')
        .leftJoinAndSelect('cv.valueDef', 'vd')
        .leftJoinAndSelect('vd.keys', 'k')
        .where('cv.ckvSystemId IN (:...ids)', {ids}),
    ) as Promise<CkvValuesRow[]>;
  }

  private fetchParametersForCkvs(
    ckvSystemIds: number[],
  ): Promise<CkvParameterPayloadRow[]> {
    return this.queryInChunks(ckvSystemIds, ids =>
      this.dataSource
        .getRepository(ENTITY_NAMES.CkvParameterPayload)
        .createQueryBuilder('cpp')
        .leftJoinAndSelect('cpp.spfParameter', 'param')
        .where('cpp.ckvSystemId IN (:...ids)', {ids})
        .orderBy('cpp.ckvSystemId', 'ASC')
        .addOrderBy('param.naturalId', 'ASC'),
    ) as Promise<CkvParameterPayloadRow[]>;
  }

  /**
   * Execute chunked IN-clause queries in parallel to avoid SQLite variable limit (999).
   * Only needed for CKV parameter payloads — all other queries use a single fileSystemId.
   */
  private async queryInChunks<T extends ObjectLiteral>(
    ids: number[],
    buildQuery: (chunk: number[]) => SelectQueryBuilder<T>,
    chunkSize: number = this.SQLITE_MAX_VARIABLES,
  ): Promise<T[]> {
    if (ids.length === 0) return [];

    const chunks: number[][] = [];
    for (let i = 0; i < ids.length; i += chunkSize) {
      chunks.push(ids.slice(i, i + chunkSize));
    }

    const results = await Promise.all(
      chunks.map(chunk => buildQuery(chunk).getMany()),
    );
    return results.flat();
  }

  /**
   * Filtered graph key natural ids per subsystem systemId, in source order.
   * Upload assigns junction systemIds in the order the keys appear in the
   * source `filteredGraphKeys`, so systemId order reproduces that order.
   */
  private async readSubsystemFilteredKeyIds(
    subsystemRows: SubsystemRow[],
  ): Promise<Map<number, number[]>> {
    const rows = await this.queryInChunks<SubsystemFilteredKeyRow>(
      subsystemRows.map(ss => ss.systemId),
      chunk =>
        this.dataSource
          .getRepository<SubsystemFilteredKeyRow>(
            ENTITY_NAMES.SubsystemFilteredKey,
          )
          .createQueryBuilder('sfk')
          .innerJoinAndSelect('sfk.keyDefinition', 'sfkKey')
          .where('sfk.subsystemsSystemId IN (:...ids)', {ids: chunk}),
    );
    const byRowOrder = rows.toSorted((a, b) => a.systemId - b.systemId);
    const result = new Map<number, number[]>();
    for (const row of byRowOrder) {
      const keyNaturalId = requireJoined(
        row.keyDefinition?.naturalId,
        `subsystem ${row.subsystemsSystemId} filtered key`,
      );
      const list = result.get(row.subsystemsSystemId) ?? [];
      list.push(keyNaturalId);
      result.set(row.subsystemsSystemId, list);
    }
    return result;
  }

  private sortCkvEntries(entries: CkvRow[]): CkvRow[] {
    // Pre-sort each entry's values once — doing this inside the comparator
    // would sort the same array O(N log N) times instead of once per entry.
    const prepared = entries.map(e => ({
      entry: e,
      vals: [...(e.values ?? [])].sort(
        (x, y) =>
          requireJoined(
            x.valueDef?.keys?.naturalId,
            'sort key x.valueDef.keys.naturalId',
          ) -
          requireJoined(
            y.valueDef?.keys?.naturalId,
            'sort key y.valueDef.keys.naturalId',
          ),
      ),
    }));

    prepared.sort((a, b) => {
      const sgA = requireJoined(
        a.entry.module?.subgraph?.naturalId,
        'sort key a.entry.module.subgraph.naturalId',
      );
      const sgB = requireJoined(
        b.entry.module?.subgraph?.naturalId,
        'sort key b.entry.module.subgraph.naturalId',
      );
      if (sgA !== sgB) return sgA - sgB;

      const keyDiff = compareNumberArrays(
        a.vals.map(v =>
          requireJoined(
            v.valueDef?.keys?.naturalId,
            'sort key v.valueDef.keys.naturalId',
          ),
        ),
        b.vals.map(v =>
          requireJoined(
            v.valueDef?.keys?.naturalId,
            'sort key v.valueDef.keys.naturalId',
          ),
        ),
      );
      if (keyDiff !== 0) return keyDiff;
      const valDiff = compareNumberArrays(
        a.vals.map(v =>
          requireJoined(v.valueDef?.naturalId, 'sort key v.valueDef.naturalId'),
        ),
        b.vals.map(v =>
          requireJoined(v.valueDef?.naturalId, 'sort key v.valueDef.naturalId'),
        ),
      );
      if (valDiff !== 0) return valDiff;
      return (
        requireJoined(
          a.entry.module?.naturalId,
          'sort key a.entry.module.naturalId',
        ) -
        requireJoined(
          b.entry.module?.naturalId,
          'sort key b.entry.module.naturalId',
        )
      );
    });

    return prepared.map(p => p.entry);
  }

  private buildCalibrationModels(
    sortedEntries: CkvRow[],
    paramRows: CkvParameterPayloadRow[],
  ): CalibrationDataDownloadModel[] {
    const paramMap = new Map<
      number,
      Array<{
        naturalId: number;
        payload: Uint8Array;
        pidType: string;
      }>
    >();
    for (const row of paramRows) {
      if (!paramMap.has(row.ckvSystemId)) paramMap.set(row.ckvSystemId, []);
      paramMap.get(row.ckvSystemId)!.push({
        naturalId: row.spfParameter!.naturalId,
        payload: row.payload!,
        pidType: row.spfParameter!.pidType,
      });
    }

    const result: CalibrationDataDownloadModel[] = [];
    let currentSg: CalibrationDataDownloadModel | null = null;
    let currentKvCombo:
      | CalibrationDataDownloadModel['keyValueCombinations'][0]
      | null = null;
    const masterKeyTracker = new Map<number, Map<number, boolean>>();

    for (const ckv of sortedEntries) {
      const subgraphId = ckv.module!.subgraph!.naturalId;

      const vals = [...(ckv.values ?? [])].sort(
        (x, y) =>
          requireJoined(
            x.valueDef?.keys?.naturalId,
            'sort key x.valueDef.keys.naturalId',
          ) -
          requireJoined(
            y.valueDef?.keys?.naturalId,
            'sort key y.valueDef.keys.naturalId',
          ),
      );
      const keyIds = vals.map((v: CkvValuesRow) => v.valueDef!.keys.naturalId);
      const valueIds = vals.map((v: CkvValuesRow) => v.valueDef!.naturalId);

      if (!currentSg || currentSg.naturalId !== subgraphId) {
        currentSg = {
          naturalId: subgraphId,
          masterKeys: [],
          keyValueCombinations: [],
        };
        result.push(currentSg);
        currentKvCombo = null;
        masterKeyTracker.set(subgraphId, new Map());
      }

      const mkMap = masterKeyTracker.get(subgraphId)!;
      for (const val of vals) {
        const keyId = val.valueDef!.keys.naturalId;
        if (!mkMap.has(keyId)) {
          // AWSP key definitions omit isDynamic when it is false (the same
          // omit-false encoding as isVoice), so an absent value means false.
          mkMap.set(keyId, val.valueDef!.keys.isDynamic ?? false);
        }
      }

      if (
        !currentKvCombo ||
        compareNumberArrays(currentKvCombo.keyIds, keyIds) !== 0 ||
        compareNumberArrays(currentKvCombo.valueIds, valueIds) !== 0
      ) {
        currentKvCombo = {keyIds, valueIds, modules: []};
        currentSg.keyValueCombinations.push(currentKvCombo);
      }

      currentKvCombo.modules.push({
        naturalId: ckv.module!.naturalId,
        parameters: paramMap.get(ckv.systemId) ?? [],
      });
    }

    for (const sg of result) {
      const mkMap = masterKeyTracker.get(sg.naturalId)!;
      sg.masterKeys = [...mkMap.entries()]
        .sort(([a], [b]) => a - b)
        .map(([keyNaturalId, isDynamic]) => ({
          keyNaturalId: keyNaturalId,
          isDynamic,
        }));
    }

    return result;
  }

  // ─── VCPM Calibration ────────────────────────────────────────────────────────

  async readVcpmCalibrationData(
    fileSystemId: number,
  ): Promise<CalibrationDataDownloadModel[]> {
    const ckvRows = await this.fetchAllVcpmCkvEntries(fileSystemId);
    if (ckvRows.length === 0) return [];

    const vcpmCkvIds = ckvRows.map(r => r.systemId);

    const [valRows, paramRows] = await Promise.all([
      this.fetchVcpmCkvValues(vcpmCkvIds),
      this.fetchVcpmParameterPayloads(vcpmCkvIds),
    ]);

    const valMap = new Map<number, VcpmCkvValuesRow[]>();
    for (const v of valRows) {
      if (!valMap.has(v.vcpmCkvSystemId)) valMap.set(v.vcpmCkvSystemId, []);
      valMap.get(v.vcpmCkvSystemId)!.push(v);
    }
    for (const ckv of ckvRows) {
      (ckv as VcpmCkvRow & {values: VcpmCkvValuesRow[]}).values =
        valMap.get(ckv.systemId) ?? [];
    }

    const sorted = this.sortVcpmCkvEntries(ckvRows);
    return this.buildVcpmCalibrationModels(sorted, paramRows);
  }

  private async fetchAllVcpmCkvEntries(
    fileSystemId: number,
  ): Promise<VcpmCkvRow[]> {
    return this.dataSource
      .getRepository(ENTITY_NAMES.VcpmCkv)
      .createQueryBuilder('vckv')
      .innerJoinAndSelect('vckv.vcpmInstance', 'vi')
      .innerJoinAndSelect('vi.subgraph', 'sg')
      .where('sg.fileSystemId = :fileSystemId', {fileSystemId})
      .orderBy('sg.naturalId', 'ASC')
      .getMany() as Promise<VcpmCkvRow[]>;
  }

  private fetchVcpmCkvValues(
    vcpmCkvIds: number[],
  ): Promise<VcpmCkvValuesRow[]> {
    return this.queryInChunks(vcpmCkvIds, ids =>
      this.dataSource
        .getRepository(ENTITY_NAMES.VcpmCkvValues)
        .createQueryBuilder('vcv')
        .leftJoinAndSelect('vcv.valueDef', 'vd')
        .leftJoinAndSelect('vd.keys', 'k')
        .where('vcv.vcpmCkvSystemId IN (:...ids)', {ids}),
    ) as Promise<VcpmCkvValuesRow[]>;
  }

  private fetchVcpmParameterPayloads(
    vcpmCkvIds: number[],
  ): Promise<VcpmParameterPayloadRow[]> {
    return this.queryInChunks(vcpmCkvIds, ids =>
      this.dataSource
        .getRepository(ENTITY_NAMES.VcpmParameterPayload)
        .createQueryBuilder('vpp')
        .leftJoinAndSelect('vpp.vcpmParameter', 'param')
        .where('vpp.vcpmCkvSystemId IN (:...ids)', {ids})
        .orderBy('vpp.vcpmCkvSystemId', 'ASC')
        .addOrderBy('param.naturalId', 'ASC'),
    ) as Promise<VcpmParameterPayloadRow[]>;
  }

  private sortVcpmCkvEntries(entries: VcpmCkvRow[]): VcpmCkvRow[] {
    type Augmented = VcpmCkvRow & {values: VcpmCkvValuesRow[]};
    const prepared = (entries as Augmented[]).map(e => ({
      entry: e,
      vals: [...(e.values ?? [])].sort(
        (x, y) =>
          requireJoined(
            x.valueDef?.keys?.naturalId,
            'sort key x.valueDef.keys.naturalId',
          ) -
          requireJoined(
            y.valueDef?.keys?.naturalId,
            'sort key y.valueDef.keys.naturalId',
          ),
      ),
    }));

    prepared.sort((a, b) => {
      const sgA = requireJoined(
        a.entry.vcpmInstance?.subgraph?.naturalId,
        'sort key a.entry.vcpmInstance.subgraph.naturalId',
      );
      const sgB = requireJoined(
        b.entry.vcpmInstance?.subgraph?.naturalId,
        'sort key b.entry.vcpmInstance.subgraph.naturalId',
      );
      if (sgA !== sgB) return sgA - sgB;

      const keyDiff = compareNumberArrays(
        a.vals.map(v =>
          requireJoined(
            v.valueDef?.keys?.naturalId,
            'sort key v.valueDef.keys.naturalId',
          ),
        ),
        b.vals.map(v =>
          requireJoined(
            v.valueDef?.keys?.naturalId,
            'sort key v.valueDef.keys.naturalId',
          ),
        ),
      );
      if (keyDiff !== 0) return keyDiff;
      return compareNumberArrays(
        a.vals.map(v =>
          requireJoined(v.valueDef?.naturalId, 'sort key v.valueDef.naturalId'),
        ),
        b.vals.map(v =>
          requireJoined(v.valueDef?.naturalId, 'sort key v.valueDef.naturalId'),
        ),
      );
    });

    return prepared.map(p => p.entry);
  }

  private buildVcpmCalibrationModels(
    sortedEntries: VcpmCkvRow[],
    paramRows: VcpmParameterPayloadRow[],
  ): CalibrationDataDownloadModel[] {
    type Augmented = VcpmCkvRow & {values: VcpmCkvValuesRow[]};

    const paramMap = new Map<
      number,
      Array<{naturalId: number; payload: Uint8Array; pidType: string}>
    >();
    for (const row of paramRows) {
      if (!paramMap.has(row.vcpmCkvSystemId))
        paramMap.set(row.vcpmCkvSystemId, []);
      paramMap.get(row.vcpmCkvSystemId)!.push({
        naturalId: row.vcpmParameter.naturalId,
        payload: row.payload,
        pidType: row.vcpmParameter.pidType,
      });
    }

    const result: CalibrationDataDownloadModel[] = [];
    let currentSg: CalibrationDataDownloadModel | null = null;
    let currentKvCombo:
      | CalibrationDataDownloadModel['keyValueCombinations'][0]
      | null = null;
    const masterKeyTracker = new Map<number, Map<number, boolean>>();

    for (const ckv of sortedEntries as Augmented[]) {
      const subgraphId = ckv.vcpmInstance.subgraph.naturalId;
      const vals = [...(ckv.values ?? [])].sort(
        (x, y) =>
          requireJoined(
            x.valueDef?.keys?.naturalId,
            'sort key x.valueDef.keys.naturalId',
          ) -
          requireJoined(
            y.valueDef?.keys?.naturalId,
            'sort key y.valueDef.keys.naturalId',
          ),
      );

      const keyIds = vals.map(v => v.valueDef!.keys.naturalId);
      const valueIds = vals.map(v => v.valueDef!.naturalId);

      if (!currentSg || currentSg.naturalId !== subgraphId) {
        currentSg = {
          naturalId: subgraphId,
          masterKeys: [],
          keyValueCombinations: [],
        };
        result.push(currentSg);
        currentKvCombo = null;
        masterKeyTracker.set(subgraphId, new Map());
      }

      const mkMap = masterKeyTracker.get(subgraphId)!;
      for (const val of vals) {
        const keyId = val.valueDef!.keys.naturalId;
        if (!mkMap.has(keyId)) {
          // AWSP key definitions omit isDynamic when it is false (the same
          // omit-false encoding as isVoice), so an absent value means false.
          mkMap.set(keyId, val.valueDef!.keys.isDynamic ?? false);
        }
      }

      if (
        !currentKvCombo ||
        compareNumberArrays(currentKvCombo.keyIds, keyIds) !== 0 ||
        compareNumberArrays(currentKvCombo.valueIds, valueIds) !== 0
      ) {
        currentKvCombo = {keyIds, valueIds, modules: []};
        currentSg.keyValueCombinations.push(currentKvCombo);
      }

      currentKvCombo.modules.push({
        naturalId: SPF_VCPM_MODULE_ID,
        parameters: paramMap.get(ckv.systemId) ?? [],
      });
    }

    for (const sg of result) {
      const mkMap = masterKeyTracker.get(sg.naturalId)!;
      sg.masterKeys = [...mkMap.entries()]
        .sort(([a], [b]) => a - b)
        .map(([keyNaturalId, isDynamic]) => ({keyNaturalId, isDynamic}));
    }

    return result;
  }

  // ─── Tag Keys ─────────────────────────────────────────────────────────────

  async readTagKeys(fileSystemId: number): Promise<TagKeysDownloadModel[]> {
    const rows = (await this.dataSource
      .getRepository(ENTITY_NAMES.TagDefinition)
      .createQueryBuilder('td')
      .leftJoinAndSelect('td.keys', 'link')
      .leftJoinAndSelect('link.keyDefinition', 'kd')
      .where('td.fileSystemId = :fileSystemId', {fileSystemId})
      .addOrderBy('td.naturalId', 'ASC')
      // Definition key order (see fetchTagKeyLinks).
      .addOrderBy('link.systemId', 'ASC')
      .getMany()) as TagDefinitionRow[];

    return rows
      .filter(td => (td.keys ?? []).length > 0)
      .map(td => ({
        tagNaturalId: td.naturalId,
        keyIds: (td.keys ?? [])
          .filter(link => link.keyDefinition != null)
          .map(link => link.keyDefinition!.naturalId),
      }));
  }

  // ─── Tagged Modules ───────────────────────────────────────────────────────

  async readTaggedModuleData(
    fileSystemId: number,
  ): Promise<TaggedModuleDownloadModel[]> {
    const rows = (await this.dataSource
      .getRepository(ENTITY_NAMES.ModuleTagIdMap)
      .createQueryBuilder('mtim')
      .leftJoinAndSelect('mtim.module', 'sm')
      .leftJoinAndSelect('sm.subgraph', 'sg')
      .leftJoinAndSelect('sm.definition', 'def')
      .leftJoinAndSelect('mtim.tagDefinition', 'td')
      .where('sm.fileSystemId = :fileSystemId', {fileSystemId})
      .orderBy('sg.naturalId', 'ASC')
      .addOrderBy('td.naturalId', 'ASC')
      .addOrderBy('def.naturalId', 'ASC')
      .addOrderBy('sm.naturalId', 'ASC')
      .getMany()) as ModuleTagIdMapRow[];

    const result: TaggedModuleDownloadModel[] = [];
    let current: TaggedModuleDownloadModel | null = null;

    for (const row of rows) {
      const subgraphId = row.module!.subgraph!.naturalId;
      const tagId = row.tagDefinition!.naturalId;
      const isVoice = row.tagDefinition!.isVoice;

      if (
        !current ||
        current.subgraphNaturalId !== subgraphId ||
        current.tagNaturalId !== tagId
      ) {
        current = {
          subgraphNaturalId: subgraphId,
          tagNaturalId: tagId,
          isVoice,
          moduleInstances: [],
        };
        result.push(current);
      }

      current.moduleInstances.push({
        moduleNaturalId: row.module!.definition!.naturalId,
        instanceNaturalId: row.module!.naturalId,
      });
    }

    return result;
  }

  // ─── Tag Data ─────────────────────────────────────────────────────────────

  async readTagData(fileSystemId: number): Promise<TagDataDownloadModel[]> {
    const baseRows = await this.fetchModuleTagIdMapRows(fileSystemId);
    if (baseRows.length === 0) return [];

    const mapIds = baseRows.map(r => r.systemId);
    const tkvRows = await this.fetchTkvsByMapIds(mapIds);
    if (tkvRows.length === 0) return [];

    const tkvMap = new Map<number, TkvRow[]>();
    for (const tkv of tkvRows) {
      if (!tkvMap.has(tkv.moduleTagIdMapSystemId))
        tkvMap.set(tkv.moduleTagIdMapSystemId, []);
      tkvMap.get(tkv.moduleTagIdMapSystemId)!.push(tkv);
    }
    for (const row of baseRows) row.tkvs = tkvMap.get(row.systemId) ?? [];

    const tkvIds = tkvRows.map(t => t.systemId);
    const [tkvValRows, paramRows] = await Promise.all([
      this.fetchTkvValues(tkvIds),
      tkvIds.length > 0
        ? this.fetchTkvParameterPayloads(tkvIds)
        : Promise.resolve([]),
    ]);

    const tkvValMap = new Map<number, TkvValuesRow[]>();
    for (const v of tkvValRows) {
      if (!tkvValMap.has(v.tkvSystemId)) tkvValMap.set(v.tkvSystemId, []);
      tkvValMap.get(v.tkvSystemId)!.push(v);
    }
    for (const tkv of tkvRows) tkv.values = tkvValMap.get(tkv.systemId) ?? [];

    return this.buildTagDataModels(baseRows, paramRows);
  }

  /**
   * The tag key links of a file in tag definition key order.
   *
   * Links have no order column: the bulk inserter writes each tag's links in
   * the AWSP `keys[]` order with increasing system ids, so system id order is
   * definition order. Upload reads MTLU vectors positionally in that order, so
   * MTKL, MTLU and AWSP keys must all be written in it.
   */
  private fetchTagKeyLinks(fileSystemId: number): Promise<TagKeyDefLinkRow[]> {
    return this.dataSource
      .getRepository(ENTITY_NAMES.TagKeyDefLink)
      .createQueryBuilder('link')
      .innerJoinAndSelect('link.keyDefinition', 'key')
      .innerJoin('link.tagDefinition', 'td')
      .where('td.fileSystemId = :fileSystemId', {fileSystemId})
      .orderBy('link.tagDefinitionSystemId', 'ASC')
      .addOrderBy('link.systemId', 'ASC')
      .getMany() as Promise<TagKeyDefLinkRow[]>;
  }

  private async fetchModuleTagIdMapRows(
    fileSystemId: number,
  ): Promise<ModuleTagIdMapRow[]> {
    return this.dataSource
      .getRepository(ENTITY_NAMES.ModuleTagIdMap)
      .createQueryBuilder('mtim')
      .leftJoinAndSelect('mtim.module', 'sm')
      .leftJoinAndSelect('sm.subgraph', 'sg')
      .leftJoinAndSelect('mtim.tagDefinition', 'td')
      .where('sm.fileSystemId = :fileSystemId', {fileSystemId})
      .orderBy('sg.naturalId', 'ASC')
      .addOrderBy('td.naturalId', 'ASC')
      .getMany() as Promise<ModuleTagIdMapRow[]>;
  }

  private fetchTkvsByMapIds(mapIds: number[]): Promise<TkvRow[]> {
    return this.queryInChunks(mapIds, ids =>
      this.dataSource
        .getRepository(ENTITY_NAMES.Tkv)
        .createQueryBuilder('tkv')
        .where('tkv.moduleTagIdMapSystemId IN (:...ids)', {ids}),
    ) as Promise<TkvRow[]>;
  }

  /**
   * TKV values with each TKV's values in its tag's definition key order: MTLU
   * vectors are positional against it.
   *
   * Ordered by tag key link system id (definition order, see fetchTagKeyLinks).
   * The link is left-joined (and mapped onto
   * `tagKeyLink`) so a value whose key isn't one of the tag's keys is still
   * returned and can be reported instead of silently dropped.
   */
  private fetchTkvValues(tkvIds: number[]): Promise<TkvValuesRow[]> {
    return this.queryInChunks(tkvIds, ids =>
      this.dataSource
        .getRepository(ENTITY_NAMES.TkvValues)
        .createQueryBuilder('tv')
        .leftJoinAndSelect('tv.valueDef', 'vd')
        .leftJoinAndSelect('vd.keys', 'k')
        .innerJoin('tv.tkv', 'tkv')
        .innerJoin('tkv.moduleTagIdMapRow', 'mtim')
        .leftJoinAndMapOne(
          'tv.tagKeyLink',
          ENTITY_NAMES.TagKeyDefLink,
          'link',
          'link.tagDefinitionSystemId = mtim.tagDefinitionSystemId AND link.keyReferenceSystemId = vd.keySystemId',
        )
        .where('tv.tkvSystemId IN (:...ids)', {ids})
        .orderBy('tv.tkvSystemId', 'ASC')
        .addOrderBy('link.systemId', 'ASC'),
    ) as Promise<TkvValuesRow[]>;
  }

  private fetchTkvParameterPayloads(
    tkvSystemIds: number[],
  ): Promise<TkvParameterPayloadRow[]> {
    return this.queryInChunks(tkvSystemIds, ids =>
      this.dataSource
        .getRepository(ENTITY_NAMES.TkvParameterPayload)
        .createQueryBuilder('tpp')
        .leftJoinAndSelect('tpp.spfParameter', 'param')
        .where('tpp.tkvSystemId IN (:...ids)', {ids})
        .orderBy('tpp.tkvSystemId', 'ASC')
        .addOrderBy('param.naturalId', 'ASC'),
    ) as Promise<TkvParameterPayloadRow[]>;
  }

  private buildTagDataModels(
    rows: ModuleTagIdMapRow[],
    paramRows: TkvParameterPayloadRow[],
  ): TagDataDownloadModel[] {
    const paramMap = new Map<
      number,
      Array<{naturalId: number; payload: Uint8Array}>
    >();
    for (const row of paramRows) {
      if (!paramMap.has(row.tkvSystemId)) paramMap.set(row.tkvSystemId, []);
      paramMap.get(row.tkvSystemId)!.push({
        naturalId: row.spfParameter!.naturalId,
        payload: row.payload!,
      });
    }

    const result: TagDataDownloadModel[] = [];
    let current: TagDataDownloadModel | null = null;

    for (const row of rows) {
      const subgraphId = row.module!.subgraph!.naturalId;
      const tagId = row.tagDefinition!.naturalId;

      if (
        !current ||
        current.subgraphNaturalId !== subgraphId ||
        current.tagNaturalId !== tagId
      ) {
        current = {
          subgraphNaturalId: subgraphId,
          tagNaturalId: tagId,
          // Set from the TKVs below; every TKV of the tag must agree on it.
          numTagKeyValues: -1,
          tkvs: [],
        };
        result.push(current);
      }

      for (const tkv of row.tkvs ?? []) {
        // Already in the tag's key order (see fetchTkvValues).
        const vals = tkv.values ?? [];
        assertValuesAreTagKeys(
          vals,
          () =>
            `tag 0x${tagId.toString(16)} in subgraph 0x${subgraphId.toString(16)}`,
        );
        const tagKeyValues = vals.map(v => v.valueDef!.naturalId);
        if (current.numTagKeyValues === -1) {
          current.numTagKeyValues = tagKeyValues.length;
        } else if (current.numTagKeyValues !== tagKeyValues.length) {
          throw new Error(
            `Save: tag 0x${tagId.toString(16)} in subgraph 0x${subgraphId.toString(16)} has TKVs with ${current.numTagKeyValues} and ${tagKeyValues.length} key values.`,
          );
        }

        current.tkvs.push({
          tagKeyValues,
          modules: [
            {
              naturalId: row.module!.naturalId,
              parameters: paramMap.get(tkv.systemId) ?? [],
            },
          ],
        });
      }
    }

    return result.filter((m: TagDataDownloadModel) => m.tkvs.length > 0);
  }

  // ─── Driver Calibration ───────────────────────────────────────────────────

  async readDriverCalibrationData(
    fileSystemId: number,
  ): Promise<DriverCalibrationDownloadModel[]> {
    const dkvEntries = await this.fetchAllDkvEntries(fileSystemId);
    if (dkvEntries.length === 0) return [];

    const dkvIds = dkvEntries.map(e => e.systemId);
    const [valRows, paramRows] = await Promise.all([
      this.fetchDkvValues(dkvIds),
      this.fetchParametersForDkvs(dkvIds),
    ]);

    const valMap = new Map<number, DkvValuesRow[]>();
    for (const v of valRows) {
      if (!valMap.has(v.dkvSystemId)) valMap.set(v.dkvSystemId, []);
      valMap.get(v.dkvSystemId)!.push(v);
    }
    for (const dkv of dkvEntries) dkv.values = valMap.get(dkv.systemId) ?? [];

    return this.buildDriverCalibrationModels(dkvEntries, paramRows);
  }

  private async fetchAllDkvEntries(fileSystemId: number): Promise<DkvRow[]> {
    return this.dataSource
      .getRepository(ENTITY_NAMES.Dkv)
      .createQueryBuilder('dkv')
      .leftJoinAndSelect('dkv.driverModule', 'dm')
      .leftJoinAndSelect('dm.definition', 'dmd')
      .where('dm.fileSystemId = :fileSystemId', {fileSystemId})
      .orderBy('dmd.naturalId', 'ASC')
      .addOrderBy('dkv.systemId', 'ASC')
      .getMany() as Promise<DkvRow[]>;
  }

  private fetchDkvValues(dkvIds: number[]): Promise<DkvValuesRow[]> {
    return this.queryInChunks(dkvIds, ids =>
      this.dataSource
        .getRepository(ENTITY_NAMES.DkvValues)
        .createQueryBuilder('dv')
        .leftJoinAndSelect('dv.valueDef', 'vd')
        .leftJoinAndSelect('vd.keys', 'k')
        .where('dv.dkvSystemId IN (:...ids)', {ids}),
    ) as Promise<DkvValuesRow[]>;
  }

  private fetchParametersForDkvs(
    dkvSystemIds: number[],
  ): Promise<DkvParameterPayloadRow[]> {
    return this.queryInChunks(dkvSystemIds, ids =>
      this.dataSource
        .getRepository(ENTITY_NAMES.DkvParameterPayload)
        .createQueryBuilder('dpp')
        .leftJoinAndSelect('dpp.driverParameter', 'dmpd')
        .where('dpp.dkvSystemId IN (:...ids)', {ids})
        .orderBy('dpp.dkvSystemId', 'ASC')
        .addOrderBy('dmpd.naturalId', 'ASC'),
    ) as Promise<DkvParameterPayloadRow[]>;
  }

  private buildDriverCalibrationModels(
    dkvEntries: DkvRow[],
    paramRows: DkvParameterPayloadRow[],
  ): DriverCalibrationDownloadModel[] {
    // Build param map: dkvSystemId → sorted parameters
    const paramMap = new Map<
      number,
      Array<{naturalId: number; payload: Uint8Array}>
    >();
    for (const row of paramRows) {
      if (!paramMap.has(row.dkvSystemId)) paramMap.set(row.dkvSystemId, []);
      if (row.payload) {
        paramMap.get(row.dkvSystemId)!.push({
          naturalId: row.driverParameter!.naturalId,
          payload: row.payload,
        });
      }
    }

    // Group by (moduleDefinitionId, keyIds-signature)
    const groupMap = new Map<string, DriverCalibrationDownloadModel>();
    const groupOrder: string[] = [];

    for (const dkv of dkvEntries) {
      const moduleDefinitionId = requireJoined(
        dkv.driverModule?.definition?.naturalId,
        `Driver CKV systemId=${dkv.systemId} module definition`,
      );

      const vals = [...(dkv.values ?? [])].sort(
        (a, b) =>
          requireJoined(
            a.valueDef?.keys?.naturalId,
            'sort key a.valueDef.keys.naturalId',
          ) -
          requireJoined(
            b.valueDef?.keys?.naturalId,
            'sort key b.valueDef.keys.naturalId',
          ),
      );
      const keyIds = vals.map(v => v.valueDef!.keys.naturalId);
      const valueIds = vals.map(v => v.valueDef!.naturalId);

      const groupKey = `${moduleDefinitionId}:${keyIds.join(',')}`;

      if (!groupMap.has(groupKey)) {
        groupMap.set(groupKey, {
          naturalId: moduleDefinitionId,
          keyIds,
          ckvs: [],
        });
        groupOrder.push(groupKey);
      }

      const parameters = paramMap.get(dkv.systemId) ?? [];
      if (parameters.length > 0) {
        groupMap.get(groupKey)!.ckvs.push({valueIds, parameters});
      }
    }

    // Sort groups: moduleDefinitionId ASC, then keyIds lex ASC
    const result = groupOrder.map(k => groupMap.get(k)!);
    result.sort((a, b) => {
      if (a.naturalId !== b.naturalId) {
        return a.naturalId - b.naturalId;
      }
      return compareNumberArrays(a.keyIds, b.keyIds);
    });

    // Sort CKVs within each group: valueIds lex ASC
    for (const group of result) {
      group.ckvs.sort((a, b) => compareNumberArrays(a.valueIds, b.valueIds));
    }

    return result;
  }

  async readKeyDefinitions(
    fileSystemId: number,
  ): Promise<KeyDefinitionDownloadModel[]> {
    const [keyRows, valueRows] = await Promise.all([
      this.dataSource
        .getRepository(ENTITY_NAMES.KeyDefinition)
        .createQueryBuilder('k')
        .where('k.fileSystemId = :fileSystemId', {fileSystemId})
        // systemId = upload order, so save writes definitions as uploaded.
        .orderBy('k.systemId', 'ASC')
        .getMany() as Promise<KeyDefinitionRow[]>,
      this.dataSource
        .getRepository(ENTITY_NAMES.ValueDefinition)
        .createQueryBuilder('v')
        .innerJoin('v.keys', 'k')
        .where('k.fileSystemId = :fileSystemId', {fileSystemId})
        .orderBy('k.naturalId', 'ASC')
        .addOrderBy('v.naturalId', 'ASC')
        .getMany() as Promise<ValueDefinitionRow[]>,
    ]);

    const valuesMap = new Map<number, ValueDefinitionDownloadModel[]>();
    for (const row of valueRows) {
      if (!valuesMap.has(row.keySystemId)) {
        valuesMap.set(row.keySystemId, []);
      }
      valuesMap.get(row.keySystemId)!.push({
        valueNaturalId: row.naturalId,
        name: row.name,
        description: row.description ?? undefined,
        enumMember: row.enumMember ?? undefined,
        specialValue: row.specialValue ?? undefined,
      });
    }

    return keyRows.map(row => ({
      keyNaturalId: row.naturalId,
      name: row.name,
      description: row.description ?? undefined,
      isVoice: row.isVoice == null ? undefined : Boolean(row.isVoice),
      isDynamic: row.isDynamic == null ? undefined : Boolean(row.isDynamic),
      isCalibrationKey:
        row.isCalibrationKey == null
          ? undefined
          : Boolean(row.isCalibrationKey),
      isGraphKey: row.isGraphKey == null ? undefined : Boolean(row.isGraphKey),
      isSpfKey: row.isSpfKey == null ? undefined : Boolean(row.isSpfKey),
      enumName: row.enumName ?? undefined,
      enumMember: row.enumMember ?? undefined,
      calKeyEnumMember: row.calKeyEnumMember ?? undefined,
      graphKeyEnumMember: row.graphKeyEnumMember ?? undefined,
      specialityKeyValue: row.specialityKeyValue ?? undefined,
      values: valuesMap.get(row.systemId) ?? [],
    }));
  }

  async readTagDefinitions(
    fileSystemId: number,
  ): Promise<TagDefinitionDownloadModel[]> {
    const [tagRows, linkRows] = await Promise.all([
      this.dataSource
        .getRepository(ENTITY_NAMES.TagDefinition)
        .createQueryBuilder('td')
        .where('td.fileSystemId = :fileSystemId', {fileSystemId})
        // systemId = upload order, so save writes definitions as uploaded.
        .orderBy('td.systemId', 'ASC')
        .getMany() as Promise<TagDefinitionRow[]>,
      this.fetchTagKeyLinks(fileSystemId),
    ]);

    const linksMap = new Map<number, TagKeyDownloadModel[]>();
    for (const link of linkRows) {
      if (!linksMap.has(link.tagDefinitionSystemId)) {
        linksMap.set(link.tagDefinitionSystemId, []);
      }
      linksMap.get(link.tagDefinitionSystemId)!.push({
        keyNaturalId: link.keyDefinition!.naturalId,
        keyName: link.keyDefinition!.name,
        enumValue: link.tagEnumValue ?? undefined,
      });
    }

    return tagRows.map(row => ({
      tagNaturalId: row.naturalId,
      name: row.name,
      description: row.description ?? undefined,
      isVoice: Boolean(row.isVoice),
      isSpfTag: row.isSpfTag == null ? undefined : Boolean(row.isSpfTag),
      enumName: row.cHeaderEnumName ?? undefined,
      enumMember: row.cHeaderEnumValue ?? undefined,
      supportedKeys: linksMap.get(row.systemId) ?? [],
    }));
  }

  async readSpfModuleDefinitions(
    fileSystemId: number,
  ): Promise<SpfModuleDefinitionDownloadModel[]> {
    const [
      moduleRows,
      paramRows,
      portGroupRows,
      portDefRows,
      staticPortRows,
      staticIntentRows,
      dynamicIntentRows,
      containerTypeLinkRows,
    ] = await Promise.all([
      this.dataSource
        .getRepository(ENTITY_NAMES.SpfModuleDefinition)
        .createQueryBuilder('def')
        .leftJoinAndSelect('def.processor', 'pd')
        .where('def.fileSystemId = :fileSystemId', {fileSystemId})
        // systemId = upload order, so save writes definitions as uploaded.
        .orderBy('def.systemId', 'ASC')
        .getMany() as Promise<SpfModuleDefinitionRow[]>,
      this.dataSource
        .getRepository(ENTITY_NAMES.SpfModuleParameterDefinition)
        .createQueryBuilder('param')
        .innerJoin('param.spfModuleDefinition', 'def')
        .leftJoinAndSelect('param.parameterAttributes', 'pattr')
        .where('def.fileSystemId = :fileSystemId', {fileSystemId})
        .orderBy('param.spfModuleDefinitionSystemId', 'ASC')
        .addOrderBy('param.systemId', 'ASC')
        .getMany() as Promise<SpfModuleParameterDefinitionRow[]>,
      this.dataSource
        .getRepository(ENTITY_NAMES.DataPortGroup)
        .createQueryBuilder('pg')
        .innerJoin('pg.moduleDefinition', 'def')
        .where('def.fileSystemId = :fileSystemId', {fileSystemId})
        .orderBy('pg.moduleDefinitionSystemId', 'ASC')
        .getMany() as Promise<DataPortGroupRow[]>,
      this.dataSource
        .getRepository(ENTITY_NAMES.DataPortDefinition)
        .createQueryBuilder('port')
        .innerJoin('port.dataPortGroup', 'pg')
        .innerJoin('pg.moduleDefinition', 'def')
        .where('def.fileSystemId = :fileSystemId', {fileSystemId})
        .orderBy('port.dataPortGroupSystemId', 'ASC')
        .addOrderBy('port.naturalId', 'ASC')
        .getMany() as Promise<DataPortDefinitionRow[]>,
      this.dataSource
        .getRepository(ENTITY_NAMES.StaticControlPortDefinition)
        .createQueryBuilder('sp')
        .innerJoin('sp.moduleDefinition', 'def')
        .where('def.fileSystemId = :fileSystemId', {fileSystemId})
        .orderBy('sp.moduleDefinitionSystemId', 'ASC')
        .addOrderBy('sp.systemId', 'ASC')
        .getMany() as Promise<StaticControlPortDefinitionRow[]>,
      this.dataSource
        .getRepository(ENTITY_NAMES.StaticIntentDefinition)
        .createQueryBuilder('si')
        .innerJoin('si.staticControlPortDefinition', 'sp')
        .innerJoin('sp.moduleDefinition', 'def')
        .where('def.fileSystemId = :fileSystemId', {fileSystemId})
        .orderBy('si.staticControlPortDefinitionSystemId', 'ASC')
        .addOrderBy('si.systemId', 'ASC')
        .getMany() as Promise<StaticIntentDefinitionRow[]>,
      this.dataSource
        .getRepository(ENTITY_NAMES.DynamicIntentDefinition)
        .createQueryBuilder('di')
        .innerJoin('di.moduleDefinition', 'def')
        .where('def.fileSystemId = :fileSystemId', {fileSystemId})
        .orderBy('di.moduleDefinitionSystemId', 'ASC')
        .addOrderBy('di.systemId', 'ASC')
        .getMany() as Promise<DynamicIntentDefinitionRow[]>,
      this.dataSource
        .getRepository('ModuleDefinitionContainerTypeLink')
        .createQueryBuilder('link')
        .innerJoinAndSelect('link.containerType', 'ct')
        .innerJoin('link.moduleDefinition', 'def')
        .where('def.fileSystemId = :fileSystemId', {fileSystemId})
        .orderBy('link.moduleDefinitionSystemId', 'ASC')
        .addOrderBy('link.systemId', 'ASC')
        .getMany() as Promise<ModuleDefinitionContainerTypeLinkRow[]>,
    ]);

    const paramsMap = this.buildSpfParamsMap(paramRows);
    const dataPortsMap = this.buildDataPortsMap(portDefRows);
    const portGroupsMap = this.buildPortGroupsMap(portGroupRows, dataPortsMap);
    const staticIntentsMap = this.buildStaticIntentsMap(staticIntentRows);
    const staticPortsMap = this.buildStaticPortsMap(
      staticPortRows,
      staticIntentsMap,
    );
    const dynamicIntentsMap = this.buildDynamicIntentsMap(dynamicIntentRows);
    const containerTypeIdsMap = this.buildContainerTypeIdsMap(
      containerTypeLinkRows,
    );

    return moduleRows.map(row => ({
      naturalId: row.naturalId,
      name: row.name,
      displayName: row.displayName ?? undefined,
      description: row.description ?? undefined,
      groupName: row.groupName ?? undefined,
      replacedBy: row.replacedBy ?? undefined,
      builtIn: row.builtIn === true ? true : undefined,
      isOffloadable: row.isOffloadable ?? undefined,
      hasNeuralNetParam: row.hasNeuralNetParam ?? undefined,
      majorModuleType: row.majorModuleType ?? undefined,
      searchKeys: row.modSearchKeys ?? undefined,
      stackSize: row.stackSize ?? undefined,
      params: paramsMap.get(row.systemId) ?? [],
      portGroups: portGroupsMap.get(row.systemId) ?? [],
      staticControlPorts: staticPortsMap.get(row.systemId) ?? [],
      dynamicIntents: dynamicIntentsMap.get(row.systemId) ?? [],
      supportedProcessorIds:
        row.processor?.naturalId != null ? [row.processor.naturalId] : [],
      supportedContainerTypes: containerTypeIdsMap.get(row.systemId) ?? [],
    }));
  }

  private buildSpfParamsMap(
    rows: SpfModuleParameterDefinitionRow[],
  ): Map<number, SpfParamDefDownloadModel[]> {
    const map = new Map<number, SpfParamDefDownloadModel[]>();
    for (const row of rows) {
      if (!map.has(row.spfModuleDefinitionSystemId))
        map.set(row.spfModuleDefinitionSystemId, []);
      map.get(row.spfModuleDefinitionSystemId)!.push({
        paramNaturalId: row.naturalId,
        name: row.name ?? undefined,
        description: row.description ?? undefined,
        maxSize: row.maxSize ?? undefined,
        pidType: row.pidType,
        elementsStructure: requireJoined(
          row.elementsStructure,
          `SPF param 0x${row.naturalId.toString(16)} elements`,
        ),
        isReadOnly: Boolean(row.isReadOnly),
        isHidden: row.isHidden === true ? true : undefined,
        deprecated: row.deprecated ?? undefined,
        toolPolicies: row.toolPolicies ?? undefined,
        copySrcParamNaturalId: row.copySrcParamNaturalId ?? undefined,
        flagAttributes: (row.parameterAttributes ?? []).map(a => ({
          name: a.name,
          value: a.value,
        })),
      });
    }
    return map;
  }

  private buildDataPortsMap(
    rows: DataPortDefinitionRow[],
  ): Map<number, DataPortDownloadModel[]> {
    const map = new Map<number, DataPortDownloadModel[]>();
    for (const row of rows) {
      if (!map.has(row.dataPortGroupSystemId))
        map.set(row.dataPortGroupSystemId, []);
      map.get(row.dataPortGroupSystemId)!.push({
        portNaturalId: row.naturalId,
        name: row.name ?? undefined,
      });
    }
    return map;
  }

  private buildPortGroupsMap(
    rows: DataPortGroupRow[],
    dataPortsMap: Map<number, DataPortDownloadModel[]>,
  ): Map<number, DataPortGroupDownloadModel[]> {
    const map = new Map<number, DataPortGroupDownloadModel[]>();
    for (const row of rows) {
      if (!map.has(row.moduleDefinitionSystemId))
        map.set(row.moduleDefinitionSystemId, []);
      map.get(row.moduleDefinitionSystemId)!.push({
        maxPortCount: row.maxAllowedPortCount,
        portIoType: row.portIoType === PORT_IO_TYPE.Input ? 'Input' : 'Output',
        ports: dataPortsMap.get(row.systemId) ?? [],
      });
    }
    return map;
  }

  private buildStaticIntentsMap(
    rows: StaticIntentDefinitionRow[],
  ): Map<number, StaticIntentDownloadModel[]> {
    const map = new Map<number, StaticIntentDownloadModel[]>();
    for (const row of rows) {
      if (!map.has(row.staticControlPortDefinitionSystemId))
        map.set(row.staticControlPortDefinitionSystemId, []);
      map.get(row.staticControlPortDefinitionSystemId)!.push({
        intentNaturalId: row.naturalId,
        name: row.name ?? undefined,
        maxPortCount: row.maxPortCount ?? undefined,
      });
    }
    return map;
  }

  private buildStaticPortsMap(
    rows: StaticControlPortDefinitionRow[],
    staticIntentsMap: Map<number, StaticIntentDownloadModel[]>,
  ): Map<number, StaticControlPortDownloadModel[]> {
    const map = new Map<number, StaticControlPortDownloadModel[]>();
    for (const row of rows) {
      if (!map.has(row.moduleDefinitionSystemId))
        map.set(row.moduleDefinitionSystemId, []);
      map.get(row.moduleDefinitionSystemId)!.push({
        portNaturalId: row.naturalId,
        portName: row.portName ?? undefined,
        intents: staticIntentsMap.get(row.systemId) ?? [],
      });
    }
    return map;
  }

  private buildDynamicIntentsMap(
    rows: DynamicIntentDefinitionRow[],
  ): Map<number, DynamicIntentDownloadModel[]> {
    const map = new Map<number, DynamicIntentDownloadModel[]>();
    for (const row of rows) {
      if (!map.has(row.moduleDefinitionSystemId))
        map.set(row.moduleDefinitionSystemId, []);
      map.get(row.moduleDefinitionSystemId)!.push({
        intentNaturalId: row.naturalId,
        name: row.name ?? undefined,
        maxPort: row.maxPort ?? undefined,
      });
    }
    return map;
  }

  private buildContainerTypeIdsMap(
    links: ModuleDefinitionContainerTypeLinkRow[],
  ): Map<number, number[]> {
    const map = new Map<number, number[]>();
    for (const link of links) {
      if (!map.has(link.moduleDefinitionSystemId))
        map.set(link.moduleDefinitionSystemId, []);
      map.get(link.moduleDefinitionSystemId)!.push(link.containerType!.value);
    }
    return map;
  }

  async readDriverModuleDefinitions(
    fileSystemId: number,
  ): Promise<DriverModuleDefinitionDownloadModel[]> {
    const [moduleRows, paramRows] = await Promise.all([
      this.dataSource
        .getRepository(ENTITY_NAMES.DriverModuleDefinition)
        .createQueryBuilder('def')
        .where('def.fileSystemId = :fileSystemId', {fileSystemId})
        .orderBy('def.naturalId', 'ASC')
        .getMany() as Promise<DriverModuleDefinitionRow[]>,
      this.dataSource
        .getRepository(ENTITY_NAMES.DriverModuleParameterDefinition)
        .createQueryBuilder('param')
        .innerJoin('param.driverModuleDefinition', 'def')
        .where('def.fileSystemId = :fileSystemId', {fileSystemId})
        .orderBy('param.driverModuleDefinitionSystemId', 'ASC')
        .addOrderBy('param.naturalId', 'ASC')
        .getMany() as Promise<DriverModuleParameterDefinitionRow[]>,
    ]);

    const paramsMap = new Map<number, DriverParamDefDownloadModel[]>();
    for (const row of paramRows) {
      if (!paramsMap.has(row.driverModuleDefinitionSystemId))
        paramsMap.set(row.driverModuleDefinitionSystemId, []);
      paramsMap.get(row.driverModuleDefinitionSystemId)!.push({
        naturalId: row.naturalId,
        name: row.name ?? undefined,
        description: row.description ?? undefined,
        maxSize: row.maxSize ?? undefined,
        paramStructure: row.paramStructure,
      });
    }

    return moduleRows.map(row => ({
      naturalId: row.naturalId,
      name: row.name,
      displayName: row.displayName ?? undefined,
      description: row.description ?? undefined,
      groupName: row.groupName ?? undefined,
      params: paramsMap.get(row.systemId) ?? [],
    }));
  }

  async readVcpmModuleDefinitions(
    fileSystemId: number,
  ): Promise<VcpmModuleDefinitionDownloadModel[]> {
    const [moduleRows, paramRows] = await Promise.all([
      this.dataSource
        .getRepository(ENTITY_NAMES.VcpmModuleDefinition)
        .createQueryBuilder('def')
        .where('def.fileSystemId = :fileSystemId', {fileSystemId})
        .orderBy('def.naturalId', 'ASC')
        .getMany() as Promise<VcpmModuleDefinitionRow[]>,
      this.dataSource
        .getRepository(ENTITY_NAMES.VcpmModuleParameterDefinition)
        .createQueryBuilder('param')
        .innerJoin('param.vcpmModuleDefinition', 'def')
        .where('def.fileSystemId = :fileSystemId', {fileSystemId})
        .orderBy('param.vcpmModuleDefinitionSystemId', 'ASC')
        .addOrderBy('param.naturalId', 'ASC')
        .getMany() as Promise<VcpmModuleParameterDefinitionRow[]>,
    ]);

    const paramsMap = new Map<number, VcpmParamDefDownloadModel[]>();
    for (const row of paramRows) {
      if (!paramsMap.has(row.vcpmModuleDefinitionSystemId))
        paramsMap.set(row.vcpmModuleDefinitionSystemId, []);
      paramsMap.get(row.vcpmModuleDefinitionSystemId)!.push({
        naturalId: row.naturalId,
        name: row.name ?? undefined,
        description: row.description ?? undefined,
        maxSize: row.maxSize ?? undefined,
        pidType: row.pidType,
        paramStructure: row.elementsStructure,
        toolPolicies: row.toolPolicies ?? undefined,
        deprecated: row.deprecated ?? undefined,
        isReadOnly: row.isReadOnly,
      });
    }

    return moduleRows.map(row => ({
      naturalId: row.naturalId,
      name: row.name,
      displayName: row.displayName ?? undefined,
      description: row.description ?? undefined,
      replacedBy: row.replacedBy ?? undefined,
      params: paramsMap.get(row.systemId) ?? [],
    }));
  }

  async readSpfPropertyDefinitions(
    fileSystemId: number,
  ): Promise<SpfPropertyDefinitionDownloadModel[]> {
    const [subgraphRows, containerRows] = await Promise.all([
      this.dataSource
        .getRepository(ENTITY_NAMES.SubgraphPropertyDefinition)
        .createQueryBuilder('sp')
        .where('sp.fileSystemId = :fileSystemId', {fileSystemId})
        .andWhere('sp.propertyType = :propertyType', {
          propertyType: PROPERTY_TYPE.Spf,
        })
        .getMany() as Promise<SubgraphPropertyRow[]>,
      this.dataSource
        .getRepository(ENTITY_NAMES.ContainerProperty)
        .createQueryBuilder('cp')
        .where('cp.fileSystemId = :fileSystemId', {fileSystemId})
        .getMany() as Promise<ContainerPropertyRow[]>,
    ]);

    // Upload gives subgraph and container properties one shared systemId sequence in
    // AWSP source order, so merging both tables by systemId rebuilds that order.
    const entries: {
      systemId: number;
      model: SpfPropertyDefinitionDownloadModel;
    }[] = [
      ...subgraphRows.map(row => ({
        systemId: row.systemId,
        model: {
          propertyNaturalId: row.naturalId,
          name: row.name,
          description: row.description ?? undefined,
          maxSize: row.maxSize ?? undefined,
          elementsStructure: requireJoined(
            row.elementsStructure,
            `Subgraph property 0x${row.naturalId.toString(16)} elements`,
          ),
          categoryName: row.categoryName ?? 'SG_CFG',
          isVoice: Boolean(row.isVoice),
        },
      })),
      ...containerRows.map(row => ({
        systemId: row.systemId,
        model: {
          propertyNaturalId: row.naturalId,
          name: row.name,
          description: row.description ?? undefined,
          maxSize: row.maxSize ?? undefined,
          elementsStructure: requireJoined(
            row.elementsStructure,
            `Container property 0x${row.naturalId.toString(16)} elements`,
          ),
          categoryName: 'CONTAINTER_CFG',
        },
      })),
    ];

    return entries
      .toSorted((a, b) => a.systemId - b.systemId)
      .map(entry => entry.model);
  }

  async readDriverPropertyDefinitions(
    fileSystemId: number,
  ): Promise<DriverPropertyDefinitionDownloadModel[]> {
    const rows = (await this.dataSource
      .getRepository(ENTITY_NAMES.SubgraphPropertyDefinition)
      .createQueryBuilder('sp')
      .where('sp.fileSystemId = :fileSystemId', {fileSystemId})
      .andWhere('sp.propertyType = :propertyType', {
        propertyType: PROPERTY_TYPE.Driver,
      })
      .orderBy('sp.naturalId', 'ASC')
      .getMany()) as SubgraphPropertyRow[];

    return rows.map(row => ({
      propertyNaturalId: row.naturalId,
      name: row.name,
      description: row.description ?? undefined,
      maxSize: row.maxSize ?? undefined,
      propertyStructure: requireJoined(
        row.elementsStructure,
        `Driver property 0x${row.naturalId.toString(16)} elements`,
      ),
    }));
  }

  async readConfiguration(
    fileSystemId: number,
  ): Promise<ConfigurationDownloadModel | null> {
    const row = (await this.dataSource
      .getRepository(ENTITY_NAMES.Configuration)
      .createQueryBuilder('c')
      .select([
        'c.portStrategy',
        'c.defaultProcessorDomain',
        'c.rtcConfig',
        'c.alsaLibConfig',
        'c.validationConfig',
        'c.alsaMetaData',
        'c.alsaTagData',
        'c.versionConfig',
      ])
      .where('c.fileSystemId = :fileSystemId', {fileSystemId})
      .getOne()) as ConfigurationRow | null;

    if (!row) return null;

    return {
      portStrategy: row.portStrategy,
      defaultProcessorDomain: row.defaultProcessorDomain,
      rtcConfig: row.rtcConfig,
      alsaLibConfig: row.alsaLibConfig,
      validationConfig: row.validationConfig ?? null,
      alsaMetaData: row.alsaMetaData ?? null,
      alsaTagData: row.alsaTagData ?? null,
      versionConfig: row.versionConfig,
    };
  }

  async readProcessorDefinitions(
    fileSystemId: number,
  ): Promise<ProcessorDefinitionDownloadModel[]> {
    const rows = (await this.dataSource
      .getRepository(ENTITY_NAMES.ProcessorDefinition)
      .createQueryBuilder('pd')
      .where('pd.fileSystemId = :fileSystemId', {fileSystemId})
      .orderBy('pd.naturalId', 'ASC')
      .getMany()) as ProcessorDefinitionRow[];

    return rows.map(row => ({
      processorDefinitionNaturalId: row.naturalId,
      name: row.name,
    }));
  }

  async readModuleManagerData(
    fileSystemId: number,
  ): Promise<ModuleManagerDownloadModel[]> {
    const rows = (await this.dataSource
      .getRepository(ENTITY_NAMES.ModuleManagerData)
      .createQueryBuilder('mm')
      .leftJoinAndSelect('mm.moduleDefinition', 'def')
      .leftJoinAndSelect('def.processor', 'proc')
      .where('mm.fileSystemId = :fileSystemId', {fileSystemId})
      .orderBy('mm.systemId', 'ASC')
      .getMany()) as ModuleManagerDataRow[];

    return rows.map(row => {
      const processor = row.moduleDefinition?.processor;
      if (!row.moduleDefinition || !processor) {
        throw new Error(
          `Module manager data ${row.systemId} has no module definition or processor`,
        );
      }
      return {
        processorNaturalId: processor.naturalId,
        moduleNaturalId: row.moduleDefinition.naturalId,
        moduleType: row.moduleType,
        interfaceType: row.interfaceType,
        interfaceVersion: row.interfaceVersion,
        fileName: row.fileName,
        tag: row.tag,
        errorCode: row.errorCode,
      };
    });
  }

  async readBootUpModules(
    fileSystemId: number,
  ): Promise<BootUpModuleDownloadModel[]> {
    const rows = (await this.dataSource
      .getRepository(ENTITY_NAMES.SpfModuleDefinition)
      .createQueryBuilder('def')
      .leftJoinAndSelect('def.processor', 'proc')
      .where('def.fileSystemId = :fileSystemId', {fileSystemId})
      .andWhere('def.isLoadedAtBootup = :bootUp', {bootUp: true})
      .orderBy('proc.naturalId', 'ASC')
      .addOrderBy('def.systemId', 'ASC')
      .getMany()) as SpfModuleDefinitionRow[];

    return rows.map(row => {
      if (!row.processor) {
        throw new Error(
          `Boot-up module definition 0x${row.naturalId.toString(16)} has no processor`,
        );
      }
      return {
        processorNaturalId: row.processor.naturalId,
        moduleNaturalId: row.naturalId,
      };
    });
  }

  async readContainerTypeDefinitions(
    fileSystemId: number,
  ): Promise<ContainerTypeDefinitionDownloadModel[]> {
    const rows = (await this.dataSource
      .getRepository(ENTITY_NAMES.ContainerType)
      .createQueryBuilder('ct')
      .innerJoin('ct.moduleDefinitionLinks', 'link')
      .innerJoin(
        'link.moduleDefinition',
        'def',
        'def.fileSystemId = :fileSystemId',
        {
          fileSystemId,
        },
      )
      .distinct(true)
      .orderBy('ct.systemId', 'ASC')
      .getMany()) as ContainerTypeRow[];

    return rows.map(row => ({
      value: row.value,
      name: row.name,
    }));
  }

  async readUiMetadata(fileSystemId: number): Promise<{
    uiUsecases: UiUsecaseDownloadModel[];
    uiSubgraphs: UiSubgraphDownloadModel[];
    uiModules: UiModuleDownloadModel[];
    uiSubsystems: UiSubsystemDownloadModel[];
    uiDataLinks: UiDataLinkDownloadModel[];
    uiFileExtras: UiFileExtrasDownloadModel;
  }> {
    const [ucRows, sgRows, moduleRows, subsystemRows, dlRows, fileRow] =
      await Promise.all([
        // Usecases with GKV values and categories
        this.dataSource
          .getRepository(ENTITY_NAMES.UseCase)
          .createQueryBuilder('uc')
          .leftJoinAndSelect('uc.gkvEntries', 'gkv')
          .leftJoinAndSelect('gkv.valueDef', 'vd')
          .leftJoinAndSelect('vd.keys', 'k')
          .leftJoinAndSelect('uc.categoryLinks', 'categoryLink')
          .leftJoinAndSelect('categoryLink.category', 'cat')
          .where('uc.fileSystemId = :fileSystemId', {fileSystemId})
          .getMany() as Promise<UseCaseRow[]>,

        // Subgraphs with SGKVs
        this.dataSource
          .getRepository(ENTITY_NAMES.Subgraph)
          .createQueryBuilder('sg')
          .leftJoinAndSelect('sg.sgkvs', 'sgkv')
          .leftJoinAndSelect('sgkv.values', 'sv')
          .leftJoinAndSelect('sv.valueDef', 'svd')
          .leftJoinAndSelect('svd.keys', 'svk')
          .where('sg.fileSystemId = :fileSystemId', {fileSystemId})
          .getMany() as Promise<SubgraphRow[]>,

        // Modules with CKVs (uiPersistence + value entries)
        this.dataSource
          .getRepository(ENTITY_NAMES.SpfModule)
          .createQueryBuilder('m')
          .leftJoinAndSelect('m.ckvs', 'ckv')
          .leftJoinAndSelect('ckv.values', 'cv')
          .leftJoinAndSelect('cv.valueDef', 'cvd')
          .leftJoinAndSelect('cvd.keys', 'cvk')
          .leftJoinAndSelect('m.definition', 'def')
          .where('m.fileSystemId = :fileSystemId', {fileSystemId})
          .getMany() as Promise<SpfModuleRow[]>,

        // Subsystems (node children queried separately below via parentId)
        this.dataSource
          .getRepository(ENTITY_NAMES.Subsystem)
          .createQueryBuilder('ss')
          .innerJoinAndSelect('ss.node', 'n')
          .where('n.fileSystemId = :fileSystemId', {fileSystemId})
          .getMany() as Promise<SubsystemRow[]>,

        // Data links with canonical classification
        this.dataSource
          .getRepository(ENTITY_NAMES.DataLink)
          .createQueryBuilder('dl')
          .leftJoinAndSelect('dl.sourceNode', 'src')
          .leftJoinAndSelect('src.spfModule', 'srcMod')
          .leftJoinAndSelect('dl.destinationNode', 'dst')
          .leftJoinAndSelect('dst.spfModule', 'dstMod')
          .leftJoinAndSelect('dl.sourcePort', 'srcp')
          .leftJoinAndSelect('dl.destinationPort', 'dstp')
          .where('dl.fileSystemId = :fileSystemId', {fileSystemId})
          .getMany() as Promise<DataLinkRow[]>,

        // File record for switches/srsMetadata JSON
        this.dataSource
          .getRepository(ENTITY_NAMES.ArcDbFile)
          .createQueryBuilder('f')
          .select(['f.uiSwitchesJson', 'f.uiSrsMetadataJson'])
          .where('f.systemId = :fileSystemId', {fileSystemId})
          .getOne() as Promise<ArcDbFileRow | null>,
      ]);

    // Fetch reviewed-at side-table rows and build lookup map
    const reviewedAtRows = await this.dataSource
      .getRepository(EntityReviewedAtSchema)
      .createQueryBuilder('era')
      .where('era.fileSystemId = :fileSystemId', {fileSystemId})
      .getMany();
    const reviewedAtMap = new Map(
      reviewedAtRows.map(r => [
        `${r.entityType}:${r.entitySystemId}`,
        r.reviewedAt,
      ]),
    );

    // Build uiUsecases
    const uiUsecases: UiUsecaseDownloadModel[] = (
      ucRows as unknown as Array<
        UseCaseRow & {
          gkvEntries?: Array<{
            valueDef?: {keys?: {naturalId?: number}; naturalId?: number};
          }>;
          categoryLinks?: Array<{category?: {name?: string}}>;
        }
      >
    ).map(uc => {
      const gkvEntries = uc.gkvEntries ?? [];
      const context = `Usecase systemId=${uc.systemId}`;
      const keyIds = gkvEntries.map(e =>
        requireJoined(e.valueDef?.keys?.naturalId, `${context} GKV key`),
      );
      const valueIds = gkvEntries.map(e =>
        requireJoined(e.valueDef?.naturalId, `${context} GKV value`),
      );
      return {
        systemId: uc.systemId,
        keyIds,
        valueIds,
        aliasNaturalId: uc.aliasId ?? undefined,
        aliasName: uc.alias ?? undefined,
        type: uc.type,
        orderedKeys: uc.orderedKeys ?? undefined,
        reviewedAt: reviewedAtMap.get(`usecase:${uc.systemId}`),
        categoryName: uc.categoryLinks?.[0]?.category?.name,
      };
    });

    // Build uiSubgraphs
    const uiSubgraphs: UiSubgraphDownloadModel[] = (
      sgRows as unknown as Array<
        SubgraphRow & {
          sgkvs?: Array<{
            values?: Array<{
              valueDef?: {naturalId?: number; keys?: {naturalId?: number}};
            }>;
          }>;
        }
      >
    ).map(sg => {
      const sgkvValueIds: number[] = (sg.sgkvs ?? []).flatMap(kv =>
        (kv.values ?? []).map(v =>
          requireJoined(
            v.valueDef?.naturalId,
            `Subgraph systemId=${sg.systemId} SGKV value`,
          ),
        ),
      );
      return {
        systemId: sg.systemId,
        subgraphNaturalId: sg.naturalId,
        name: sg.name ?? undefined,
        supportedKeyValues: sg.supportedKeyValues ?? undefined,
        reviewedAt: reviewedAtMap.get(`subgraph:${sg.systemId}`),
        sgkvValueIds,
      };
    });

    // Build uiModules
    const uiModules: UiModuleDownloadModel[] = (
      moduleRows as unknown as Array<
        SpfModuleRow & {
          ckvs?: Array<
            CkvRow & {
              values?: Array<{
                valueDef?: {naturalId?: number; keys?: {naturalId?: number}};
              }>;
              uiPersistence: Uint8Array | null;
            }
          >;
          definition?: {naturalId?: number};
        }
      >
    ).map(m => {
      const context = `Module instance 0x${m.naturalId.toString(16)}`;
      const definitionNaturalId = requireJoined(
        m.definition?.naturalId,
        `${context} definition`,
      );
      const ckvs: UiCkvDownloadModel[] = (m.ckvs ?? []).map(ckv => {
        const values = ckv.values ?? [];
        return {
          ckvSystemId: ckv.systemId,
          moduleSystemId: m.systemId,
          moduleInstanceNaturalId: m.naturalId,
          naturalId: definitionNaturalId,
          uiPersistence: ckv.uiPersistence ?? null,
          uiPersistencePayloadId: ckv.uiPersistencePayloadId ?? undefined,
          keyIds: values.map(v =>
            requireJoined(
              v.valueDef?.keys?.naturalId,
              `${context} CKV ${ckv.systemId} key`,
            ),
          ),
          valueIds: values.map(v =>
            requireJoined(
              v.valueDef?.naturalId,
              `${context} CKV ${ckv.systemId} value`,
            ),
          ),
        };
      });
      return {
        systemId: m.systemId,
        instanceNaturalId: m.naturalId,
        definitionNaturalId,
        aliasName: m.alias ?? undefined,
        reviewedAt: reviewedAtMap.get(`module:${m.systemId}`),
        ckvs,
      };
    });

    // Build uiSubsystems — fetch child nodes (parentId = subsystem's nodeId) separately
    const subsystemNodeIds = subsystemRows
      .map(ss => (ss.node as {systemId?: number} | undefined)?.systemId)
      .filter((id): id is number => id !== undefined);

    type ChildNodeRow = {
      systemId?: number;
      parentSystemId: number | null;
      type?: string;
      spfModule?: {naturalId?: number};
      subsystem?: {['subsystemId']?: number};
    };

    const subgraphNaturalIdBySystemId = new Map(
      sgRows.map(row => [row.systemId, row.naturalId]),
    );

    let childNodeRows: ChildNodeRow[] = [];
    if (subsystemNodeIds.length > 0) {
      childNodeRows = (await this.dataSource
        .getRepository(ENTITY_NAMES.Node)
        .createQueryBuilder('child')
        .leftJoinAndSelect('child.spfModule', 'childMod')
        .leftJoinAndSelect('child.subsystem', 'childSs')
        .where('child.parentSystemId IN (:...parentIds)', {
          parentIds: subsystemNodeIds,
        })
        .getMany()) as ChildNodeRow[];
    }

    const filteredKeyIdsBySubsystem =
      await this.readSubsystemFilteredKeyIds(subsystemRows);

    const childrenByParentId = new Map<number, ChildNodeRow[]>();
    for (const child of childNodeRows) {
      if (child.parentSystemId === null) continue;
      const list = childrenByParentId.get(child.parentSystemId) ?? [];
      list.push(child);
      childrenByParentId.set(child.parentSystemId, list);
    }

    const uiSubsystems: UiSubsystemDownloadModel[] = (
      subsystemRows as unknown as Array<
        SubsystemRow & {node?: {systemId?: number}}
      >
    ).map(ss => {
      const nodeId = ss.node?.systemId;
      const nodeChildren =
        nodeId !== undefined ? (childrenByParentId.get(nodeId) ?? []) : [];
      const childSubgraphs = new Set<number>();
      // Each module child resolves to its owning subgraph (via subgraphSystemId →
      // naturalId lookup); duplicates are deduplicated via childSubgraphs. Child
      // subsystems throw rather than silently skip if subsystemId is missing.
      const children: UiSubsystemDownloadModel['children'] = nodeChildren
        .filter(c => c.type === 'module' || c.type === 'subsystem')
        .flatMap<{naturalId: number; type: 'Subgraph' | 'Subsystem'}>(c => {
          if (c.type === 'subsystem') {
            const naturalId = requireSubsystemNaturalId(
              c.systemId,
              c.subsystem?.['subsystemId'],
            );
            return [{naturalId, type: 'Subsystem' as const}];
          }
          const module = c.spfModule as
            | {naturalId?: number; subgraphSystemId?: number}
            | undefined;
          const naturalId =
            module?.subgraphSystemId === undefined
              ? undefined
              : subgraphNaturalIdBySystemId.get(module.subgraphSystemId);
          if (naturalId === undefined || childSubgraphs.has(naturalId))
            return [];
          childSubgraphs.add(naturalId);
          return [{naturalId, type: 'Subgraph' as const}];
        });
      return {
        systemId: ss.systemId,
        subsystemNaturalId: requireSubsystemNaturalId(
          ss.systemId,
          ss.subsystemId,
        ),
        name: ss.name,
        filteredKeyIds: filteredKeyIdsBySubsystem.get(ss.systemId) ?? [],
        children,
      };
    });

    // Build uiDataLinks
    const uiDataLinks: UiDataLinkDownloadModel[] = (
      dlRows as unknown as Array<
        DataLinkRow & {
          sourceNode?: {spfModule?: {naturalId?: number}};
          sourcePort?: {naturalId?: number};
          destinationNode?: {spfModule?: {naturalId?: number}};
          destinationPort?: {naturalId?: number};
        }
      >
    ).map(dl => {
      const context = `Data link systemId=${dl.systemId}`;
      return {
        sourceInstanceNaturalId: requireJoined(
          dl.sourceNode?.spfModule?.naturalId,
          `${context} source module`,
        ),
        sourcePortNaturalId: requireJoined(
          dl.sourcePort?.naturalId,
          `${context} source port`,
        ),
        destinationInstanceNaturalId: requireJoined(
          dl.destinationNode?.spfModule?.naturalId,
          `${context} destination module`,
        ),
        destinationPortNaturalId: requireJoined(
          dl.destinationPort?.naturalId,
          `${context} destination port`,
        ),
        linkType: dl.linkType,
      };
    });

    const uiFileExtras: UiFileExtrasDownloadModel = {
      uiSwitchesJson: fileRow?.uiSwitchesJson ?? undefined,
      uiSrsMetadataJson: fileRow?.uiSrsMetadataJson ?? undefined,
    };

    return {
      uiUsecases,
      uiSubgraphs,
      uiModules,
      uiSubsystems,
      uiDataLinks,
      uiFileExtras,
    };
  }
}

/** A joined row the save needs is missing: the DB is inconsistent, so fail the save. */
function requireJoined<T>(value: T | null | undefined, what: string): T {
  if (value === null || value === undefined) {
    throw new Error(`Save: ${what} is missing in the database.`);
  }
  return value;
}

function requireSubsystemNaturalId(
  systemId: number | undefined,
  naturalId: number | null | undefined,
): number {
  if (naturalId === null || naturalId === undefined) {
    throw new Error(
      `Subsystem ${systemId ?? 'unknown'} is missing subsystem_id.`,
    );
  }
  return naturalId;
}

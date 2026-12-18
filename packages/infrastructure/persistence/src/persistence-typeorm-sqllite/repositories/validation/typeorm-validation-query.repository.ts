/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {DataSource} from 'typeorm';
import type {
  ValidationQueryRepository,
  ValidationPreferences,
  Issue,
  Subgraph,
  DataLink,
  ControlLink,
  SpfModuleDefinition,
} from '@arc/core';
import {
  EMPTY_PREFERENCES,
  SpfModule,
  KvData,
  Container,
  ContainerPropertyValue,
  PropertyDefinition,
  UseCase,
} from '@arc/core';
import {TypeOrmValidationPreferencesRepository} from './typeorm-validation-preferences.repository.js';
import {ArcDbFileSchema} from '../../entity-schema/project-data/arc-db-file.schema.js';
import type {ArcDbFileRow} from '../../entity-schema/project-data/arc-db-file.schema.js';
import {SpfModuleSchema} from '../../entity-schema/usecase-data/module/spf-module.schema.js';
import type {SpfModuleRow} from '../../entity-schema/usecase-data/module/spf-module.schema.js';
import type {CkvRow} from '../../entity-schema/usecase-data/module/spf-module-calibration-data.schema.js';
import type {ContainerRow} from '../../entity-schema/usecase-data/container/container.schema.js';
import type {ContainerPropertyDataRow} from '../../entity-schema/usecase-data/container/container-property-data.js';
import type {ContainerPropertyRow} from '../../entity-schema/definitions/container/container-property-definition.schema.js';
import {ENTITY_NAMES} from '../../entity-schema/entity-table-names.js';
import {DataLinkSchema} from '../../entity-schema/usecase-data/Links/data-link.js';
import type {DataLinkRow} from '../../entity-schema/usecase-data/Links/data-link.js';
import {ControlLinkSchema} from '../../entity-schema/usecase-data/Links/control-link.js';
import type {ControlLinkRow} from '../../entity-schema/usecase-data/Links/control-link.js';
import {
  toControlLink,
  toDataLink,
} from '../../queries/link/link-entity-mappers.js';
import {UseCaseSchema} from '../../entity-schema/usecase-data/use-case.js';
import type {
  UseCaseRow,
  UsecaseGkvValuesRow,
} from '../../entity-schema/usecase-data/use-case.js';
import type {UseCaseSubgraphRow} from '../../entity-schema/usecase-data/use-case-subgraph.schema.js';
import type {UseCaseSubgraphPairRow} from '../../entity-schema/usecase-data/use-case-subgraph-pair.schema.js';

const CHUNK_SIZE = 999;

/**
 * TypeORM implementation of ValidationQueryRepository.
 * getPreferences delegates to TypeOrmValidationPreferencesRepository.
 *
 * The upload path uses ValidationContextBuilder.fromEntities() which bypasses
 * this repository entirely — entities are already in memory after parsing.
 */
export class TypeOrmValidationQueryRepository implements ValidationQueryRepository {
  private readonly preferencesRepo: TypeOrmValidationPreferencesRepository;
  private readonly dataSource: DataSource;

  constructor(dataSource: DataSource) {
    this.dataSource = dataSource;
    this.preferencesRepo = new TypeOrmValidationPreferencesRepository(
      dataSource,
    );
  }

  async findModulesByFile(fileSystemId: number): Promise<SpfModule[]> {
    const moduleRows = await this.dataSource
      .getRepository<SpfModuleRow>(SpfModuleSchema)
      .find({where: {fileSystemId}});

    if (moduleRows.length === 0) return [];

    const moduleIds = moduleRows.map(r => r.systemId);
    const ckvRows: CkvRow[] = [];

    for (let i = 0; i < moduleIds.length; i += CHUNK_SIZE) {
      const chunk = moduleIds.slice(i, i + CHUNK_SIZE);
      const rows = (await this.dataSource
        .getRepository(ENTITY_NAMES.Ckv)
        .createQueryBuilder('ckv')
        .leftJoinAndSelect('ckv.values', 'ckvValues')
        .where('ckv.spfModuleSystemId IN (:...ids)', {ids: chunk})
        .getMany()) as CkvRow[];
      ckvRows.push(...rows);
    }

    const ckvsByModule = new Map<number, CkvRow[]>();
    for (const ckv of ckvRows) {
      const existing = ckvsByModule.get(ckv.spfModuleSystemId) ?? [];
      existing.push(ckv);
      ckvsByModule.set(ckv.spfModuleSystemId, existing);
    }

    return moduleRows.map(row => {
      const module = new SpfModule({
        systemId: row.systemId,
        naturalId: row.naturalId,
        alias: row.alias ?? undefined,
        definitionSystemId: row.definitionSystemId,
        containerSystemId: row.containerSystemId,
        subgraphSystemId: row.subgraphSystemId,
        fileSystemId: row.fileSystemId,
        dataPorts: [],
        controlPorts: [],
      });
      for (const ckv of ckvsByModule.get(row.systemId) ?? []) {
        module.addModuleCkv(
          new KvData({
            systemId: ckv.systemId,
            valueDefinitionSystemIds: (ckv.values ?? []).map(
              v => v.valueDefSystemId,
            ),
            uiPersistence: ckv.uiPersistence ?? null,
          }),
        );
      }
      return module;
    });
  }

  /**
   * The file's committed use cases, each with its GKV value
   * IDs, its subgraphs and its subgraph pairs. No session overlay.
   * Categories and `orderedKeys` are not loaded; no rule reads them.
   */
  async findUsecasesByFile(fileSystemId: number): Promise<UseCase[]> {
    const ucRows = await this.dataSource
      .getRepository<UseCaseRow>(UseCaseSchema)
      .find({where: {fileSystemId}, order: {systemId: 'ASC'}});

    if (ucRows.length === 0) return [];

    const ucIds = ucRows.map(r => r.systemId);
    const [gkvRows, subgraphRows, pairRows] = await Promise.all([
      this.findByIdsInChunks<UsecaseGkvValuesRow>(
        ENTITY_NAMES.UsecaseGkvValues,
        'usecaseSystemId',
        ucIds,
      ),
      this.findByIdsInChunks<UseCaseSubgraphRow>(
        ENTITY_NAMES.UseCaseSubgraph,
        'usecaseSystemId',
        ucIds,
      ),
      this.findByIdsInChunks<UseCaseSubgraphPairRow>(
        ENTITY_NAMES.UseCaseSubgraphPair,
        'usecaseSystemId',
        ucIds,
      ),
    ]);
    const gkvByUc = groupByUsecase(gkvRows);
    const subgraphsByUc = groupByUsecase(subgraphRows);
    const pairsByUc = groupByUsecase(pairRows);

    return ucRows.map(
      row =>
        new UseCase({
          systemId: row.systemId,
          fileSystemId: row.fileSystemId,
          keyVector: {
            valueSystemIds: (gkvByUc.get(row.systemId) ?? []).map(
              g => g.valueDefSystemId,
            ),
          },
          alias: row.alias ?? undefined,
          aliasId: row.aliasId ?? undefined,
          subgraphSystemIds: (subgraphsByUc.get(row.systemId) ?? []).map(
            s => s.subgraphSystemId,
          ),
          subgraphPairs: (pairsByUc.get(row.systemId) ?? []).map(p => ({
            sourceSubgraphSystemId: p.sourceSubgraphSystemId,
            destSubgraphSystemId: p.destSubgraphSystemId,
          })),
          type: row.type,
        }),
    );
  }

  // TODO: add async when real DB query is implemented
  findSubgraphsByFile(_fileSystemId: number): Promise<Subgraph[]> {
    return Promise.resolve([]);
  }

  /**
   * The file's committed data links. No session overlay.
   * Subsystem data link segments are not loaded; no rule reads them.
   */
  async findDataLinksByFile(fileSystemId: number): Promise<DataLink[]> {
    const rows = await this.dataSource
      .getRepository<DataLinkRow>(DataLinkSchema)
      .find({where: {fileSystemId}, order: {systemId: 'ASC'}});
    // Arrow, not `rows.map(toDataLink)`: map would pass the index as toDataLink's second argument.
    return rows.map(row => toDataLink(row));
  }

  /**
   * The file's committed control links. No session overlay.
   * Subsystem control link segments are not loaded; no rule reads them.
   */
  async findControlLinksByFile(fileSystemId: number): Promise<ControlLink[]> {
    const rows = await this.dataSource
      .getRepository<ControlLinkRow>(ControlLinkSchema)
      .find({where: {fileSystemId}, order: {systemId: 'ASC'}});
    // Arrow, not `rows.map(toControlLink)`: map would pass the index as the second argument.
    return rows.map(row => toControlLink(row));
  }

  // TODO: add async when real DB query is implemented
  findDefinitionsByFile(_fileSystemId: number): Promise<SpfModuleDefinition[]> {
    return Promise.resolve([]);
  }

  async findContainersByFile(fileSystemId: number): Promise<Container[]> {
    const containerRows = (await this.dataSource
      .getRepository(ENTITY_NAMES.Container)
      .createQueryBuilder('c')
      .where('c.fileSystemId = :fileSystemId', {fileSystemId})
      .getMany()) as ContainerRow[];

    if (containerRows.length === 0) return [];

    const containerIds = containerRows.map(r => r.systemId);
    const propDataRows: ContainerPropertyDataRow[] = [];

    for (let i = 0; i < containerIds.length; i += CHUNK_SIZE) {
      const chunk = containerIds.slice(i, i + CHUNK_SIZE);
      const rows = (await this.dataSource
        .getRepository(ENTITY_NAMES.ContainerPropertyData)
        .createQueryBuilder('cpd')
        .where('cpd.containerSystemId IN (:...ids)', {ids: chunk})
        .getMany()) as ContainerPropertyDataRow[];
      propDataRows.push(...rows);
    }

    const propDataByContainer = new Map<number, ContainerPropertyDataRow[]>();
    for (const row of propDataRows) {
      const existing = propDataByContainer.get(row.containerSystemId) ?? [];
      existing.push(row);
      propDataByContainer.set(row.containerSystemId, existing);
    }

    return containerRows.map(row => {
      const container = new Container(
        row.systemId,
        row.naturalId,
        row.fileSystemId,
      );
      for (const propRow of propDataByContainer.get(row.systemId) ?? []) {
        container.properties.set(
          propRow.propertySystemId,
          new ContainerPropertyValue(propRow.propertySystemId, propRow.payload),
        );
      }
      return container;
    });
  }

  async findContainerPropertyDefinitionsByFile(
    fileSystemId: number,
  ): Promise<PropertyDefinition[]> {
    const rows = (await this.dataSource
      .getRepository(ENTITY_NAMES.ContainerProperty)
      .createQueryBuilder('cp')
      .where('cp.fileSystemId = :fileSystemId', {fileSystemId})
      .getMany()) as ContainerPropertyRow[];
    return rows.map(
      row =>
        new PropertyDefinition({
          systemId: row.systemId,
          fileSystemId: row.fileSystemId,
          naturalId: row.naturalId,
          name: row.name,
          type: row.propertyType,
          description: row.description,
          elementsStructure: row.elementsStructure ?? '',
          maxSize: row.maxSize,
        }),
    );
  }

  async getPreferences(fileSystemId: number): Promise<ValidationPreferences> {
    return this.preferencesRepo
      .getPreferences(fileSystemId)
      .catch(() => EMPTY_PREFERENCES);
  }

  async findStoredUploadIssues(fileSystemId: number): Promise<Issue[]> {
    const row = await this.dataSource
      .getRepository<ArcDbFileRow>(ArcDbFileSchema)
      .findOne({
        where: {systemId: fileSystemId},
        select: ['uploadIssues'],
      });

    if (!row?.uploadIssues) return [];

    try {
      return JSON.parse(row.uploadIssues) as Issue[];
    } catch {
      return [];
    }
  }

  /**
   * Reads the rows of `entityName` whose `column` is in `ids`, at most
   * CHUNK_SIZE IDs per query (SQLite variable limit), in
   * ascending systemId order within each chunk.
   */
  private async findByIdsInChunks<T>(
    entityName: string,
    column: string,
    ids: readonly number[],
  ): Promise<T[]> {
    const rows: T[] = [];
    for (let i = 0; i < ids.length; i += CHUNK_SIZE) {
      const chunk = ids.slice(i, i + CHUNK_SIZE);
      const found = (await this.dataSource
        .getRepository(entityName)
        .createQueryBuilder('r')
        .where(`r.${column} IN (:...ids)`, {ids: chunk})
        .orderBy('r.systemId', 'ASC')
        .getMany()) as T[];
      rows.push(...found);
    }
    return rows;
  }
}

/** Groups use case child rows by their use case systemId, keeping row order. */
function groupByUsecase<T extends {usecaseSystemId: number}>(
  rows: readonly T[],
): Map<number, T[]> {
  const byUsecase = new Map<number, T[]>();
  for (const row of rows) {
    const existing = byUsecase.get(row.usecaseSystemId) ?? [];
    existing.push(row);
    byUsecase.set(row.usecaseSystemId, existing);
  }
  return byUsecase;
}

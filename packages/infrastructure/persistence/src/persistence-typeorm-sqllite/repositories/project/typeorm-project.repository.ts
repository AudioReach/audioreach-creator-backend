/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {EntityManager} from 'typeorm';
import {
  ArcDbFile,
  IssueFactory,
  Project,
  PROJECT_TYPE,
  Result,
  type ArcDbFileInit,
  type FileHeaderData,
  type FileOpenStatus,
  type ModulePortStrategy,
  type ProjectCreationResult,
  type ProjectRepository,
  type ValidationIssue,
} from '@arc/core';
import {ProjectSchema} from '../../entity-schema/project-data/project.schema.js';
import {ArcDbFileSchema} from '../../entity-schema/project-data/arc-db-file.schema.js';
import type {ArcDbFileRow} from '../../entity-schema/project-data/arc-db-file.schema.js';
import {ConfigurationSchema} from '../../entity-schema/project-data/configuration.schema.js';
import {ProjectFetcher} from '../../fetchers/project-fetcher.js';

export class TypeOrmProjectRepository implements ProjectRepository {
  private readonly fetcher: ProjectFetcher;

  constructor(private readonly manager: EntityManager) {
    this.fetcher = new ProjectFetcher(manager);
  }

  async createOfflineProject(
    projectName: string,
    projectDescription: string,
    file: Omit<ArcDbFileInit, 'systemId'>,
  ): Promise<Result<ProjectCreationResult>> {
    try {
      const projectRow = await this.manager.save(ProjectSchema, {
        name: projectName,
        description: projectDescription,
        type: PROJECT_TYPE.OFFLINE,
      });

      const fileRow = await this.manager.save(ArcDbFileSchema, {
        description: file.description,
        metadata: file.metadata,
        fileName: file.fileName,
        isTarget: file.isTarget,
        openStatus: file.openStatus,
        dataLossIssues: null,
        projectSystemId: projectRow.systemId,
        lastReservedId: 0,
      });

      return Result.ok({
        project: new Project(
          projectRow.systemId,
          projectRow.name,
          projectRow.description,
          PROJECT_TYPE.OFFLINE,
        ),
        file: new ArcDbFile({
          systemId: fileRow.systemId,
          description: file.description,
          metadata: file.metadata,
          fileName: file.fileName,
          isTarget: Boolean(fileRow.isTarget),
          openStatus: fileRow.openStatus,
          dataLossIssues: [],
        }),
      });
    } catch (error) {
      return Result.fail(
        IssueFactory.dbError(
          error instanceof Error ? error.message : String(error),
        ),
      );
    }
  }

  async updateFileStatus(
    fileSystemId: number,
    openStatus: FileOpenStatus,
    dataLossIssues: ValidationIssue[],
  ): Promise<void> {
    await this.manager.update(
      ArcDbFileSchema,
      {systemId: fileSystemId},
      {
        openStatus,
        dataLossIssues:
          dataLossIssues.length > 0 ? JSON.stringify(dataLossIssues) : null,
      },
    );
  }

  async projectExists(systemId: number): Promise<boolean> {
    return this.fetcher.exists(systemId);
  }

  async deleteProject(systemId: number): Promise<void> {
    await this.manager.delete(ProjectSchema, {systemId});
  }

  async updateProject(
    systemId: number,
    updates: {name?: string; description?: string},
  ): Promise<void> {
    await this.manager.update(ProjectSchema, {systemId}, updates);
  }

  async updateFileHeader(
    fileSystemId: number,
    headerData: FileHeaderData,
  ): Promise<void> {
    await this.manager.update(
      ArcDbFileSchema,
      {systemId: fileSystemId},
      {
        headerVersion: headerData.headerVersion,
        acdbVersionMajor: headerData.acdbVersionMajor,
        acdbVersionMinor: headerData.acdbVersionMinor,
        acdbVersionRevision: headerData.acdbVersionRevision,
        acdbVersionCplInfo: headerData.acdbVersionCplInfo,
        codecInfos: headerData.codecInfos,
        modifiedDate: headerData.modifiedDate,
        oemInfo: headerData.oemInfo,
        acdbFileType: headerData.fileType,
        awspVersionMajor: headerData.awspVersionMajor,
        awspVersionMinor: headerData.awspVersionMinor,
        awspAcdbFilePath: headerData.awspAcdbFilePath,
        awspEacFilePath: headerData.awspEacFilePath,
        awspDefinitionsMetadata: headerData.awspDefinitionsMetadata,
        acdbPersistentParamIds: headerData.persistentParamIds,
      },
    );
  }

  async getPortStrategy(
    fileSystemId: number,
  ): Promise<ModulePortStrategy | null> {
    const config = await this.manager.findOne(ConfigurationSchema, {
      where: {fileSystemId},
    });
    return config?.portStrategy ?? null;
  }

  async updateFileUiMetadataExtras(
    fileSystemId: number,
    uiSwitchesJson: string | undefined,
    uiSrsMetadataJson: string | undefined,
  ): Promise<void> {
    const update: Partial<ArcDbFileRow> = {};
    if (uiSwitchesJson !== undefined) update.uiSwitchesJson = uiSwitchesJson;
    if (uiSrsMetadataJson !== undefined)
      update.uiSrsMetadataJson = uiSrsMetadataJson;
    if (Object.keys(update).length === 0) return;
    await this.manager.update(
      ArcDbFileSchema,
      {systemId: fileSystemId},
      update,
    );
  }
}

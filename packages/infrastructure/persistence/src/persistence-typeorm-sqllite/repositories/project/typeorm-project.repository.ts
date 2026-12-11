/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {EntityManager} from 'typeorm';
import {
  ArcDbFile,
  FILE_OPEN_STATUS,
  IssueCategory,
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
  type Issue,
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
        uploadIssues: null,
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
          uploadIssues: [],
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
    uploadIssues: readonly Issue[],
  ): Promise<void> {
    await this.manager.update(
      ArcDbFileSchema,
      {systemId: fileSystemId},
      {
        openStatus,
        uploadIssues:
          uploadIssues.length > 0 ? JSON.stringify(uploadIssues) : null,
      },
    );
  }

  async removeUploadIssue(
    fileSystemId: number,
    uploadIssueKey: string,
  ): Promise<void> {
    const row = await this.manager
      .getRepository<ArcDbFileRow>(ArcDbFileSchema)
      .findOne({
        where: {systemId: fileSystemId},
        select: ['uploadIssues'],
      });
    const issues = parseUploadIssues(row?.uploadIssues ?? null);
    const remaining = issues.filter(
      issue => uploadIssueKeyOf(issue) !== uploadIssueKey,
    );
    if (remaining.length === issues.length) return;

    const hasDataLoss = remaining.some(
      issue => issue.category === IssueCategory.DataLoss,
    );
    await this.manager.update(
      ArcDbFileSchema,
      {systemId: fileSystemId},
      {
        uploadIssues: remaining.length > 0 ? JSON.stringify(remaining) : null,
        ...(!hasDataLoss && {openStatus: FILE_OPEN_STATUS.Ready}),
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

/** Parses `files.upload_issues`; null or unreadable JSON gives no issues. */
function parseUploadIssues(json: string | null): Issue[] {
  if (!json) return [];
  try {
    return JSON.parse(json) as Issue[];
  } catch {
    return [];
  }
}

/**
 * The stored issue's `params.uploadIssueKey`, or undefined when it has none
 * (bridged insert failures until Task 41+ have no `params`).
 */
function uploadIssueKeyOf(issue: Issue): string | undefined {
  const params = (issue as unknown as {params?: {uploadIssueKey?: unknown}})
    .params;
  return typeof params?.uploadIssueKey === 'string'
    ? params.uploadIssueKey
    : undefined;
}

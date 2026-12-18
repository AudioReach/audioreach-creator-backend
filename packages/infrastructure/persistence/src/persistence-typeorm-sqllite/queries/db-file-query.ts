/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {DataSource} from 'typeorm';
import type {
  ProjectHeaderMetadata,
  FileHeaderDownloadModel,
  CodecInfo,
} from '@arc/core';

/**
 * Shape of the ArcDbFile row returned by the header metadata query.
 */
interface ArcDbFileHeaderRow {
  headerVersion: number;
  acdbVersionMajor: number;
  acdbVersionMinor: number;
  acdbVersionRevision: number;
  acdbVersionCplInfo: number;
  codecInfos: string;
  modifiedDate: number;
  oemInfo: string;
}

interface ArcDbFileEnvelopeRow {
  acdbFileType: number | null;
  awspVersionMajor: number | null;
  awspVersionMinor: number | null;
  awspAcdbFilePath: string | null;
  awspEacFilePath: string | null;
  awspDefinitionsMetadata: string | null;
  acdbPersistentParamIds: string | null;
}

/**
 * Query object for file-related database operations.
 * Encapsulates queries against the ArcDbFile table.
 */
export class DbFileQuery {
  constructor(private readonly dataSource: DataSource) {}

  /**
   * Read ACDB project file properties metadata from the files table, exactly as
   * the upload persisted them.
   *
   * @param fileSystemId - The file system ID to query
   * @returns ProjectHeaderMetadata object with version, codecs, OEM info, etc.
   * @throws Error if file not found or codecInfos is not valid JSON
   */
  async readFileProperties(
    fileSystemId: number,
  ): Promise<ProjectHeaderMetadata> {
    const fileRepo = this.dataSource.getRepository('ArcDbFile');

    const file = (await fileRepo.findOne({
      where: {systemId: fileSystemId},
      select: [
        'headerVersion',
        'acdbVersionMajor',
        'acdbVersionMinor',
        'acdbVersionRevision',
        'acdbVersionCplInfo',
        'codecInfos',
        'modifiedDate',
        'oemInfo',
      ],
    })) as ArcDbFileHeaderRow | null;

    if (!file) {
      throw new Error(`File not found: ${fileSystemId}`);
    }

    let codecInfos: CodecInfo[];
    try {
      codecInfos = JSON.parse(file.codecInfos) as CodecInfo[];
    } catch (error) {
      throw new Error(
        `File ${fileSystemId}: stored codecInfos is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
      );
    }

    return {
      headerVersion: file.headerVersion,
      version: {
        major: file.acdbVersionMajor,
        minor: file.acdbVersionMinor,
        revision: file.acdbVersionRevision,
        cplInfo: file.acdbVersionCplInfo,
      },
      codecInfos,
      modifiedDate: file.modifiedDate,
      oemInfo: file.oemInfo,
    };
  }

  /**
   * Read the ACDB fileType and the AWSP envelope header stored on upload.
   * @throws Error if the file is not found or a field was never stored
   */
  async readFileHeader(fileSystemId: number): Promise<FileHeaderDownloadModel> {
    const file = (await this.dataSource.getRepository('ArcDbFile').findOne({
      where: {systemId: fileSystemId},
      select: [
        'acdbFileType',
        'awspVersionMajor',
        'awspVersionMinor',
        'awspAcdbFilePath',
        'awspEacFilePath',
        'awspDefinitionsMetadata',
        'acdbPersistentParamIds',
      ],
    })) as ArcDbFileEnvelopeRow | null;

    if (!file) {
      throw new Error(`File not found: ${fileSystemId}`);
    }
    const required = <T>(value: T | null, what: string): T => {
      if (value === null) {
        throw new Error(`Save: file ${fileSystemId} has no stored ${what}.`);
      }
      return value;
    };
    return {
      acdbFileType: required(file.acdbFileType, 'ACDB fileType'),
      awspVersion: {
        major: required(file.awspVersionMajor, 'AWSP version major'),
        minor: required(file.awspVersionMinor, 'AWSP version minor'),
      },
      awspAcdbFilePath: required(file.awspAcdbFilePath, 'AWSP acdbFilePath'),
      awspEacFilePath: required(file.awspEacFilePath, 'AWSP eacFilePath'),
      awspDefinitionsMetadata: parseDefinitionsMetadata(
        required(file.awspDefinitionsMetadata, 'AWSP definitions metadata'),
        fileSystemId,
      ),
      persistentParamIds: parsePersistentParamIds(
        required(file.acdbPersistentParamIds, 'PPTC persistent parameter ids'),
        fileSystemId,
      ),
    };
  }
}

function parsePersistentParamIds(json: string, fileSystemId: number): number[] {
  const value: unknown = JSON.parse(json);
  if (
    !Array.isArray(value) ||
    !value.every(id => Number.isInteger(id) && id >= 0 && id <= 0xff_ff_ff_ff)
  ) {
    throw new Error(
      `Save: file ${fileSystemId} has malformed persistent parameter ids: ${json}`,
    );
  }
  return value as number[];
}

function parseDefinitionsMetadata(
  json: string,
  fileSystemId: number,
): Record<string, unknown> {
  const value: unknown = JSON.parse(json);
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(
      `Save: file ${fileSystemId} has malformed AWSP definitions metadata: ${json}`,
    );
  }
  return value as Record<string, unknown>;
}

/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {promises as fsPromises} from 'node:fs';
import * as os from 'node:os';
import path from 'node:path';
import {
  BadRequestException,
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Inject,
  Post,
  UploadedFiles,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import {ApiBody, ApiConsumes, ApiTags} from '@nestjs/swagger';
import {FileFieldsInterceptor} from '@nestjs/platform-express';
import {AuthGuard} from '@nestjs/passport';
import {memoryStorage} from 'multer';
import {
  QueryBus,
  Result,
  VerifySavedFilesQuery,
  type ExpectedDifferences,
  type Logger,
  type PathRef,
  type SavedFilesVerification,
} from '@arc/core';
import {ApiResult} from '../../common/dto/api-response/api-result.dto.js';
import {toApiResult} from '../../common/result/to-api-result.js';
import {ApiDocumentationWithExample} from '../../common/swagger-doc/swagger.decorator.js';
import {ClientId} from '../../../../decorators/client-id.decorator.js';
import {
  ExpectedDifferencesFieldSchema,
  VerifySavedFilesResponseDto,
} from './dto/verify-saved-files.dto.js';
import {TEST_API_ENV, TestOnlyRouteGuard} from './test-only-route.guard.js';

const MAX_FILE_SIZE = 7_500_000; // Same per-file limit as upload-files.

const FILE_FIELDS = {
  originalAcdbFile: '.acdb',
  originalWorkspaceFile: '.awsp',
  savedAcdbFile: '.acdb',
  savedWorkspaceFile: '.awsp',
} as const;

type FileField = keyof typeof FILE_FIELDS;
type UploadedProjectFiles = Partial<Record<FileField, Express.Multer.File[]>>;

/**
 * Test-only endpoints. Enabled when the backend runs with
 * ARC_ENABLE_TEST_API=1 (the E2E runner sets it); otherwise they return 404.
 */
@ApiTags('Test API')
@Controller('arc-api/v1/__test__')
@UseGuards(TestOnlyRouteGuard, AuthGuard('jwt'))
export class TestApiController {
  constructor(
    private readonly queryBus: QueryBus,
    @Inject('LOGGER') private readonly logger: Logger,
  ) {}

  @Post('/verify-saved-files')
  @HttpCode(HttpStatus.OK)
  @ApiConsumes('multipart/form-data')
  @ApiDocumentationWithExample({
    summary: 'Verify saved acdb/awsp files against the originals',
    description:
      'Test-only. Compares the .acdb files at the semantic chunk level and ' +
      'the .awsp files at the JSON level, and checks that the saved files ' +
      'differ from the originals by exactly `expectedDifferences` (none by ' +
      'default). Read `data.acdb.summary` / `data.awsp.summary` first. ' +
      `Returns 404 unless the backend runs with ${TEST_API_ENV}=1.`,
    responses: [
      {
        status: HttpStatus.OK,
        description: 'Verification finished (check data.passed)',
        dto: VerifySavedFilesResponseDto,
      },
      {status: HttpStatus.BAD_REQUEST, description: 'Invalid input'},
      {
        status: HttpStatus.UNAUTHORIZED,
        description: 'Missing or invalid token',
      },
      {status: HttpStatus.NOT_FOUND, description: 'Test API disabled'},
    ],
  })
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        ...Object.fromEntries(
          Object.keys(FILE_FIELDS).map(name => [
            name,
            {type: 'string', format: 'binary'},
          ]),
        ),
        expectedDifferences: {
          type: 'string',
          description:
            'Optional JSON: {"acdb"?: FileDifference[], "awsp"?: FileDifference[]}. ' +
            'Each path may use `*` (within a segment) and `**` (any segments); ' +
            '`original`/`saved` are checked only when given. Defaults to {}.',
          example:
            '{"acdb":[{"domain":"subgraphData","path":"subgraph[*].moduleProperties[instance=0x0000400b].property[0x08001015]","kind":"modified","saved":"0x00000000"}]}',
        },
      },
      required: Object.keys(FILE_FIELDS),
    },
  })
  @UseInterceptors(
    FileFieldsInterceptor(
      Object.keys(FILE_FIELDS).map(name => ({name, maxCount: 1})),
      // eslint-disable-next-line sonarjs/content-length
      {storage: memoryStorage(), limits: {fileSize: MAX_FILE_SIZE}},
    ),
  )
  async verifySavedFiles(
    @UploadedFiles() files: UploadedProjectFiles,
    @Body('expectedDifferences') expectedDifferencesField: unknown,
    @ClientId() clientId: string,
  ): Promise<ApiResult<VerifySavedFilesResponseDto>> {
    this.logger.logInfo({
      component: 'TestApiController',
      eventName: 'test_support.verify_saved_files.requested',
      description: 'Method called',
      tag: 'verify-saved-files',
    });

    const uploads = validateUploads(files);
    const expectedDifferences = parseExpectedDifferences(
      expectedDifferencesField,
    );
    // Own directory per request: the awsp comparator unzips next to its
    // inputs, and the original and saved files can share a name.
    const tempDir = await fsPromises.mkdtemp(
      path.join(os.tmpdir(), 'arc-verify-saved-files-'),
    );
    const write = (field: FileField) =>
      this.writeTempFile(tempDir, field, uploads[field]);
    const result = await Promise.all([
      write('originalAcdbFile'),
      write('originalWorkspaceFile'),
      write('savedAcdbFile'),
      write('savedWorkspaceFile'),
    ])
      .then(([originalAcdb, originalAwsp, savedAcdb, savedAwsp]) =>
        this.queryBus.execute<SavedFilesVerification>(
          new VerifySavedFilesQuery(
            {acdb: originalAcdb, awsp: originalAwsp},
            {acdb: savedAcdb, awsp: savedAwsp},
            expectedDifferences,
            clientId,
          ),
        ),
      )
      .finally(() => fsPromises.rm(tempDir, {recursive: true, force: true}));
    const response: VerifySavedFilesResponseDto = result;
    return toApiResult(Result.ok(response));
  }

  /** Writes an upload to `<dir>/<field><ext>`, as upload-files does. */
  private async writeTempFile(
    directory: string,
    field: FileField,
    file: Express.Multer.File,
  ): Promise<PathRef> {
    const uri = path.join(directory, `${field}${FILE_FIELDS[field]}`);
    await fsPromises.writeFile(uri, file.buffer);
    return {
      kind: 'path',
      name: path.basename(file.originalname),
      mimeType: file.mimetype,
      uri,
    };
  }
}

function parseExpectedDifferences(field: unknown): ExpectedDifferences {
  const parsed = ExpectedDifferencesFieldSchema.safeParse(field);
  if (!parsed.success) {
    throw new BadRequestException(
      `Invalid expectedDifferences: ${parsed.error.issues
        .map(issue => `${issue.path.join('.') || '(root)'}: ${issue.message}`)
        .join('; ')}`,
    );
  }
  return parsed.data;
}

function validateUploads(
  files: UploadedProjectFiles | undefined,
): Record<FileField, Express.Multer.File> {
  const uploads = {} as Record<FileField, Express.Multer.File>;
  for (const [field, extension] of Object.entries(FILE_FIELDS) as [
    FileField,
    string,
  ][]) {
    const file = files?.[field]?.[0];
    if (!file) {
      throw new BadRequestException(
        `All files are required: ${Object.keys(FILE_FIELDS).join(', ')}`,
      );
    }
    if (!(file.originalname?.toLowerCase() ?? '').endsWith(extension)) {
      throw new BadRequestException(
        `Invalid ${field} extension; expected ${extension}`,
      );
    }
    uploads[field] = file;
  }
  return uploads;
}

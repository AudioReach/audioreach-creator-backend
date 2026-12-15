/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  InternalServerErrorException,
  Param,
  Patch,
  Post,
  UploadedFiles,
  UseGuards,
  UseInterceptors,
  Inject,
  Res,
} from '@nestjs/common';
import {
  ApiBody,
  ApiConsumes,
  ApiExtraModels,
  ApiOperation,
  ApiParam,
  ApiResponse,
  getSchemaPath,
} from '@nestjs/swagger';

import {FileFieldsInterceptor} from '@nestjs/platform-express';

import {memoryStorage} from 'multer';
import {
  CommandBus,
  QueryBus,
  UploadFileCommand,
  DownloadFileQuery,
  ProjectFilePropertiesQuery,
  ValidateFileQuery,
  Result,
  StartSessionCommand,
  EndSessionCommand,
  ApplyChangesCommand,
  DiscardChangesCommand,
  StageUsecasesCommand,
  UnstageUsecasesCommand,
  type UsecaseChangesetResult,
  GetProjectsQuery,
  GetProjectQuery,
  UpdateProjectCommand,
  DeleteProjectCommand,
  CreateUsecasesCommand,
  CreateManualUsecasesCommand,
  RESULT_KIND,
  type PathRef,
  type Logger,
  type DownloadFileResult,
  type ProjectFilePropertiesResult,
  type ValidateFileResult,
  type UploadFileResult,
  type SessionResult,
  type ActiveSession,
  type SessionMode as CoreSessionMode,
  type ProjectDto,
  type RoutingCommandOutcome,
  FixUploadIssueCommand,
} from '@arc/core';
import {promises as fsPromises} from 'node:fs';

import * as os from 'node:os';
import path from 'node:path';
import type {Response} from 'express';
import {ApiResult} from '../../common/dto/api-response/api-result.dto.js';
import {toApiResult} from '../../common/result/to-api-result.js';
import {ProjectInfoResponseDto} from './dto/project-info-response.dto.js';
import {ProjectInfoUpdateDto} from './dto/project-info-update.dto.js';
import {ProjectFilePropertiesResponseDto} from './dto/project-file-properties.dto.js';
import {
  StageUsecasesRequestDto,
  StageUsecasesResponseDto,
  UnstageUsecasesRequestDto,
  UnstageUsecasesResponseDto,
  CommitChangesRequestDto,
  CommitChangesResponseDto,
  DiscardChangesRequestDto,
  DiscardChangesResponseDto,
} from './dto/changeset.dto.js';
import {StartSessionRequestDto, SessionResponseDto} from './dto/session.dto.js';
import {
  CreateUsecasesResponseDto,
  CreateManualUsecasesResponseDto,
  UsecaseChangeDetailsDto,
  mapCreateUsecasesResponse,
} from './dto/create-usecases-response.dto.js';
import {CreateUsecasesRequestDto} from './dto/create-usecases-request.dto.js';
import {CreateManualUsecasesRequestDto} from './dto/create-manual-usecases-request.dto.js';
import {
  ValidateFileRequestDto,
  ValidateFileResponseDto,
} from './dto/validate-file.dto.js';
import {ApplyFixRequestDto} from './dto/apply-fix.dto.js';
import {
  FixUploadIssueRequestDto,
  FixUploadIssueResponseDto,
} from './dto/fix-upload-issue.dto.js';
import {ProjectType} from './enums/project-type.enum.js';
import {SessionMode} from './enums/session-mode.enum.js';
import {MultipartResponseHelper} from '../../../../infrastructure-wrapper/helpers/multipart-response.helper.js';
import {SessionGuard} from '../../../../guards/session-guard.js';
import {ArcSession} from '../../../../guards/arc-session.decorator.js';
import {AuthGuard} from '@nestjs/passport';
import {ClientId} from '../../../../decorators/client-id.decorator.js';
import {FixCommandDispatcher} from '../../../../infrastructure-wrapper/validation/fix-command-dispatcher.js';

@Controller('arc-api/v1/projects')
@UseGuards(AuthGuard('jwt'))
export class ProjectController {
  constructor(
    private readonly commandBus: CommandBus,
    private readonly queryBus: QueryBus,
    @Inject('LOGGER') private readonly logger: Logger,
    private readonly fixCommandDispatcher: FixCommandDispatcher,
  ) {}

  /**
   * Creates a safe temporary file path by sanitizing the filename
   * and ensuring it's within the OS temp directory
   */
  private createSafeTempPath(filename: string): string {
    // Remove any path components to prevent directory traversal
    const sanitizedFilename = path.basename(filename);
    const tmpDir = os.tmpdir();
    // Use resolve to normalize the path and prevent traversal
    return path.resolve(tmpDir, `${Date.now()}-${sanitizedFilename}`);
  }

  /**
   * Safely writes a file to a validated temp path
   */
  private async safeWriteFile(
    validatedPath: string,
    data: Buffer,
  ): Promise<void> {
    // Validate path is within temp directory
    const tmpDir = os.tmpdir();
    const normalizedPath = path.normalize(validatedPath);
    const normalizedTmpDir = path.normalize(tmpDir);

    if (!normalizedPath.startsWith(normalizedTmpDir)) {
      throw new BadRequestException(
        'Invalid file path: must be within temp directory',
      );
    }

    await fsPromises.writeFile(validatedPath, data);
  }

  /**
   * Safely deletes a file at a validated temp path
   */
  private async safeUnlink(validatedPath: string): Promise<void> {
    // Validate path is within temp directory
    const tmpDir = os.tmpdir();
    const normalizedPath = path.normalize(validatedPath);
    const normalizedTmpDir = path.normalize(tmpDir);

    if (!normalizedPath.startsWith(normalizedTmpDir)) {
      throw new BadRequestException(
        'Invalid file path: must be within temp directory',
      );
    }

    await fsPromises.unlink(validatedPath);
  }

  @Post('/offline/upload-files')
  @ApiConsumes('multipart/form-data')
  @ApiOperation({
    summary: 'Create project by uploading ACDB and workspace files',
    description: 'Creates a new project by uploading ACDB and workspace files',
  })
  @ApiExtraModels(ApiResult, ProjectInfoResponseDto)
  @ApiResponse({
    description: 'File opened successfully',
    status: HttpStatus.CREATED,
    schema: {
      allOf: [
        {$ref: getSchemaPath(ApiResult)},
        {
          properties: {
            data: {$ref: getSchemaPath(ProjectInfoResponseDto)},
          },
        },
      ],
    },
  })
  @ApiResponse({
    status: HttpStatus.BAD_REQUEST,
    description: 'Invalid input',
    schema: {
      allOf: [
        {$ref: getSchemaPath(ApiResult)},
        {
          properties: {
            data: {
              type: 'object',
              nullable: true,
            },
          },
        },
      ],
    },
  })
  @ApiBody({
    description: 'Upload two required files: acdbFile and workspaceFile',
    schema: {
      type: 'object',
      properties: {
        acdbFile: {type: 'string', format: 'binary'},
        workspaceFile: {type: 'string', format: 'binary'},
      },
      required: ['acdbFile', 'workspaceFile'],
    },
  })
  @UseInterceptors(
    FileFieldsInterceptor(
      [
        {name: 'acdbFile', maxCount: 1},
        {name: 'workspaceFile', maxCount: 1},
      ],
      {
        // eslint-disable-next-line sonarjs/content-length
        storage: memoryStorage(),
        limits: {
          fileSize: 7_500_000, // 7.5MB = 7,500,000 bytes (safely under SonarJS 8MB limit)
        },
      },
    ),
  )
  async createProjectFromFiles(
    @UploadedFiles()
    files: {
      acdbFile: Express.Multer.File[];
      workspaceFile: Express.Multer.File[];
    },
    @Body() _updateProjectInfoRequest: ProjectInfoUpdateDto,
    //@Request() req: any,
  ): Promise<ApiResult<ProjectInfoResponseDto>> {
    this.logger.logInfo({
      component: 'ProjectController',
      eventName: 'uploadArcDbFiles',
      description: 'Method called',
      tag: 'file-upload',
    });
    const acdb = files?.acdbFile?.[0];
    const awsp = files?.workspaceFile?.[0];

    if (!acdb || !awsp) {
      throw new BadRequestException(
        'Both acdbFile and workspaceFile are required',
      );
    }

    // Validate extensions early
    const acdbName = acdb.originalname?.toLowerCase() ?? '';
    const awspName = awsp.originalname?.toLowerCase() ?? '';
    if (!acdbName.endsWith('.acdb')) {
      throw new BadRequestException(
        'Invalid acdb file extension; expected .acdb',
      );
    }
    if (!awspName.endsWith('.awsp')) {
      throw new BadRequestException(
        'Invalid workspace file extension; expected .awsp',
      );
    }

    const acdbPath = this.createSafeTempPath(acdb.originalname);
    const awspPath = this.createSafeTempPath(awsp.originalname);

    // Write Multer buffers to temp files
    await this.safeWriteFile(acdbPath, acdb.buffer);
    await this.safeWriteFile(awspPath, awsp.buffer);

    const acdbRef: PathRef = {
      kind: 'path',
      name: acdb.originalname,
      mimeType: acdb.mimetype,
      uri: acdbPath,
    };
    const awspRef: PathRef = {
      kind: 'path',
      name: awsp.originalname,
      mimeType: awsp.mimetype,
      uri: awspPath,
    };

    // Dispatch command
    const result = await this.commandBus.execute<UploadFileResult>(
      new UploadFileCommand(acdbRef, awspRef),
    );

    // Cleanup temp files after successful processing
    await Promise.allSettled([
      this.safeUnlink(acdbPath),
      this.safeUnlink(awspPath),
    ]);

    const parsedProjectId = Number.parseInt(result.projectId, 10);
    const projectDto = await this.queryBus.execute<ProjectDto>(
      new GetProjectQuery(parsedProjectId),
    );

    const projectdetails: ProjectInfoResponseDto = {
      projectId: result.projectId,
      name: result.projectName,
      description: result.projectDescription,
      projectType: ProjectType.Offline,
      sessionMode:
        (projectDto.sessionMode as SessionMode) ?? SessionMode.ReadOnly,
    };

    return toApiResult(
      result.issues?.length
        ? Result.partial(projectdetails, result.issues)
        : Result.ok(projectdetails),
    );
  }

  @Get()
  @ApiOperation({
    summary: 'Get all active projects',
    description: 'Provides the list of all active projects',
  })
  @ApiExtraModels(ApiResult, ProjectInfoResponseDto)
  @ApiResponse({
    description: 'Successfully retrieved all projects',
    status: HttpStatus.OK,
    schema: {
      allOf: [
        {$ref: getSchemaPath(ApiResult)},
        {
          properties: {
            data: {
              type: 'array',
              items: {$ref: getSchemaPath(ProjectInfoResponseDto)},
            },
          },
        },
      ],
    },
  })
  async getProjects(
    @ClientId() clientId: string,
  ): Promise<ApiResult<ProjectInfoResponseDto[]>> {
    this.logger.logInfo({
      component: 'ProjectController',
      eventName: 'Fetching all projects',
      description: 'Retrieving all active projects for the client' + clientId,
      tag: 'project',
    });

    const results = await this.queryBus.execute<ProjectDto[]>(
      new GetProjectsQuery(),
    );

    const dtos: ProjectInfoResponseDto[] = results.map(r => ({
      projectId: String(r.projectId),
      name: r.name,
      description: r.description,
      projectType: r.type as ProjectType,
      sessionMode: (r.sessionMode as SessionMode) ?? SessionMode.ReadOnly,
    }));

    return toApiResult(Result.ok(dtos));
  }

  @Get('/:projectId')
  @ApiParam({name: 'projectId', description: 'Id of project', required: true})
  @ApiOperation({
    summary: 'Get project information',
    description: 'Get project information based on project Id.',
  })
  @ApiExtraModels(ApiResult, ProjectInfoResponseDto)
  @ApiResponse({
    status: HttpStatus.OK,
    schema: {
      allOf: [
        {$ref: getSchemaPath(ApiResult)},
        {
          properties: {
            data: {$ref: getSchemaPath(ProjectInfoResponseDto)},
          },
        },
      ],
    },
  })
  @ApiResponse({
    status: HttpStatus.NOT_FOUND,
    description: 'Project does not exist',
    schema: {
      allOf: [
        {$ref: getSchemaPath(ApiResult)},
        {
          properties: {
            data: {
              type: 'object',
              nullable: true,
            },
          },
        },
      ],
    },
  })
  async getProject(
    @Param('projectId') projectId: string,
  ): Promise<ApiResult<ProjectInfoResponseDto>> {
    return this.fetchProjectInfoResponse(projectId);
  }

  @Patch('/:projectId')
  @ApiParam({name: 'projectId', description: 'Id of project', required: true})
  @ApiBody({type: ProjectInfoUpdateDto})
  @ApiOperation({
    summary: 'Update project name and description',
    description: 'Update project name and description based on project Id.',
  })
  @ApiExtraModels(ApiResult, ProjectInfoResponseDto)
  @ApiResponse({
    status: HttpStatus.OK,
    schema: {
      allOf: [
        {$ref: getSchemaPath(ApiResult)},
        {
          properties: {
            data: {$ref: getSchemaPath(ProjectInfoResponseDto)},
          },
        },
      ],
    },
  })
  @ApiResponse({
    status: HttpStatus.BAD_REQUEST,
    description: 'Invalid inputs',
    schema: {
      allOf: [
        {$ref: getSchemaPath(ApiResult)},
        {
          properties: {
            data: {
              type: 'object',
              nullable: true,
            },
          },
        },
      ],
    },
  })
  @ApiResponse({
    status: HttpStatus.NOT_FOUND,
    description: 'Project does not exist',
    schema: {
      allOf: [
        {$ref: getSchemaPath(ApiResult)},
        {
          properties: {
            data: {
              type: 'object',
              nullable: true,
            },
          },
        },
      ],
    },
  })
  async updateProjectInfo(
    @Param('projectId') projectId: string,
    @Body() updateProjectInfoRequest: ProjectInfoUpdateDto,
  ): Promise<ApiResult<ProjectInfoResponseDto>> {
    const parsedProjectId = Number.parseInt(projectId, 10);
    if (Number.isNaN(parsedProjectId)) {
      throw new BadRequestException(`Invalid project ID: ${projectId}`);
    }

    await this.commandBus.execute<void>(
      new UpdateProjectCommand(
        parsedProjectId,
        updateProjectInfoRequest.name,
        updateProjectInfoRequest.description,
      ),
    );

    const result = await this.queryBus.execute<ProjectDto>(
      new GetProjectQuery(parsedProjectId),
    );

    const dto: ProjectInfoResponseDto = {
      projectId: String(result.projectId),
      name: result.name,
      description: result.description,
      projectType: result.type as ProjectType,
      sessionMode: (result.sessionMode as SessionMode) ?? SessionMode.ReadOnly,
    };

    return toApiResult(Result.ok(dto));
  }

  @Post('/:projectId/connect')
  @ApiParam({name: 'projectId', description: 'Id of project', required: true})
  @ApiOperation({
    summary: 'Connect to existing project',
    description: 'Establish connection to an existing project for active use.',
  })
  @ApiExtraModels(ApiResult, ProjectInfoResponseDto)
  @ApiResponse({
    status: HttpStatus.OK,
    schema: {
      allOf: [
        {$ref: getSchemaPath(ApiResult)},
        {
          properties: {
            data: {$ref: getSchemaPath(ProjectInfoResponseDto)},
          },
        },
      ],
    },
  })
  @ApiResponse({
    status: HttpStatus.NOT_FOUND,
    description: 'Project does not exist',
    schema: {
      allOf: [
        {$ref: getSchemaPath(ApiResult)},
        {
          properties: {
            data: {
              type: 'object',
              nullable: true,
            },
          },
        },
      ],
    },
  })
  async connectToProject(
    @Param('projectId') projectId: string,
  ): Promise<ApiResult<ProjectInfoResponseDto>> {
    return this.fetchProjectInfoResponse(projectId);
  }

  @Post('/:projectId/disconnect')
  @ApiParam({name: 'projectId', description: 'Id of project', required: true})
  @ApiOperation({
    summary: 'Disconnect from project',
    description:
      'Disconnect from project while keeping it available for future connections.',
  })
  @ApiExtraModels(ApiResult, ProjectInfoResponseDto)
  @ApiResponse({
    status: HttpStatus.OK,
    schema: {
      allOf: [
        {$ref: getSchemaPath(ApiResult)},
        {
          properties: {
            data: {$ref: getSchemaPath(ProjectInfoResponseDto)},
          },
        },
      ],
    },
  })
  @ApiResponse({
    status: HttpStatus.NOT_FOUND,
    description: 'Project does not exist',
    schema: {
      allOf: [
        {$ref: getSchemaPath(ApiResult)},
        {
          properties: {
            data: {
              type: 'object',
              nullable: true,
            },
          },
        },
      ],
    },
  })
  async disconnectFromProject(
    @Param('projectId') projectId: string,
  ): Promise<ApiResult<ProjectInfoResponseDto>> {
    return this.fetchProjectInfoResponse(projectId);
  }

  /**
   * Downloads ACDB and workspace files for a project as multipart/form-data.
   *
   * This endpoint returns both files in a single response using the multipart/form-data format,
   * which mirrors the format used by the upload endpoint. This ensures symmetry in the API design.
   *
   * **Response Format:**
   * - Content-Type: `multipart/form-data; boundary=<generated-boundary>`
   * - Body: RFC 2046 compliant multipart response containing two parts:
   *   1. `acdbFile`: Binary ACDB calibration database file
   *   2. `workspaceFile`: Binary workspace configuration file
   *
   * **Parsing the Response:**
   *
   * Most HTTP clients have built-in multipart parsing support:
   *
   * - **JavaScript (Browser):**
   *   ```javascript
   *   const formData = await response.formData();
   *   const acdbFile = formData.get('acdbFile');
   *   const workspaceFile = formData.get('workspaceFile');
   *   ```
   *
   * - **Node.js (with busboy):**
   *   ```javascript
   *   const busboy = require('busboy');
   *   const bb = busboy({ headers: response.headers });
   *   bb.on('file', (name, file, info) => {
   *     // name will be 'acdbFile' or 'workspaceFile'
   *   });
   *   response.pipe(bb);
   *   ```
   *
   * **Why Multipart Format?**
   * - Mirrors the upload endpoint format (symmetry)
   * - Standard HTTP format (RFC 2046)
   * - Efficient binary transfer (no base64 encoding overhead)
   * - Widely supported by HTTP clients
   *
   * @param projectId - The ID of the project to download files for
   * @param res - Express response object (injected by NestJS)
   * @returns void - Response is sent directly via the res object
   *
   * @throws {NotFoundException} If the project does not exist
   * @throws {InternalServerErrorException} If file generation fails
   */
  @Get('/:projectId/download-files')
  @ApiParam({name: 'projectId', description: 'Id of project', required: true})
  @ApiOperation({
    summary: 'Download the ACDB and workspace files as multipart/form-data',
    description:
      'Downloads both ACDB and workspace files in a single multipart response. ' +
      'The response format mirrors the upload endpoint for API symmetry. ' +
      'See documentation for parsing examples in various languages.',
  })
  @ApiResponse({
    status: HttpStatus.OK,
    description:
      'Files downloaded successfully as multipart/form-data. ' +
      'Parse the response using standard HTTP client multipart parsers.',
    content: {
      'multipart/form-data': {
        schema: {
          type: 'object',
          properties: {
            acdbFile: {
              type: 'string',
              format: 'binary',
              description: 'ACDB calibration database file (binary)',
            },
            workspaceFile: {
              type: 'string',
              format: 'binary',
              description: 'Workspace configuration file (binary)',
            },
          },
        },
      },
    },
  })
  @ApiResponse({
    status: HttpStatus.NOT_FOUND,
    description: 'Project does not exist',
  })
  async downloadArcDbFiles(
    @Param('projectId') projectId: string,
    @Res() res: Response,
    @ClientId() clientId: string,
  ): Promise<void> {
    this.logger.logInfo({
      component: 'ProjectController',
      eventName: 'downloadArcDbFiles',
      description: 'Downloading files as multipart response',
      tag: 'file-download',
    });

    const result = await this.queryBus.execute<DownloadFileResult>(
      new DownloadFileQuery(Number(projectId), clientId),
    );

    // Send multipart response using helper
    MultipartResponseHelper.sendMultipartResponse(res, [
      {
        name: 'acdbFile',
        filename: result.acdbFile.name,
        content: result.acdbFile.content,
        contentType: result.acdbFile.fileType,
      },
      {
        name: 'workspaceFile',
        filename: result.workspaceFile.name,
        content: result.workspaceFile.content,
        contentType: result.workspaceFile.fileType,
      },
    ]);

    this.logger.logInfo({
      component: 'ProjectController',
      eventName: 'downloadArcDbFiles',
      description: 'Multipart response sent successfully',
      tag: 'file-download',
    });
  }

  @Get('/:projectId/file-properties')
  @ApiParam({name: 'projectId', description: 'Id of project', required: true})
  @ApiOperation({
    summary: 'Get ACDB project file properties',
    description:
      'Retrieves file properties including ACDB version, codec information, and OEM details',
  })
  @ApiExtraModels(ApiResult, ProjectFilePropertiesResponseDto)
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'Project file properties retrieved successfully',
    schema: {
      allOf: [
        {$ref: getSchemaPath(ApiResult)},
        {
          properties: {
            data: {$ref: getSchemaPath(ProjectFilePropertiesResponseDto)},
          },
        },
      ],
    },
  })
  @ApiResponse({
    status: HttpStatus.NOT_FOUND,
    description: 'Project or file properties not found',
    schema: {
      allOf: [
        {$ref: getSchemaPath(ApiResult)},
        {
          properties: {
            data: {
              type: 'object',
              nullable: true,
            },
          },
        },
      ],
    },
  })
  async getFileProperties(
    @Param('projectId') projectId: string,
    @ClientId() clientId: string,
  ): Promise<ApiResult<ProjectFilePropertiesResponseDto>> {
    const result = await this.queryBus.execute<ProjectFilePropertiesResult>(
      new ProjectFilePropertiesQuery(projectId, clientId),
    );

    return toApiResult(Result.ok(result));
  }

  @Post('/:projectId/validate')
  @HttpCode(HttpStatus.OK)
  @ApiParam({name: 'projectId', description: 'Id of project', required: true})
  @ApiBody({type: ValidateFileRequestDto, required: false})
  @ApiOperation({
    summary: 'Run validation on the project file',
    description:
      'Runs the validation rules of the requested group against the project file and returns the report.\n\n' +
      'The body is optional. When `group` is omitted, `SAVE_FILE` is used.\n\n' +
      'A run that finds issues is still a successful run and returns 200; use `blockedSave` and `summary` to decide what to do next.',
  })
  @ApiExtraModels(ApiResult, ValidateFileResponseDto)
  @ApiResponse({
    status: HttpStatus.OK,
    description:
      'Validation completed; run metadata and summary are in `data`, the issues in the envelope `issues`',
    schema: {
      allOf: [
        {$ref: getSchemaPath(ApiResult)},
        {
          properties: {
            data: {$ref: getSchemaPath(ValidateFileResponseDto)},
          },
        },
      ],
    },
  })
  @ApiResponse({
    status: HttpStatus.BAD_REQUEST,
    description: 'Unknown `group`, or `projectId` is not a valid id',
  })
  @ApiResponse({
    status: HttpStatus.NOT_FOUND,
    description: 'Project or its file does not exist',
  })
  async validateFile(
    @Param('projectId') projectId: string,
    @Body() body: ValidateFileRequestDto,
    @ClientId() clientId: string,
  ): Promise<ApiResult<ValidateFileResponseDto>> {
    const result = await this.queryBus.execute<Result<ValidateFileResult>>(
      new ValidateFileQuery(projectId, body.group, clientId),
    );

    return toApiResult(result);
  }

  /**
   * FR-REST-006: Fix one stored upload issue per call.
   *
   * The fix runner (FixUploadIssueHandler) manages sessions internally:
   * insert fixes open and close a temporary session; accept fixes need none.
   * No SessionGuard is applied to this route.
   *
   * 200 — fix applied and issue removed.
   * 400 — unknown fixOptionId or clientInputs mismatch.
   * 404 — no stored issue with that uploadIssueKey.
   * 409 — an edit session is already open (insert fix only).
   * 422 — the create command's checks rejected the fix.
   */
  @Post(':projectId/upload-issues/fix')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({summary: 'Fix one stored upload issue'})
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'Fix applied and issue removed',
  })
  @ApiResponse({
    status: HttpStatus.BAD_REQUEST,
    description: 'Unknown fix option or invalid client inputs',
  })
  @ApiResponse({
    status: HttpStatus.NOT_FOUND,
    description: 'No stored issue with that key',
  })
  @ApiResponse({
    status: HttpStatus.CONFLICT,
    description: 'An edit session is already open',
  })
  @ApiResponse({
    status: HttpStatus.UNPROCESSABLE_ENTITY,
    description: 'Fix command check failed',
  })
  async fixUploadIssue(
    @Param('projectId') projectId: string,
    @Body() body: FixUploadIssueRequestDto,
  ): Promise<ApiResult<FixUploadIssueResponseDto>> {
    const result = await this.commandBus.execute<
      Result<FixUploadIssueResponseDto>
    >(
      new FixUploadIssueCommand(
        projectId,
        body.uploadIssueKey,
        body.fixOptionId,
        body.clientInputs ?? {},
      ),
    );
    return toApiResult(result);
  }

  @Post('/:projectId/apply-fix')
  @HttpCode(HttpStatus.OK)
  @UseGuards(SessionGuard)
  @ApiParam({name: 'projectId', description: 'Id of project', required: true})
  @ApiBody({type: ApplyFixRequestDto})
  @ApiOperation({
    summary: 'Apply a validation fix',
    description:
      'Dispatches the fix command described by a validation issue `fixOptions` entry.\n\n' +
      'Send the `commandType` and `commandPayload` of the chosen fix option, with any ' +
      '`requiredClientInputs` filled in. Requires an active edit session; the fix is ' +
      'staged like any other edit and takes effect on commit.\n\n' +
      'Only command types that a validation rule can emit are accepted.',
  })
  @ApiExtraModels(ApiResult)
  @ApiResponse({
    status: HttpStatus.OK,
    description:
      'Fix command executed; any command issues are in the envelope `issues`',
    type: ApiResult,
  })
  @ApiResponse({
    status: HttpStatus.BAD_REQUEST,
    description: 'Unknown `commandType`, or `commandPayload` is malformed',
  })
  @ApiResponse({
    status: HttpStatus.FORBIDDEN,
    description: 'No active edit session (`SESSION_NOT_OPEN`)',
  })
  async applyFix(
    @Param('projectId') _projectId: string,
    @Body() body: ApplyFixRequestDto,
    @ArcSession() session: ActiveSession,
  ): Promise<ApiResult<void>> {
    const command = this.fixCommandDispatcher.create(
      body.commandType,
      body.commandPayload,
    );
    const result = await this.commandBus.execute<Result<unknown>>(
      command,
      session,
    );
    return toApiResult(result, (): void => {
      // Each fix command returns its own result type; only issues go on the wire.
    });
  }

  @Delete('/:projectId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Delete project',
    description: 'Delete the project based on project Id.',
  })
  @ApiParam({name: 'projectId', description: 'Id of project', required: true})
  @ApiResponse({
    description: 'Successfully deleted project',
    status: HttpStatus.NO_CONTENT,
  })
  @ApiResponse({
    status: HttpStatus.NOT_FOUND,
    description: 'Project does not exist',
    schema: {
      allOf: [
        {$ref: getSchemaPath(ApiResult)},
        {
          properties: {
            data: {
              type: 'object',
              nullable: true,
            },
          },
        },
      ],
    },
  })
  async deleteProject(@Param('projectId') projectId: string): Promise<void> {
    const parsedProjectId = Number.parseInt(projectId, 10);
    if (Number.isNaN(parsedProjectId)) {
      throw new BadRequestException(`Invalid project ID: ${projectId}`);
    }
    await this.commandBus.execute<void>(
      new DeleteProjectCommand(parsedProjectId),
    );
  }

  //TODO: Add this API when diff-merge is needed
  /*@Get('/:projectId/preview-changes')
  @ApiParam({name: 'projectId', description: 'Id of project', required: true})
  @ApiOperation({
    summary: 'Preview all ACDB data changes',
    description:
      'Returns a comprehensive summary of all ACDB data changes including:\n' +
      '- Usecases: added, updated, and deleted usecases with unique changes\n' +
      '- Definitions: keys, SPF modules, driver modules, SPF properties, and driver properties\n' +
      '- Module Manager: custom module changes (AMDB)\n' +
      '- Driver Module Data: driver module calibration data changes\n' +
      '- Metadata: usecase categories and aliases\n\n' +
      'This API:\n' +
      '- Validates all staged changes in the database\n' +
      '- Returns a summary of what would be changed\n' +
      '- Does NOT modify the database\n' +
      '- Does NOT perform routing, importing, or merging\n\n' +
      'To actually reconcile staged changes and generate usecases, use the POST /create-usecases endpoint.',
  })
  @ApiExtraModels(
    ApiResult,
    PreviewChangesResponseDto,
    UsecaseActionsDto,
    DefinitionActionsDto,
    ModuleManagerActionsDto,
    DriverModuleDataActionsDto,
    MetaDataActionsDto,
  )
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'Successfully retrieved changes preview',
    schema: {
      allOf: [
        {$ref: getSchemaPath(ApiResult)},
        {
          properties: {
            data: {$ref: getSchemaPath(PreviewChangesResponseDto)},
          },
        },
      ],
    },
  })
  @ApiResponse({
    status: HttpStatus.NOT_FOUND,
    description: 'Project does not exist',
    schema: {
      allOf: [
        {$ref: getSchemaPath(ApiResult)},
        {
          properties: {
            data: {
              type: 'object',
              nullable: true,
            },
          },
        },
      ],
    },
  })
  @ApiResponse({
    status: HttpStatus.UNPROCESSABLE_ENTITY,
    description: 'Failed to get changes preview',
    schema: {
      allOf: [
        {$ref: getSchemaPath(ApiResult)},
        {
          properties: {
            data: {
              type: 'object',
              nullable: true,
            },
          },
        },
      ],
    },
  })
  previewChanges(
    @Param('projectId') _projectId: string,
  ): ApiResult<PreviewChangesResponseDto> {
    const mockResponse: PreviewChangesResponseDto = {
      usecaseData: {
        added: [],
        updated: [],
        deleted: [],
        uniqueChanges: [],
      },
      definitions: {
        keys: {added: [], updated: [], deleted: []},
        spfModules: {added: [], updated: [], deleted: []},
        driverModules: {added: [], updated: [], deleted: []},
        spfProperties: {added: [], updated: [], deleted: []},
        driverProperties: {added: [], updated: [], deleted: []},
      },
      moduleManager: {added: [], updated: [], deleted: []},
      driverModuleData: {added: [], updated: [], deleted: []},
      metadata: {
        usecaseCategories: {added: [], updated: [], deleted: []},
        usecaseAliases: {added: [], updated: [], deleted: []},
      },
    };

    return {
      data: mockResponse,
      success: true,
      message: 'Successfully retrieved changes preview',
    };
  }*/

  @Post('/:projectId/create-usecases')
  @UseGuards(SessionGuard)
  @ApiParam({name: 'projectId', description: 'Id of project', required: true})
  @ApiBody({type: CreateUsecasesRequestDto})
  @ApiOperation({
    summary: 'Reconcile staged changes with database',
    description:
      'Reconciles staged changes with the database using routing logic.\n\n' +
      'This endpoint processes all staged changes and reconciles them into the database state:\n' +
      '- Analyzes staged modules, links, properties, and metadata\n' +
      '- Uses routing logic to discover signal paths\n' +
      '- Generates usecases that represent the discovered paths\n' +
      '- Creates/updates/deletes usecases to match the reconciled state\n' +
      '- Persists all changes to the database\n\n' +
      'The reconciliation process ensures the database state accurately reflects the staged modifications.\n\n' +
      'This operation is idempotent - multiple invocations produce the same result.\n' +
      'If no staged changes exist, returns empty arrays with success: true.\n\n' +
      'Note: warnings and errors arrays are placeholders and will be populated when the validation framework is introduced.',
  })
  @ApiExtraModels(ApiResult, CreateUsecasesResponseDto, UsecaseChangeDetailsDto)
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'Successfully reconciled staged changes',
    schema: {
      allOf: [
        {$ref: getSchemaPath(ApiResult)},
        {
          properties: {
            data: {$ref: getSchemaPath(CreateUsecasesResponseDto)},
          },
        },
      ],
    },
  })
  @ApiResponse({
    status: HttpStatus.NOT_FOUND,
    description: 'Project does not exist',
    schema: {
      allOf: [
        {$ref: getSchemaPath(ApiResult)},
        {
          properties: {
            data: {
              type: 'object',
              nullable: true,
            },
          },
        },
      ],
    },
  })
  @ApiResponse({
    status: HttpStatus.INTERNAL_SERVER_ERROR,
    description: 'Failed to reconcile staged changes',
    schema: {
      allOf: [
        {$ref: getSchemaPath(ApiResult)},
        {
          properties: {
            data: {
              type: 'object',
              nullable: true,
            },
          },
        },
      ],
    },
  })
  async createUsecases(
    @Body() body: CreateUsecasesRequestDto,
    @ArcSession() session: ActiveSession,
  ): Promise<ApiResult<CreateUsecasesResponseDto>> {
    const command = new CreateUsecasesCommand(session.fileSystemId, {
      activeSubgraphs: body.activeSubgraphs,
      usecaseSystemIds: body.usecaseSystemIds,
      includedDataLinkSystemIds: body.includedDataLinkSystemIds,
      includedControlLinkSystemIds: body.includedControlLinkSystemIds,
    });
    const outcomeResult = await this.commandBus.execute<
      Result<RoutingCommandOutcome>
    >(command, session);
    if (outcomeResult.kind === RESULT_KIND.Fail)
      return toApiResult(outcomeResult);
    return toApiResult(
      Result.ok(mapCreateUsecasesResponse(outcomeResult.data)),
    );
  }

  @Post('/:projectId/create-manual-usecases')
  @HttpCode(HttpStatus.OK)
  @UseGuards(SessionGuard)
  @ApiParam({name: 'projectId', description: 'Id of project', required: true})
  @ApiBody({type: CreateManualUsecasesRequestDto})
  @ApiOperation({
    summary: 'Create manual usecases',
    description:
      'Discovers supported topology from the effective manual routing scope and selected relationship/KV eligibility, then creates MANUAL/STAGED usecase changes.\n\n' +
      'The server derives the topology from the current session overlay; activeSubgraphs defines the effective scope and SGKV selections rather than an exact caller-specified path.',
  })
  @ApiExtraModels(
    ApiResult,
    CreateManualUsecasesResponseDto,
    UsecaseChangeDetailsDto,
  )
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'Successfully created manual usecases',
    schema: {
      allOf: [
        {$ref: getSchemaPath(ApiResult)},
        {
          properties: {
            data: {$ref: getSchemaPath(CreateManualUsecasesResponseDto)},
          },
        },
      ],
    },
  })
  @ApiResponse({
    status: HttpStatus.BAD_REQUEST,
    description: 'Invalid manual usecase request',
    schema: {
      allOf: [
        {$ref: getSchemaPath(ApiResult)},
        {
          properties: {
            data: {
              type: 'object',
              nullable: true,
            },
          },
        },
      ],
    },
  })
  @ApiResponse({
    status: HttpStatus.FORBIDDEN,
    description: 'An active DESIGNER or DIFF_MERGE session is required',
    schema: {
      allOf: [
        {$ref: getSchemaPath(ApiResult)},
        {
          properties: {
            data: {
              type: 'object',
              nullable: true,
            },
          },
        },
      ],
    },
  })
  @ApiResponse({
    status: HttpStatus.UNPROCESSABLE_ENTITY,
    description:
      'Manual routing validation failed, including a detected data-link cycle',
    schema: {
      allOf: [
        {$ref: getSchemaPath(ApiResult)},
        {
          properties: {
            data: {
              type: 'object',
              nullable: true,
            },
          },
        },
      ],
    },
  })
  @ApiResponse({
    status: HttpStatus.NOT_FOUND,
    description: 'Project does not exist',
    schema: {
      allOf: [
        {$ref: getSchemaPath(ApiResult)},
        {
          properties: {
            data: {
              type: 'object',
              nullable: true,
            },
          },
        },
      ],
    },
  })
  @ApiResponse({
    status: HttpStatus.INTERNAL_SERVER_ERROR,
    description: 'Failed to create manual usecases',
    schema: {
      allOf: [
        {$ref: getSchemaPath(ApiResult)},
        {
          properties: {
            data: {
              type: 'object',
              nullable: true,
            },
          },
        },
      ],
    },
  })
  async createManualUsecases(
    @Body() body: CreateManualUsecasesRequestDto,
    @ArcSession() session: ActiveSession,
  ): Promise<ApiResult<CreateManualUsecasesResponseDto>> {
    const command = new CreateManualUsecasesCommand(session.fileSystemId, {
      activeSubgraphs: body.activeSubgraphs,
      includedDataLinkSystemIds: body.includedDataLinkSystemIds,
      includedControlLinkSystemIds: body.includedControlLinkSystemIds,
    });
    const outcomeResult = await this.commandBus.execute<
      Result<RoutingCommandOutcome>
    >(command, session);
    if (outcomeResult.kind === RESULT_KIND.Fail)
      return toApiResult(outcomeResult);
    return toApiResult(
      Result.ok(mapCreateUsecasesResponse(outcomeResult.data)),
    );
  }

  @Post('/:projectId/stage-usecases')
  @ApiParam({name: 'projectId', description: 'Id of project', required: true})
  @ApiBody({type: StageUsecasesRequestDto})
  @ApiOperation({
    summary: 'Stage usecases',
    description: 'Stage usecase changes in the project based on project Id.',
  })
  @ApiExtraModels(ApiResult, StageUsecasesResponseDto)
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'Successfully staged usecases',
    schema: {
      allOf: [
        {$ref: getSchemaPath(ApiResult)},
        {
          properties: {
            data: {$ref: getSchemaPath(StageUsecasesResponseDto)},
          },
        },
      ],
    },
  })
  @ApiResponse({
    status: HttpStatus.BAD_REQUEST,
    description: 'Invalid input',
    schema: {
      allOf: [
        {$ref: getSchemaPath(ApiResult)},
        {
          properties: {
            data: {
              type: 'object',
              nullable: true,
            },
          },
        },
      ],
    },
  })
  @ApiResponse({
    status: HttpStatus.NOT_FOUND,
    description: 'Project does not exist',
    schema: {
      allOf: [
        {$ref: getSchemaPath(ApiResult)},
        {
          properties: {
            data: {
              type: 'object',
              nullable: true,
            },
          },
        },
      ],
    },
  })
  @UseGuards(SessionGuard)
  @HttpCode(HttpStatus.OK)
  async stageUsecases(
    @Param('projectId') _projectId: string,
    @Body() body: StageUsecasesRequestDto,
    @ArcSession() session: ActiveSession,
  ): Promise<StageUsecasesResponseDto> {
    const systemIds = body.systemIds.map(Number);
    const result = await this.commandBus.execute<
      Result<UsecaseChangesetResult>
    >(new StageUsecasesCommand(systemIds), session);
    if (result.kind === RESULT_KIND.Fail)
      throw new InternalServerErrorException(
        'Stage usecases failed unexpectedly',
      );
    return result.data;
  }

  @Post('/:projectId/unstage-usecases')
  @ApiParam({name: 'projectId', description: 'Id of project', required: true})
  @ApiBody({type: UnstageUsecasesRequestDto})
  @ApiOperation({
    summary: 'Unstage usecases',
    description: 'Unstage usecase changes in the project based on project Id.',
  })
  @ApiExtraModels(ApiResult, UnstageUsecasesResponseDto)
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'Successfully unstaged usecases',
    schema: {
      allOf: [
        {$ref: getSchemaPath(ApiResult)},
        {
          properties: {
            data: {$ref: getSchemaPath(UnstageUsecasesResponseDto)},
          },
        },
      ],
    },
  })
  @ApiResponse({
    status: HttpStatus.BAD_REQUEST,
    description: 'Invalid input',
    schema: {
      allOf: [
        {$ref: getSchemaPath(ApiResult)},
        {
          properties: {
            data: {
              type: 'object',
              nullable: true,
            },
          },
        },
      ],
    },
  })
  @ApiResponse({
    status: HttpStatus.NOT_FOUND,
    description: 'Project does not exist',
    schema: {
      allOf: [
        {$ref: getSchemaPath(ApiResult)},
        {
          properties: {
            data: {
              type: 'object',
              nullable: true,
            },
          },
        },
      ],
    },
  })
  @UseGuards(SessionGuard)
  @HttpCode(HttpStatus.OK)
  async unstageUsecases(
    @Param('projectId') _projectId: string,
    @Body() body: UnstageUsecasesRequestDto,
    @ArcSession() session: ActiveSession,
  ): Promise<UnstageUsecasesResponseDto> {
    const systemIds = body.systemIds.map(Number);
    const result = await this.commandBus.execute<
      Result<UsecaseChangesetResult>
    >(new UnstageUsecasesCommand(systemIds), session);
    if (result.kind === RESULT_KIND.Fail)
      throw new InternalServerErrorException(
        'Unstage usecases failed unexpectedly',
      );
    return result.data;
  }

  @Post('/:projectId/commit-changes')
  @UseGuards(SessionGuard)
  @HttpCode(HttpStatus.OK)
  @ApiParam({name: 'projectId', description: 'Id of project', required: true})
  @ApiBody({type: CommitChangesRequestDto})
  @ApiOperation({
    summary: 'Commit changes',
    description:
      'Atomically applies every staged edit action in the active project session. ' +
      'Unstaged actions remain pending. The request does not accept selective change IDs.',
  })
  @ApiExtraModels(CommitChangesResponseDto)
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'Successfully committed changes',
    type: CommitChangesResponseDto,
  })
  @ApiResponse({
    status: HttpStatus.BAD_REQUEST,
    description: 'Invalid input or missing dependencies',
    schema: {
      allOf: [
        {$ref: getSchemaPath(ApiResult)},
        {
          properties: {
            data: {
              type: 'object',
              nullable: true,
            },
          },
        },
      ],
    },
  })
  @ApiResponse({
    status: HttpStatus.UNPROCESSABLE_ENTITY,
    description: 'Commit validation failed',
  })
  async commitChanges(
    @Param('projectId') projectId: string,
    @Body() _commitChangesRequest: CommitChangesRequestDto,
    @ArcSession() session: ActiveSession,
  ): Promise<ApiResult<CommitChangesResponseDto>> {
    const result = await this.commandBus.execute<Result<Record<string, never>>>(
      new ApplyChangesCommand(projectId),
      session,
    );
    return toApiResult(result);
  }

  @Post('/:projectId/discard-changes')
  @UseGuards(SessionGuard)
  @HttpCode(HttpStatus.OK)
  @ApiParam({name: 'projectId', description: 'Id of project', required: true})
  @ApiBody({type: DiscardChangesRequestDto})
  @ApiOperation({
    summary: 'Discard changes',
    description:
      'Atomically removes every edit action in the active project session. ' +
      'Permanent tables and session commit records are unchanged.',
  })
  @ApiExtraModels(DiscardChangesResponseDto)
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'Successfully discarded changes',
    type: DiscardChangesResponseDto,
  })
  @ApiResponse({
    status: HttpStatus.BAD_REQUEST,
    description: 'Invalid input',
    schema: {
      allOf: [
        {$ref: getSchemaPath(ApiResult)},
        {
          properties: {
            data: {
              type: 'object',
              nullable: true,
            },
          },
        },
      ],
    },
  })
  @ApiResponse({
    status: HttpStatus.NOT_FOUND,
    description: 'Project does not exist',
    schema: {
      allOf: [
        {$ref: getSchemaPath(ApiResult)},
        {
          properties: {
            data: {
              type: 'object',
              nullable: true,
            },
          },
        },
      ],
    },
  })
  async discardChanges(
    @Param('projectId') projectId: string,
    @Body() _discardChangesRequest: DiscardChangesRequestDto,
    @ArcSession() session: ActiveSession,
  ): Promise<DiscardChangesResponseDto> {
    await this.commandBus.execute<Result<Record<string, never>>>(
      new DiscardChangesCommand(projectId),
      session,
    );
    return {};
  }

  @Post('/:projectId/start-session')
  @ApiParam({name: 'projectId', description: 'Id of project', required: true})
  @ApiBody({type: StartSessionRequestDto})
  @ApiOperation({
    summary: 'Start a new session',
    description:
      'Start a new session with specified mode. Returns error if a session is already active.\n\n' +
      '## Session Modes & Supported Operations\n\n' +
      '### READONLY (default — not a startable mode)\n' +
      '- Implicit state when no active session exists\n' +
      '- Every project begins in READONLY; it returns to READONLY after end-session\n' +
      '- Read APIs work without any session; start-session is not needed or allowed for READONLY\n\n' +
      '### TUNING\n' +
      '- Read APIs\n' +
      '- Tuning/Calibration APIs (get-cal-data, set-cal-data, goto-change)\n' +
      '- Change Management APIs\n\n' +
      '### DESIGNER\n' +
      '- Read APIs\n' +
      '- Tuning APIs\n' +
      '- Designer APIs (add-module, add-data-link, etc.)\n' +
      '- Change Management APIs\n\n' +
      '### DISCOVERY_WIZARD\n' +
      '- Read APIs\n' +
      '- Import/Discovery APIs (import-h2xml)\n' +
      '- Change Management APIs\n\n' +
      '### DIFF_MERGE\n' +
      '- Read APIs\n' +
      '- Tuning APIs\n' +
      '- Designer APIs\n' +
      '- Diff/Merge APIs (diff-files, merge-changes)\n' +
      '- Change Management APIs\n\n' +
      '**Important**: If an invalid API is called during a session, it will return `403 Forbidden` with error code `INVALID_OPERATION_FOR_MODE`.\n\n',
  })
  @ApiExtraModels(ApiResult, SessionResponseDto, StartSessionRequestDto)
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'Session started successfully',
    schema: {
      allOf: [
        {$ref: getSchemaPath(ApiResult)},
        {
          properties: {
            data: {$ref: getSchemaPath(SessionResponseDto)},
          },
        },
      ],
    },
  })
  @ApiResponse({
    status: HttpStatus.BAD_REQUEST,
    description: 'Invalid input or session already active',
    schema: {
      allOf: [
        {$ref: getSchemaPath(ApiResult)},
        {
          properties: {
            data: {
              type: 'object',
              nullable: true,
            },
          },
        },
      ],
    },
  })
  @ApiResponse({
    status: HttpStatus.NOT_FOUND,
    description: 'Project does not exist',
    schema: {
      allOf: [
        {$ref: getSchemaPath(ApiResult)},
        {
          properties: {
            data: {
              type: 'object',
              nullable: true,
            },
          },
        },
      ],
    },
  })
  async startSession(
    @Param('projectId') projectId: string,
    @Body() dto: StartSessionRequestDto,
  ): Promise<ApiResult<SessionResponseDto>> {
    const result = await this.commandBus.execute<Result<SessionResult>>(
      new StartSessionCommand(projectId, dto.mode as CoreSessionMode),
    );
    return toApiResult(result, s => ({
      projectId: s.projectId,
      sessionMode: s.sessionMode as unknown as SessionMode,
      summary: s.summary,
    }));
  }

  @Post('/:projectId/end-session')
  @UseGuards(SessionGuard)
  @HttpCode(HttpStatus.OK)
  @ApiParam({name: 'projectId', description: 'Id of project', required: true})
  @ApiOperation({
    summary: 'End the current session',
    description:
      'End the current active session. This operation will:\n' +
      '1. Verify no staged changes remain (returns 422 STAGED_CHANGES_EXIST if any exist — commit or discard them first)\n' +
      '2. Discard all unstaged changes\n' +
      '3. Return project to READONLY (the default no-session state — the active session is ended or deleted)\n' +
      '4. Return a summary of discarded changes\n\n' +
      'If any error occurs during this operation, the session will remain active.',
  })
  @ApiExtraModels(ApiResult, SessionResponseDto)
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'Session ended successfully with change summary',
    schema: {
      allOf: [
        {$ref: getSchemaPath(ApiResult)},
        {
          properties: {
            data: {$ref: getSchemaPath(SessionResponseDto)},
          },
        },
      ],
    },
  })
  @ApiResponse({
    status: HttpStatus.UNPROCESSABLE_ENTITY,
    description:
      'Staged changes exist — commit or discard them before ending the session',
    schema: {
      example: {
        statusCode: 422,
        errorCode: 'STAGED_CHANGES_EXIST',
        message:
          'Cannot end session: 3 staged change(s) must be committed or discarded first.',
        details: {stagedCount: 3},
      },
    },
  })
  @ApiResponse({
    status: HttpStatus.BAD_REQUEST,
    description: 'No active session',
    schema: {
      allOf: [
        {$ref: getSchemaPath(ApiResult)},
        {
          properties: {
            data: {
              type: 'object',
              nullable: true,
            },
          },
        },
      ],
    },
  })
  @ApiResponse({
    status: HttpStatus.NOT_FOUND,
    description: 'Project does not exist',
    schema: {
      allOf: [
        {$ref: getSchemaPath(ApiResult)},
        {
          properties: {
            data: {
              type: 'object',
              nullable: true,
            },
          },
        },
      ],
    },
  })
  async endSession(
    @Param('projectId') _projectId: string,
    @ArcSession() session: ActiveSession,
  ): Promise<ApiResult<SessionResponseDto>> {
    const result = await this.commandBus.execute<Result<SessionResult>>(
      new EndSessionCommand(session.projectId),
      session,
    );
    return toApiResult(result, s => ({
      projectId: s.projectId,
      sessionMode: s.sessionMode as unknown as SessionMode,
      summary: s.summary,
    }));
  }

  private async fetchProjectInfoResponse(
    projectId: string,
  ): Promise<ApiResult<ProjectInfoResponseDto>> {
    const parsedProjectId = Number.parseInt(projectId, 10);
    if (Number.isNaN(parsedProjectId)) {
      throw new BadRequestException(`Invalid project ID: ${projectId}`);
    }
    const result = await this.queryBus.execute<ProjectDto>(
      new GetProjectQuery(parsedProjectId),
    );
    const dto: ProjectInfoResponseDto = {
      projectId: String(result.projectId),
      name: result.name,
      description: result.description,
      projectType: result.type as ProjectType,
      sessionMode: (result.sessionMode as SessionMode) ?? SessionMode.ReadOnly,
    };
    return toApiResult(Result.ok(dto));
  }
}

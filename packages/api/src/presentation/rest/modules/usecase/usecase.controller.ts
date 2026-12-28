/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {
  BadRequestException,
  Controller,
  Get,
  NotImplementedException,
  Post,
  Patch,
  UseGuards,
  HttpCode,
  HttpStatus,
  UseInterceptors,
  Param,
  ParseIntPipe,
  Body,
  Query,
} from '@nestjs/common';
import {ApiTags, ApiQuery, ApiExtraModels, ApiParam} from '@nestjs/swagger';
import {UpdateSubsystemResponseDto as SubsystemResponseDto} from '../subsystem/dto/response/update-subsystem-response.dto.js';
import {BaseController} from '../base/base.controller.js';
import {AuthGuard} from '@nestjs/passport';
import {ClientId} from '../../../../decorators/client-id.decorator.js';
import {
  UsecaseResponseDto,
  SubsystemFilteredUsecasesResponseDto,
} from './dto/usecase-response.dto.js';
import {ComponentsResponseDto} from '../../common/dto/component-collection-response.dto.js';
import {ComponentsWithSubsystemsResponseDto} from '../../common/dto/component-collection-with-subsystems.dto.js';
import {UpdateUsecaseRequestDto} from './dto/request/update-usecase-request.dto.js';
import {UpdateUsecaseResponseDto} from '../../common/dto/usecase/update-usecase-response.dto.js';
import {SystemIdsRequestDto} from '../../common/dto/index.js';
import {ApiDocumentationWithExample} from '../../common/swagger-doc/swagger.decorator.js';
import {ApiResult} from '../../common/dto/api-response/api-result.dto.js';
import {PartialSuccessInterceptor} from '../../common/interceptors/partial-success.interceptor.js';
import {toApiResult} from '../../common/result/to-api-result.js';
import {EndPointLink} from '../../common/utils/index.js';
import {SessionGuard} from '../../../../guards/session-guard.js';
import {ArcSession} from '../../../../guards/arc-session.decorator.js';
import {
  DeleteUsecasesConfirmationDetailsDto,
  DeleteUsecasesRequestDto,
  DeleteUsecasesResponseDto,
} from './dto/delete-usecases.dto.js';
import {
  CommandBus,
  DeleteUsecasesCommand,
  DeleteUsecasesRequestSchema,
  type ActiveSession,
  type DeleteUsecasesResult,
  QueryBus,
  GetAllUseCasesQuery,
  GetComponentsQuery,
  GetComponentsWithSubsystemsQuery,
  GetSubsystemFilteredUsecasesQuery,
  type Result,
  type UseCaseDto as CoreUseCaseDto,
  type ComponentCollectionDto as CoreComponentCollectionDto,
  type ComponentCollectionWithSubsystemsDto as CoreComponentsWithSubsystemsResponseDto,
  type SubsystemFilteredReadModel,
  COMPONENT_SCOPE_TYPE,
  RESULT_KIND,
  FilterParser,
  validateFilterFields,
} from '@arc/core';

/**
 * Valid filter fields for GET /usecases.
 * Adding a new field: add here + add matching .register() in USECASE_PARAM_FILTER.
 */
const USECASE_ALLOWED_FILTER_FIELDS: ReadonlySet<string> = new Set([
  'spfModuleInstanceNaturalId',
  'subgraphNaturalId',
  'containerNaturalId',
]);

/**
 * Valid filter fields for GET /usecases/filtered-by-subsystem.
 * This endpoint extends GET /usecases, so all existing filters remain valid.
 */
const SUBSYSTEM_FILTER_ALLOWED_FIELDS: ReadonlySet<string> = new Set([
  ...USECASE_ALLOWED_FILTER_FIELDS,
  'subsystemId',
]);

function toSubsystemFilteredUsecasesResponse(
  group: SubsystemFilteredReadModel,
) {
  return Object.assign(new SubsystemFilteredUsecasesResponseDto(), group);
}

/**
 * Turns Zod issues into 400 messages that name the field, for example
 * `{path: ['usecaseSystemIds', 0], message: 'must be a decimal integer string'}`
 * becomes `usecaseSystemIds.0: must be a decimal integer string`. Thrown in a
 * `BadRequestException`, they get the 400 shape of class-validator failures.
 */
function bodyIssueMessages(
  issues: readonly {path: readonly PropertyKey[]; message: string}[],
): string[] {
  return issues.map(issue =>
    issue.path.length > 0
      ? `${issue.path.map(String).join('.')}: ${issue.message}`
      : issue.message,
  );
}

/**
 * Controller to support all usecase related APIs
 */
@ApiTags('usecases')
@Controller('arc-api/v1/projects/:projectId/usecases')
@UseGuards(AuthGuard('jwt'))
@UseInterceptors(PartialSuccessInterceptor)
@ApiParam({
  name: 'projectId',
  type: 'string',
  description: 'The unique identifier of the project',
  example: '12345',
})
@ApiExtraModels(
  UsecaseResponseDto,
  SubsystemFilteredUsecasesResponseDto,
  SubsystemResponseDto,
  ComponentsResponseDto,
  ComponentsWithSubsystemsResponseDto,
)
export class UseCaseController extends BaseController {
  constructor(
    private readonly queryBus: QueryBus,
    private readonly commandBus: CommandBus,
  ) {
    super();
  }

  //#region READ

  //#region Get all usecases

  /**
   * Get all usecases
   */
  @Get()
  @ApiQuery({
    name: 'filter',
    required: false,
    type: 'string',
    description:
      'Filter expression to filter usecases. Supports natural query syntax with explicit operators.\n\n' +
      '**Syntax:**\n' +
      '- Single condition: `field:value`\n' +
      '- AND operator: `field1:value1 AND field2:value2`\n' +
      '- OR operator: `field1:value1 OR field1:value2`\n' +
      '- Parentheses for grouping: `field1:value1 AND (field2:value2 OR field2:value3)`\n\n' +
      '**Valid Fields:**\n' +
      '- `spfModuleInstanceNaturalId`: SPF Module natural instance ID\n' +
      '- `subgraphNaturalId`: Subgraph natural ID\n' +
      '- `containerNaturalId`: Container natural ID\n\n' +
      '**Value Formats:**\n' +
      '- Hexadecimal: `0x7656`\n' +
      '- Decimal: `30294`\n\n' +
      '**Operators:**\n' +
      '- `AND`: Both conditions must be true\n' +
      '- `OR`: At least one condition must be true\n' +
      '- Parentheses `()`: Group conditions for precedence control\n\n' +
      '**Examples:**\n' +
      '- Single condition: `spfModuleInstanceNaturalId:0x7656`\n' +
      '- OR operator: `spfModuleInstanceNaturalId:0x7656 OR spfModuleInstanceNaturalId:0x7657`\n' +
      '- AND operator: `spfModuleInstanceNaturalId:0x7656 AND subgraphNaturalId:0x8978`\n' +
      '- Complex with parentheses: `spfModuleInstanceNaturalId:0x7656 AND (containerNaturalId:0x8976 OR containerNaturalId:0x9877)`\n' +
      '- Multiple ANDs: `spfModuleInstanceNaturalId:0x7656 AND subgraphNaturalId:0x8978 AND containerNaturalId:0x8976`\n' +
      '- Multiple ORs: `spfModuleInstanceNaturalId:0x7656 OR spfModuleInstanceNaturalId:0x7657 OR spfModuleInstanceNaturalId:0x7658`\n\n' +
      '**Note:** Comma-separated values are NOT supported. Use explicit OR operator instead.',
    example: 'spfModuleInstanceNaturalId:0x7656 AND subgraphNaturalId:0x8978',
  })
  @ApiDocumentationWithExample({
    summary: 'Get all usecases with optional filtering',
    description:
      'Returns array of usecases with raw GKV (Graph Key-Value) information.\n\n' +
      '**Response Structure:**\n' +
      'Each response item contains:\n' +
      '- `usecases`: Array containing a single UsecaseIdentifierDto with complete raw GKV\n\n' +
      '**For subsystem-filtered usecases:**\n' +
      '- Use the `/usecases/filtered-by-subsystem` endpoint instead\n\n' +
      '**Optional Filtering:**\n' +
      'You can optionally filter usecases using the `filter` query parameter. ' +
      'The filter supports:\n' +
      '- `spfModuleInstanceNaturalId`: Filter by SPF module natural instance IDs\n' +
      '- `subgraphNaturalId`: Filter by subgraph natural IDs\n' +
      '- `containerNaturalId`: Filter by container natural IDs\n' +
      '- Operators: Use `AND`, `OR`, and parentheses for complex filtering\n\n' +
      'See the filter parameter documentation for detailed examples and usage.',
    responses: [
      {
        status: HttpStatus.OK,
        description: 'Usecases returned successfully with raw GKV information',
        dto: [UsecaseResponseDto],
        example: {
          className: 'UseCaseIdentifierCollectionExample',
        },
      },
      {
        status: HttpStatus.BAD_REQUEST,
        description: 'Invalid filter parameter',
      },
      {
        status: HttpStatus.NOT_FOUND,
        description: 'Project not found or no use cases found',
      },
    ],
  })
  async getAllUsecases(
    @Param('projectId') projectId: string,
    @ClientId() clientId: string,
    @Query('filter') filterExpression?: string,
  ): Promise<ApiResult<UsecaseResponseDto[]>> {
    const parsedProjectId = Number.parseInt(projectId, 10);
    if (Number.isNaN(parsedProjectId)) {
      throw new BadRequestException(`Invalid project ID: ${projectId}`);
    }

    // Parse filter expression — returns warning on invalid syntax, undefined if absent
    const {expression, issue} = FilterParser.tryParse(filterExpression);
    if (issue) {
      throw new BadRequestException(issue.message);
    }

    // Validate field names against allowed set for this endpoint
    if (expression) {
      const unknownField = validateFilterFields(
        expression,
        USECASE_ALLOWED_FILTER_FIELDS,
      );
      if (unknownField) {
        throw new BadRequestException(
          `Unknown filter field: '${unknownField}'`,
        );
      }
    }

    const query = new GetAllUseCasesQuery(
      parsedProjectId,
      clientId,
      expression,
    );

    const result = await this.queryBus.execute<Result<CoreUseCaseDto[]>>(query);

    return toApiResult(result, data =>
      data.map(uc => {
        const link = new EndPointLink();
        link.hypertextRef = `/usecases/components/get`;
        link.method = 'POST';
        link.description = 'Get all components of usecase.';
        return {...uc, relatedEndPointLinks: [link]};
      }),
    );
  }

  //#endregion

  //#region Get subsystem-filtered usecases

  /**
   * Get all usecases filtered by subsystem.
   * This endpoint returns usecases organized by subsystem hierarchy with filtered key-values.
   */
  @Get('filtered-by-subsystem')
  @ApiQuery({
    name: 'filter',
    required: false,
    type: 'string',
    description:
      'Filter expression to filter usecases by subsystem and existing usecase fields. Supports natural query syntax with explicit operators.\n\n' +
      '**Syntax:**\n' +
      '- Single condition: `subsystemId:value`\n' +
      '- AND operator: `subsystemId:value1 AND subsystemId:value2`\n' +
      '- OR operator: `subsystemId:value1 OR subsystemId:value2`\n' +
      '- Parentheses for grouping: `subsystemId:value1 AND (subsystemId:value2 OR subsystemId:value3)`\n\n' +
      '**Valid Fields:**\n' +
      '- `subsystemId`: Subsystem natural ID\n' +
      '- `spfModuleInstanceNaturalId`: SPF Module natural instance ID\n' +
      '- `subgraphNaturalId`: Subgraph natural ID\n' +
      '- `containerNaturalId`: Container natural ID\n\n' +
      '**Value Formats:**\n' +
      '- Hexadecimal: `0x1`\n' +
      '- Decimal: `1`\n\n' +
      '**Operators:**\n' +
      '- `AND`: Both conditions must be true\n' +
      '- `OR`: At least one condition must be true\n' +
      '- Parentheses `()`: Group conditions for precedence control\n\n' +
      '**Examples:**\n' +
      '- Single subsystem: `subsystemId:0x1`\n' +
      '- Multiple subsystems (OR): `subsystemId:0x1 OR subsystemId:0x2`\n' +
      '- Multiple subsystems (AND): `subsystemId:0x1 AND subsystemId:0x2`\n' +
      '- Complex with parentheses: `subsystemId:0x1 AND (subsystemId:0x2 OR subsystemId:0x3)`\n\n' +
      '**Note:** \n' +
      '- Comma-separated values are NOT supported. Use explicit OR operator instead.\n' +
      '- For filtering by spfModuleInstanceNaturalId, subgraphNaturalId, or containerNaturalId, use the `/usecases` endpoint instead.',
    example: 'subsystemId:0x1 OR subsystemId:0x2',
  })
  @ApiDocumentationWithExample({
    summary: 'Get subsystem-filtered usecases',
    description:
      'Returns usecases organized by subsystem hierarchy with filtered key-values.\n\n' +
      'This endpoint provides a hierarchical view where:\n' +
      '- Each response item contains a subsystem-filtered key-value (filteredKV)\n' +
      '- The usecases array contains all raw GKVs that match the filtered GKV\n' +
      '- Usecases are organized by their subsystem relationships\n\n' +
      '**Response Structure:**\n' +
      '- `filteredKV`: The subsystem-filtered key-value information\n' +
      '- `usecases`: Array of UsecaseIdentifierDto with raw GKVs matching the filtered GKV\n\n' +
      '**Optional Filtering:**\n' +
      'You can optionally filter usecases using the `filter` query parameter. ' +
      'See the filter parameter documentation for detailed examples and usage.',
    responses: [
      {
        status: HttpStatus.OK,
        description: 'Subsystem-filtered usecases returned successfully',
        dto: [SubsystemFilteredUsecasesResponseDto],
      },
      {
        status: HttpStatus.BAD_REQUEST,
        description: 'Invalid filter parameter',
      },
      {
        status: HttpStatus.NOT_FOUND,
        description: 'Project not found or no usecases found',
      },
    ],
  })
  async getSubsystemFilteredUsecases(
    @Param('projectId') projectId: string,
    @ClientId() clientId: string,
    @Query('filter') filterExpression?: string,
  ): Promise<ApiResult<SubsystemFilteredUsecasesResponseDto[]>> {
    const parsedProjectId = Number.parseInt(projectId, 10);
    if (Number.isNaN(parsedProjectId)) {
      throw new BadRequestException(`Invalid project ID: ${projectId}`);
    }

    const {expression, issue} = FilterParser.tryParse(filterExpression);
    if (issue) throw new BadRequestException(issue.message);

    if (expression) {
      const unknownField = validateFilterFields(
        expression,
        SUBSYSTEM_FILTER_ALLOWED_FIELDS,
      );
      if (unknownField) {
        throw new BadRequestException(
          `Unknown filter field: '${unknownField}'.`,
        );
      }
    }

    const query = new GetSubsystemFilteredUsecasesQuery(
      parsedProjectId,
      clientId,
      expression,
    );

    const result =
      await this.queryBus.execute<Result<SubsystemFilteredReadModel[]>>(query);

    // FBS-06: handler returns parseError with INVALID_FILTER_VALUE for unknown subsystemId
    if (
      result.kind === RESULT_KIND.Fail &&
      result.issues[0]?.code === 'INVALID_FILTER_VALUE'
    ) {
      throw new BadRequestException(result.issues[0].message);
    }

    return toApiResult(result, data =>
      data.map(group => toSubsystemFilteredUsecasesResponse(group)),
    );
  }

  //#endregion

  //#region Get components in usecases

  /**
   * Query components across multiple usecases (flat structure).
   * For components shared between usecases, only one copy will be returned.
   */
  @Post('components/query')
  @HttpCode(HttpStatus.OK)
  @ApiDocumentationWithExample({
    summary: 'Query components across multiple usecases (flat structure)',
    description:
      '**Read-only query operation** that returns components in flat structure.\n\n' +
      '**Why POST?** Uses POST method to support large lists of usecase IDs that may exceed ' +
      'URL length limits (>2000 characters). This operation does not modify server state and is safe to retry.\n\n' +
      '**Response Structure:**\n' +
      '- Returns flat structure with all modules, data links, and control links\n' +
      '- No subsystem hierarchy included\n' +
      '**For hierarchical structure with subsystems:**\n' +
      '- Use the `/components/query-with-subsystems` endpoint instead\n\n' +
      '**Note:** For components shared across different usecases, only one copy will be returned.',
    requestDto: SystemIdsRequestDto,
    requestDtoDescription: 'List of system ids for usecases',
    requestDtoExample: {
      className: 'UseCaseIdCollectionExample',
    },
    responses: [
      {
        status: HttpStatus.OK,
        description: 'All components returned successfully',
        dto: ComponentsResponseDto,
        example: {
          className: 'UsecaseComponentsExample',
        },
      },
      {
        status: HttpStatus.MULTI_STATUS,
        description:
          'Partial success — some usecases could not be retrieved (see errors array)',
        dto: ComponentsResponseDto,
      },
      {
        status: HttpStatus.NOT_FOUND,
        description: 'Project not found',
      },
      {
        status: HttpStatus.UNPROCESSABLE_ENTITY,
        description: 'Failed to get components for usecase(s)',
      },
    ],
  })
  async queryUsecaseComponents(
    @Param('projectId') projectId: string,
    @Body() usecaseSystemIds: SystemIdsRequestDto,
    @ClientId() clientId: string,
  ): Promise<ApiResult<ComponentsResponseDto>> {
    if (
      !usecaseSystemIds?.systemIds ||
      usecaseSystemIds.systemIds.length === 0
    ) {
      throw new BadRequestException(
        'systemIds array is required and cannot be empty',
      );
    }

    const systemIds = usecaseSystemIds.systemIds.map(id => {
      const parsed = Number.parseInt(id, 10);
      if (Number.isNaN(parsed)) {
        throw new BadRequestException(`Invalid use case system ID: ${id}`);
      }
      return parsed;
    });

    const parsedProjectId = Number.parseInt(projectId, 10);
    if (Number.isNaN(parsedProjectId)) {
      throw new BadRequestException(`Invalid project ID: ${projectId}`);
    }

    const query = new GetComponentsQuery(
      {type: COMPONENT_SCOPE_TYPE.Usecase, systemIds},
      parsedProjectId,
      clientId,
    );

    const result =
      await this.queryBus.execute<Result<CoreComponentCollectionDto>>(query);

    return toApiResult(result);
  }

  //#endregion

  //#region Get components with subsystem hierarchy

  /**
   * Query components across multiple usecases with subsystem hierarchy.
   * For components shared between usecases, only one copy will be returned.
   */
  @Post('components/query-with-subsystems')
  @HttpCode(HttpStatus.OK)
  @ApiDocumentationWithExample({
    summary:
      'Query components across multiple usecases (with subsystem hierarchy)',
    description:
      '**Read-only query operation** that returns components organized by subsystem hierarchy.\n\n' +
      '**Why POST?** Uses POST method to support large lists of usecase IDs that may exceed ' +
      'URL length limits (>2000 characters). This operation does not modify server state and is safe to retry.\n\n' +
      '**Response Structure:**\n' +
      '- Components are organized by their subsystem relationships\n' +
      '- The `subsystems` field contains the complete subsystem hierarchy\n' +
      '- Modules, links, and other components are nested within their respective subsystems\n' +
      '- Components are returned directly without wrapper objects\n\n' +
      '**For flat structure without subsystems:**\n' +
      '- Use the `/components/query` endpoint instead\n\n' +
      '**Note:** For components shared across different usecases, only one copy will be returned.',
    requestDto: SystemIdsRequestDto,
    requestDtoDescription: 'List of system ids for usecases',
    requestDtoExample: {
      className: 'UseCaseIdCollectionExample',
    },
    responses: [
      {
        status: HttpStatus.OK,
        description:
          'All components with subsystem hierarchy returned successfully',
        dto: ComponentsWithSubsystemsResponseDto,
        example: {
          className: 'UsecaseComponentsExample',
        },
      },
      {
        status: HttpStatus.MULTI_STATUS,
        description:
          'Partial success — some usecases could not be retrieved (see errors array)',
        dto: ComponentsWithSubsystemsResponseDto,
      },
      {
        status: HttpStatus.NOT_FOUND,
        description: 'Project not found',
      },
      {
        status: HttpStatus.UNPROCESSABLE_ENTITY,
        description: 'Failed to get components for usecase(s)',
      },
    ],
  })
  async queryUsecaseComponentsWithSubsystems(
    @Param('projectId') projectId: string,
    @Body() usecaseSystemIds: SystemIdsRequestDto,
    @ClientId() clientId: string,
  ): Promise<ApiResult<ComponentsWithSubsystemsResponseDto>> {
    if (
      !usecaseSystemIds?.systemIds ||
      usecaseSystemIds.systemIds.length === 0
    ) {
      throw new BadRequestException(
        'systemIds array is required and cannot be empty',
      );
    }

    const systemIds = usecaseSystemIds.systemIds.map(id => {
      const parsed = Number.parseInt(id, 10);
      if (Number.isNaN(parsed)) {
        throw new BadRequestException(`Invalid use case system ID: ${id}`);
      }
      return parsed;
    });

    const parsedProjectId = Number.parseInt(projectId, 10);
    if (Number.isNaN(parsedProjectId)) {
      throw new BadRequestException(`Invalid project ID: ${projectId}`);
    }

    const query = new GetComponentsWithSubsystemsQuery(
      {type: COMPONENT_SCOPE_TYPE.Usecase, systemIds},
      parsedProjectId,
      clientId,
    );

    const result =
      await this.queryBus.execute<
        Result<CoreComponentsWithSubsystemsResponseDto>
      >(query);
    return toApiResult(result);
  }

  //#endregion

  //#endregion

  //#region UPDATE

  //#region Update usecase

  /**
   * Update usecase alias information.
   */
  @Patch(':usecaseSystemId')
  @ApiDocumentationWithExample({
    summary: 'Update usecase alias information',
    description:
      'Updates the alias information for a specific usecase. The alias can be set or removed (by passing null).\n\n' +
      '**Request Body:**\n' +
      '- `aliasInfo` (required, nullable): Alias information object or null\n' +
      '  - When provided as an object with `id` and `name`, it updates the alias for the usecase\n' +
      '  - When set to `null`, it removes the existing alias from the usecase\n\n' +
      '**Response:**\n' +
      'Returns the updated usecase with:\n' +
      '- `systemId`: Unique system identifier of the usecase\n' +
      '- `gkv`: Array of Graph Key-Value pairs\n' +
      '- `aliasInfo`: Updated alias information (or null if removed)\n' +
      '- `categories`: Array of category names',
    responses: [
      {
        status: HttpStatus.OK,
        description: 'Usecase updated successfully',
        dto: UpdateUsecaseResponseDto,
      },
      {
        status: HttpStatus.NOT_FOUND,
        description: 'Project or usecase not found',
      },
      {
        status: HttpStatus.BAD_REQUEST,
        description: 'Invalid request data',
      },
      {
        status: HttpStatus.CONFLICT,
        description: 'Alias ID is already in use by another usecase',
      },
      {
        status: HttpStatus.INTERNAL_SERVER_ERROR,
        description: 'Failed to update usecase',
      },
    ],
  })
  @ApiParam({
    name: 'usecaseSystemId',
    type: 'string',
    description: 'The unique system identifier of the usecase to update',
    example: '123',
  })
  async updateUsecase(
    @Param('projectId') projectId: string,
    @Param('usecaseSystemId') usecaseSystemId: string,
    @Body() updateUsecaseDto: UpdateUsecaseRequestDto,
  ): Promise<ApiResult<UpdateUsecaseResponseDto>> {
    await Promise.resolve(); // Placeholder to satisfy linter
    console.log(
      'Updating usecase:',
      usecaseSystemId,
      'in project:',
      projectId,
      'with data:',
      updateUsecaseDto,
    );
    throw new NotImplementedException('updateUsecase is not implemented yet');
  }

  //#endregion

  //#endregion

  //#region DELETE

  //#region Delete usecases

  /**
   * Deletes the requested use cases and everything only they use, in one
   * transaction: the subgraphs no other use case contains, with all their
   * modules; the links only they cover; and the subsystems left empty.
   *
   * The body is parsed with `DeleteUsecasesRequestSchema`, not the global
   * class-validator pipe, which would reject a Zod DTO class.
   */
  @Post('delete')
  @HttpCode(HttpStatus.OK)
  @UseGuards(SessionGuard)
  @ApiExtraModels(DeleteUsecasesConfirmationDetailsDto)
  @ApiDocumentationWithExample({
    summary: 'Delete use cases and everything only they use',
    description:
      'Deletes the requested use cases and, in the same transaction, every ' +
      'subgraph that no other use case contains (with all its modules), every ' +
      'link between two remaining subgraphs that only the requested use ' +
      'cases cover, and every subsystem left without modules. "Other use ' +
      'case" includes unstaged and session-created ones. The request ' +
      'succeeds or fails as a whole.\n\n' +
      'An imported subgraph is removed only when the request confirms it in ' +
      'the optional `confirmedImportedSubgraphSystemIds`. Otherwise the ' +
      'request fails with 422, and its `details` say what to confirm.\n\n' +
      'The response lists every deleted entity once, in no specified order. ' +
      'The subsystem fields appear only for a file that has subsystems.',
    requestDto: DeleteUsecasesRequestDto,
    responses: [
      {
        status: HttpStatus.OK,
        description: 'Deleted; the summary of everything deleted and updated',
        dto: DeleteUsecasesResponseDto,
      },
      {
        status: HttpStatus.BAD_REQUEST,
        description:
          '`usecaseSystemIds` is missing or empty, an ID is not a decimal ' +
          'integer string, or the body has an unknown field',
      },
      {
        status: HttpStatus.FORBIDDEN,
        description:
          'No active session (SESSION_NOT_OPEN), or the session is not a ' +
          'DESIGNER session',
      },
      {
        status: HttpStatus.NOT_FOUND,
        description:
          'A requested use case does not exist, including one already ' +
          'deleted in this session (RESOURCE_NOT_FOUND, one ENTITY_NOT_FOUND ' +
          'issue per missing ID). Nothing is deleted.',
      },
      {
        status: HttpStatus.UNPROCESSABLE_ENTITY,
        description:
          'The request would remove an imported subgraph without confirming ' +
          'it (DOMAIN_RULE_VIOLATION). There is one ' +
          'ARC-UC-IMPORTED-SUBGRAPH-REMOVAL-UNCONFIRMED issue per unconfirmed ' +
          'subgraph, and `details` is a DeleteUsecasesConfirmationDetailsDto: ' +
          'merge `details.requiredConfirmations` into the request unchanged to ' +
          'delete, and `details.wouldDelete` is what that request returns. ' +
          'Nothing is deleted.',
      },
    ],
  })
  async deleteUsecases(
    @Param('projectId', ParseIntPipe) _projectId: number,
    @Body() body: unknown,
    @ArcSession() session: ActiveSession,
  ): Promise<ApiResult<DeleteUsecasesResponseDto>> {
    const parsed = DeleteUsecasesRequestSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException(bodyIssueMessages(parsed.error.issues));
    }
    const {usecaseSystemIds, confirmedImportedSubgraphSystemIds} = parsed.data;
    const result = await this.commandBus.execute<{
      groupId: string;
      response: DeleteUsecasesResult;
    }>(
      new DeleteUsecasesCommand(
        usecaseSystemIds.map(Number),
        confirmedImportedSubgraphSystemIds.map(Number),
      ),
      session,
    );
    return {data: result.response};
  }

  //#endregion

  //#endregion
}

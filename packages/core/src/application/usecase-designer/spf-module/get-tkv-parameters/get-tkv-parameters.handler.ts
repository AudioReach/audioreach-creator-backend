/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */
import type {QueryHandler} from '../../../orchestration/cqrs/queries/query-handler.js';
import type {QueryServices} from '../../../ports/persistence/query-services/query-services.js';
import {ResourceNotFoundException} from '../../../shared/exceptions/resource-not-found.exception.js';
import {Result, RESULT_KIND} from '../../../shared/result/result.js';
import {ERROR_CODES} from '../../../../shared/errors/error-codes.js';
import {CONFIGURATION_INCLUDES} from '../../../ports/persistence/query-services/configuration-includes.js';
import type {GetTkvParametersQuery} from './get-tkv-parameters.query.js';
import {mapTkvParametersDto} from './get-tkv-parameters.dto.js';
import type {TkvParametersDto} from './get-tkv-parameters.dto.js';

/**
 * Returns the derived policy of every TKV of the module, across all tags
 * (REQ-POL-GET-04).
 */
export class GetTkvParametersHandler implements QueryHandler<
  GetTkvParametersQuery,
  Promise<Result<TkvParametersDto>>
> {
  constructor(private readonly queryServices: QueryServices) {}

  async handle(
    query: GetTkvParametersQuery,
  ): Promise<Result<TkvParametersDto>> {
    const fileSystemId =
      await this.queryServices.projectQueryService.getFileIdByProjectId(
        query.projectId,
      );
    const result =
      await this.queryServices.spfTuningConfigService.getModuleTags(
        query.spfModuleSystemId,
        fileSystemId,
        CONFIGURATION_INCLUDES.Summary,
      );
    if (result.kind === RESULT_KIND.Fail) {
      if (result.issues.some(i => i.code === ERROR_CODES.ENTITY_NOT_FOUND)) {
        throw new ResourceNotFoundException(
          `SpfModule ${query.spfModuleSystemId} not found`,
          result.issues,
        );
      }
      return Result.fail(...result.issues);
    }
    const dto = mapTkvParametersDto(result.data);
    return result.kind === RESULT_KIND.Partial
      ? Result.partial(dto, result.issues)
      : Result.ok(dto);
  }
}

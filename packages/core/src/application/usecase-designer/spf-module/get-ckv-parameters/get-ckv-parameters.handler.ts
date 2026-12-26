/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */
import type {QueryHandler} from '../../../orchestration/cqrs/queries/query-handler.js';
import type {QueryServices} from '../../../ports/persistence/query-services/query-services.js';
import {ResourceNotFoundException} from '../../../shared/exceptions/resource-not-found.exception.js';
import {Result, RESULT_KIND} from '../../../shared/result/result.js';
import {ERROR_CODES} from '../../../../shared/errors/error-codes.js';
import type {GetCkvParametersQuery} from './get-ckv-parameters.query.js';
import {mapCkvParametersDto} from './get-ckv-parameters.dto.js';
import type {CkvParametersDto} from './get-ckv-parameters.dto.js';

/** Returns the module's overlaid CKV policy (REQ-POL-GET-03). */
export class GetCkvParametersHandler implements QueryHandler<
  GetCkvParametersQuery,
  Promise<Result<CkvParametersDto>>
> {
  constructor(private readonly queryServices: QueryServices) {}

  async handle(
    query: GetCkvParametersQuery,
  ): Promise<Result<CkvParametersDto>> {
    const fileSystemId =
      await this.queryServices.projectQueryService.getFileIdByProjectId(
        query.projectId,
      );
    const result =
      await this.queryServices.spfTuningConfigService.getModuleCkvPolicy(
        query.spfModuleSystemId,
        fileSystemId,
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
    return Result.ok(mapCkvParametersDto(result.data));
  }
}

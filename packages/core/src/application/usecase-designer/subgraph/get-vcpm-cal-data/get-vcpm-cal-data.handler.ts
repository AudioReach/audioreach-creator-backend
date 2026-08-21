/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {QueryHandler} from '../../../orchestration/cqrs/queries/query-handler.js';
import type {QueryServices} from '../../../ports/persistence/query-services/query-services.js';
import type {GetVcpmCalDataQuery} from './get-vcpm-cal-data.query.js';
import type {CkvCalDataDto} from '../../spf-module/get-cal-data/ckv-cal-data-dto.js';
import {Result} from '../../../shared/result/result.js';
import {requireOne} from '../../../shared/result/require-one.js';
import {CONFIGURATION_INCLUDES} from '../../../ports/persistence/query-services/configuration-includes.js';
import {mapVcpmCkvCalData} from '../shared/map-vcpm-ckv-cal-data.js';

export class GetVcpmCalDataHandler implements QueryHandler<
  GetVcpmCalDataQuery,
  Promise<Result<CkvCalDataDto>>
> {
  constructor(private readonly queryServices: QueryServices) {}

  async handle(query: GetVcpmCalDataQuery): Promise<Result<CkvCalDataDto>> {
    const fileSystemId =
      await this.queryServices.projectQueryService.getFileIdByProjectId(
        query.projectId,
      );

    const {subgraphQueryService} = this.queryServices;
    requireOne(
      await subgraphQueryService.findSubgraphs(
        fileSystemId,
        [query.subgraphSystemId],
        CONFIGURATION_INCLUDES.Summary,
      ),
    );

    const aggregate = await subgraphQueryService.findVcpmAggregate(
      fileSystemId,
      query.subgraphSystemId,
      {
        ckvSystemId: query.ckvSystemId,
        paramSystemIds:
          query.paramSystemIds.length > 0 ? query.paramSystemIds : undefined,
      },
    );
    return Result.ok(mapVcpmCkvCalData(aggregate, query.ckvSystemId));
  }
}

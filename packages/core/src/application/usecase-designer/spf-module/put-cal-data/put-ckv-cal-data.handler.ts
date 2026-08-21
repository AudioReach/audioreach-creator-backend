/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {CommandHandler} from '../../../orchestration/cqrs/commands/command-handler.js';
import type {UnitOfWork} from '../../../ports/persistence/unit-of-work.js';
import {ResourceNotFoundException} from '../../../shared/exceptions/index.js';
import type {PutCkvCalDataCommand} from './put-ckv-cal-data.command.js';
import type {PutCkvCalDataResult} from './put-ckv-cal-data-result.js';
import type {Logger} from '../../../../shared/types/logger.interface.js';
import {Result} from '../../../shared/result/result.js';
import {buildParameterPayloadUpdates} from '../../shared/build-parameter-payload-updates.js';

export class PutCkvCalDataHandler implements CommandHandler<
  PutCkvCalDataCommand,
  Result<PutCkvCalDataResult>
> {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly logger?: Logger,
  ) {}

  async handle(
    command: PutCkvCalDataCommand,
  ): Promise<Result<PutCkvCalDataResult>> {
    const {session, groupId} = this.uow.getWriteContext();
    const fileSystemId = session.fileSystemId;
    const moduleRepo = this.uow.getModuleRepository();

    // Step 1: validate SpfModule exists
    const spfModule = await moduleRepo.findModuleById(
      command.spfModuleSystemId,
      fileSystemId,
    );
    if (!spfModule) throw new ResourceNotFoundException('SpfModule not found');

    // Step 2: validate CKV exists
    const exists = await moduleRepo.ckvExists(
      command.spfModuleSystemId,
      command.ckvSystemId,
    );
    if (!exists) throw new ResourceNotFoundException('CKV not found');

    // Step 3: fetch existing payloads, then fetch definitions for those parameter IDs
    const parameterDefinitionSystemIds = await moduleRepo.getCkvPayloadEntries(
      command.spfModuleSystemId,
      command.ckvSystemId,
    );
    const definitions = await this.uow
      .getModuleDefinitionRepository()
      .getParameterDefinitions(
        spfModule.definitionSystemId,
        parameterDefinitionSystemIds,
      );

    // Step 4: per-parameter validation + serialization
    const writeBatch = buildParameterPayloadUpdates(
      command.parameters,
      parameterDefinitionSystemIds,
      definitions,
      {logger: this.logger},
    );
    const succeededParamSystemIds = writeBatch.map(
      update => update.paramDefintionSystemId,
    );

    // Step 5: write
    await this.uow.startTransaction();
    try {
      await moduleRepo.setCkvData(
        command.spfModuleSystemId,
        command.ckvSystemId,
        writeBatch,
        command.uiPersistence,
      );
      await this.uow.commit();
    } catch (error) {
      if (this.uow.isInTransaction()) await this.uow.rollback();
      throw new Error(
        `Calibration data write failed — transaction rolled back, no parameters were updated. Cause: ${(error as Error).message}`,
      );
    }

    const data: PutCkvCalDataResult = {groupId, succeededParamSystemIds};
    return Result.ok(data);
  }
}

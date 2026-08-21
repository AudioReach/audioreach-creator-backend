/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {CommandHandler} from '../../../orchestration/cqrs/commands/command-handler.js';
import type {UnitOfWork} from '../../../ports/persistence/unit-of-work.js';
import {ResourceNotFoundException} from '../../../shared/exceptions/index.js';
import type {UpdateTkvCalDataCommand} from './update-tkv-cal-data.command.js';
import type {UpdateTkvCalDataResult} from './update-tkv-cal-data-result.js';
import type {Logger} from '../../../../shared/types/logger.interface.js';
import {Result} from '../../../shared/result/result.js';
import {buildParameterPayloadUpdates} from '../../shared/build-parameter-payload-updates.js';

export class UpdateTkvCalDataHandler implements CommandHandler<
  UpdateTkvCalDataCommand,
  Result<UpdateTkvCalDataResult>
> {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly logger?: Logger,
  ) {}

  async handle(
    command: UpdateTkvCalDataCommand,
  ): Promise<Result<UpdateTkvCalDataResult>> {
    const {session, groupId} = this.uow.getWriteContext();
    const fileSystemId = session.fileSystemId;
    const moduleRepo = this.uow.getModuleRepository();

    // Step 1: validate SpfModule exists
    const spfModule = await moduleRepo.findModuleById(
      command.spfModuleSystemId,
      fileSystemId,
    );
    if (!spfModule) throw new ResourceNotFoundException('SpfModule not found');

    // Step 2a: validate tag map exists under this SpfModule
    const tagMapExists = await moduleRepo.tagExists(
      command.spfModuleSystemId,
      command.tagSystemId,
    );
    if (!tagMapExists)
      throw new ResourceNotFoundException('Tag (moduleTagIdMap) not found');

    // Step 2b: validate TKV exists under this tag map
    const tkvFound = await moduleRepo.tkvExists(command.tkvSystemId);
    if (!tkvFound) throw new ResourceNotFoundException('TKV not found');

    // Step 3: fetch existing payloads, then fetch definitions for those parameter IDs
    const parameterDefinitionSystemIds = await moduleRepo.getTkvPayloadEntries(
      command.tagSystemId,
      command.tkvSystemId,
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
      await moduleRepo.setTkvData(
        command.tagSystemId,
        command.tkvSystemId,
        writeBatch,
        command.uiPersistence,
      );
      await this.uow.commit();
    } catch (error) {
      if (this.uow.isInTransaction()) await this.uow.rollback();
      throw new Error(
        `Tag data write failed — transaction rolled back, no parameters were updated. Cause: ${(error as Error).message}`,
      );
    }

    const data: UpdateTkvCalDataResult = {groupId, succeededParamSystemIds};
    return Result.ok(data);
  }
}

/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {ENTITY_TYPE} from '../../../../shared/entity-type.js';
import type {Logger} from '../../../../shared/types/logger.interface.js';
import {EntityNamer} from '../../../identity/entity-namer.js';
import type {UnitOfWork} from '../../../ports/persistence/unit-of-work.js';
import type {CommandHandler} from '../../../orchestration/cqrs/commands/command-handler.js';
import {ModuleDeletionService} from './module-deletion.service.js';
import type {DeleteSpfModuleCommand} from './delete-spf-module.command.js';

export type DeleteSpfModuleInternalResult = {
  groupId: string;
  response: import('../dto/delete-spf-module-result.schema.js').DeleteSpfModuleResult;
};

export class DeleteSpfModuleHandler implements CommandHandler<
  DeleteSpfModuleCommand,
  DeleteSpfModuleInternalResult
> {
  private readonly deletionService: ModuleDeletionService;

  constructor(
    private readonly uow: UnitOfWork,
    private readonly logger?: Logger,
  ) {
    this.deletionService = new ModuleDeletionService(uow);
  }

  async handle(
    command: DeleteSpfModuleCommand,
  ): Promise<DeleteSpfModuleInternalResult> {
    const namer = EntityNamer.forUnitOfWork(this.uow, this.logger);
    await this.uow.startTransaction();
    try {
      const fileSystemId = this.uow.getWriteContext().session.fileSystemId;
      const {response, deletedModule} = await this.deletionService.deleteModule(
        command.spfModuleSystemId,
        fileSystemId,
        command.linkDeletionMode,
      );
      // Name before commit: the read still sees the session, and names the
      // deleted module from committed data.
      const moduleName = await namer.name({
        entityType: ENTITY_TYPE.SpfModule,
        systemId: deletedModule.systemId,
      });
      await this.uow.commit();
      this.logger?.logInfo({
        eventName: 'module.delete.committed',
        description: `Deleted ${moduleName}.`,
        component: 'DeleteSpfModuleHandler',
        tag: 'module-delete',
      });
      return {
        groupId: this.uow.getWriteContext().groupId,
        response,
      };
    } catch (error) {
      // Name before the rollback. `name` never throws; when the read fails,
      // the module is named by its systemId.
      const moduleName = await namer.name({
        entityType: ENTITY_TYPE.SpfModule,
        systemId: command.spfModuleSystemId,
      });
      if (this.uow.isInTransaction()) await this.uow.rollback();
      this.logger?.logError({
        eventName: 'module.delete.failed',
        description: `Deleting ${moduleName} failed; rolled back.`,
        component: 'DeleteSpfModuleHandler',
        tag: 'module-delete',
        error: error instanceof Error ? error : new Error(String(error)),
      });
      throw error;
    }
  }
}

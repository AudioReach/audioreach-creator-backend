/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {CommandHandler} from '../../../orchestration/cqrs/commands/command-handler.js';
import type {UnitOfWork} from '../../../ports/persistence/unit-of-work.js';
import type {DeleteSubsystemCommand} from './delete-subsystem.command.js';
import {
  SubsystemDeletionService,
  type DeletedSubsystemSnapshot,
} from './subsystem-deletion.service.js';

export type DeleteSubsystemResult = {
  groupId: string;
  deletedSubsystemSnapshot: DeletedSubsystemSnapshot;
};

export class DeleteSubsystemHandler implements CommandHandler<
  DeleteSubsystemCommand,
  DeleteSubsystemResult
> {
  private readonly deletionService: SubsystemDeletionService;

  constructor(private readonly uow: UnitOfWork) {
    this.deletionService = new SubsystemDeletionService(uow);
  }

  async handle(
    command: DeleteSubsystemCommand,
  ): Promise<DeleteSubsystemResult> {
    await this.uow.startTransaction();
    try {
      const deletedSubsystemSnapshot =
        await this.deletionService.deleteEmptySubsystem(
          command.subsystemSystemId,
          command.fileSystemId,
        );
      await this.uow.commit();

      return {
        groupId: this.uow.getWriteContext().groupId,
        deletedSubsystemSnapshot,
      };
    } catch (error) {
      if (this.uow.isInTransaction()) await this.uow.rollback();
      throw error;
    }
  }
}

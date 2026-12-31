/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */
import type {CommandHandler} from '../../../orchestration/cqrs/commands/command-handler.js';
import type {UnitOfWork} from '../../../ports/persistence/unit-of-work.js';
import {ResourceNotFoundException} from '../../../shared/exceptions/index.js';
import {Result} from '../../../shared/result/result.js';
import {IssueFactory} from '../../../../shared/issues/factories.js';
import {ENTITY_TYPE} from '../../../../shared/entity-type.js';
import type {RemoveTkvsCommand} from './remove-tkvs.command.js';
import {getModuleWriteContext} from '../shared/module-handler-helpers.js';

export interface RemoveTkvsResult {
  groupId: string;
  removedTkvSystemId: number;
}

export class RemoveTkvsHandler implements CommandHandler<
  RemoveTkvsCommand,
  Result<RemoveTkvsResult>
> {
  constructor(private readonly uow: UnitOfWork) {}

  async handle(command: RemoveTkvsCommand): Promise<Result<RemoveTkvsResult>> {
    const {groupId, transact, moduleRepo} = await getModuleWriteContext(
      this.uow,
      command.spfModuleSystemId,
    );

    const {spfModuleSystemId, tagSystemId, tkvSystemId} = command;

    return transact(async () => {
      const tag = await moduleRepo.getTagBySystemId(
        tagSystemId,
        spfModuleSystemId,
      );
      if (!tag) throw new ResourceNotFoundException('Tag not found on module');

      const tkv = await moduleRepo.getTkvBySystemId(
        tkvSystemId,
        spfModuleSystemId,
      );
      if (tkv?.moduleTagIdMapSystemId !== tagSystemId) {
        throw new ResourceNotFoundException(
          'Requested TKV was not found on the tag.',
          [IssueFactory.notFound(ENTITY_TYPE.Tkv, tkvSystemId)],
        );
      }

      await moduleRepo.deleteTkv(tkvSystemId, tagSystemId);
      return Result.ok({groupId, removedTkvSystemId: tkvSystemId});
    });
  }
}

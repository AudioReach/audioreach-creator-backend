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
import type {RemoveTagsCommand} from './remove-tags.command.js';
import {getModuleWriteContext} from '../shared/module-handler-helpers.js';

export interface RemoveTagsResult {
  groupId: string;
  removedTagSystemId: number;
}

export class RemoveTagsHandler implements CommandHandler<
  RemoveTagsCommand,
  Result<RemoveTagsResult>
> {
  constructor(private readonly uow: UnitOfWork) {}

  async handle(command: RemoveTagsCommand): Promise<Result<RemoveTagsResult>> {
    const {groupId, transact, moduleRepo} = await getModuleWriteContext(
      this.uow,
      command.spfModuleSystemId,
    );

    const {spfModuleSystemId, tagSystemId} = command;

    return transact(async () => {
      const tag = await moduleRepo.getTagBySystemId(
        tagSystemId,
        spfModuleSystemId,
      );
      if (!tag) {
        throw new ResourceNotFoundException('Tag not found on module', [
          IssueFactory.notFound(ENTITY_TYPE.Tag, tagSystemId),
        ]);
      }

      const tkvs = await moduleRepo.getAllTkvsForTag(
        tagSystemId,
        spfModuleSystemId,
      );
      for (const tkv of tkvs) {
        await moduleRepo.deleteTkv(tkv.systemId, tagSystemId);
      }

      await moduleRepo.deleteTag(tagSystemId, spfModuleSystemId);
      return Result.ok({groupId, removedTagSystemId: tagSystemId});
    });
  }
}

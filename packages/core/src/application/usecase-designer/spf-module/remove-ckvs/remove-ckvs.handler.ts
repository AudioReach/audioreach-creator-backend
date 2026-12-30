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
import type {RemoveCkvsCommand} from './remove-ckvs.command.js';
import {getModuleWriteContext} from '../shared/module-handler-helpers.js';

export interface RemoveCkvsResult {
  groupId: string;
  removedCkvSystemId: number;
}

export class RemoveCkvsHandler implements CommandHandler<
  RemoveCkvsCommand,
  Result<RemoveCkvsResult>
> {
  constructor(private readonly uow: UnitOfWork) {}

  async handle(command: RemoveCkvsCommand): Promise<Result<RemoveCkvsResult>> {
    const {groupId, transact, fileSystemId, moduleRepo} =
      await getModuleWriteContext(this.uow, command.spfModuleSystemId);

    const existingCkvs = await moduleRepo.getAllCkvsForModule(
      command.spfModuleSystemId,
      fileSystemId,
    );
    const existingCkvMap = new Map(existingCkvs.map(c => [c.systemId, c]));

    const ckv = existingCkvMap.get(command.ckvSystemId);
    if (!ckv) {
      throw new ResourceNotFoundException(
        'Requested CKV was not found on the SPF module.',
        [IssueFactory.notFound(ENTITY_TYPE.Ckv, command.ckvSystemId)],
      );
    }

    return transact(async () => {
      await moduleRepo.deleteCkv(ckv.systemId, command.spfModuleSystemId);

      const data: RemoveCkvsResult = {
        groupId,
        removedCkvSystemId: ckv.systemId,
      };
      return Result.ok(data);
    });
  }
}

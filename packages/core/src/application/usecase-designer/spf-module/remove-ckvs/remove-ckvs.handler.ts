/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */
import type {CommandHandler} from '../../../orchestration/cqrs/commands/command-handler.js';
import type {UnitOfWork} from '../../../ports/persistence/unit-of-work.js';
import {Result} from '../../../shared/result/result.js';
import {IssueFactory} from '../../../../shared/issues/factories.js';
import {ENTITY_TYPE} from '../../../../shared/entity-type.js';
import type {LegacyIssue} from '../../../../shared/issues/issue.js';
import type {RemoveCkvsCommand} from './remove-ckvs.command.js';
import {getModuleWriteContext} from '../shared/module-handler-helpers.js';

export interface RemoveCkvsResult {
  groupId: string;
  removedCkvSystemIds: number[];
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

    const issues: LegacyIssue[] = [];
    const toRemove: Array<(typeof existingCkvs)[number]> = [];
    for (const ckvSystemId of new Set(command.ckvSystemIds)) {
      if (!existingCkvMap.has(ckvSystemId)) {
        issues.push(IssueFactory.notFound(ENTITY_TYPE.Ckv, ckvSystemId));
      } else {
        toRemove.push(existingCkvMap.get(ckvSystemId)!);
      }
    }

    return transact(async () => {
      const removedCkvSystemIds: number[] = [];
      for (const ckv of toRemove) {
        await moduleRepo.deleteCkv(ckv.systemId, command.spfModuleSystemId);
        removedCkvSystemIds.push(ckv.systemId);
      }

      const data: RemoveCkvsResult = {
        groupId,
        removedCkvSystemIds,
      };
      return issues.length > 0 ? Result.partial(data, issues) : Result.ok(data);
    });
  }
}

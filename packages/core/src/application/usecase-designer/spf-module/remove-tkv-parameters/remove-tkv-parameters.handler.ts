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
import type {RemoveTkvParametersCommand} from './remove-tkv-parameters.command.js';
import {getModuleWriteContext} from '../shared/module-handler-helpers.js';

export interface RemoveTkvParametersResult {
  groupId: string;
  updates: Array<{tkvSystemId: number; removedParameterSystemIds: number[]}>;
  /** TKVs deleted because no parameter payload was left (REQ-POL-TKV-03). */
  removedTkvSystemIds: number[];
}

export class RemoveTkvParametersHandler implements CommandHandler<
  RemoveTkvParametersCommand,
  Result<RemoveTkvParametersResult>
> {
  constructor(private readonly uow: UnitOfWork) {}

  async handle(
    command: RemoveTkvParametersCommand,
  ): Promise<Result<RemoveTkvParametersResult>> {
    const {groupId, transact, moduleRepo} = await getModuleWriteContext(
      this.uow,
      command.spfModuleSystemId,
    );

    const issues: LegacyIssue[] = [];
    const updates: RemoveTkvParametersResult['updates'] = [];
    const removedTkvSystemIds: number[] = [];

    return transact(async () => {
      for (const {tkvSystemId, parameterSystemIds} of command.updates) {
        const tkv = await moduleRepo.getTkvBySystemId(
          tkvSystemId,
          command.spfModuleSystemId,
        );
        if (!tkv) {
          issues.push(IssueFactory.notFound(ENTITY_TYPE.Tkv, tkvSystemId));
          continue;
        }

        const existingParameterIds = new Set(
          await moduleRepo.getTkvPayloadEntries(
            tkv.moduleTagIdMapSystemId,
            tkvSystemId,
          ),
        );

        const removedParameterSystemIds: number[] = [];
        for (const parameterSystemId of new Set(parameterSystemIds)) {
          if (!existingParameterIds.has(parameterSystemId)) continue;
          await moduleRepo.deleteParameterFromTkv(
            parameterSystemId,
            tkvSystemId,
            tkv.moduleTagIdMapSystemId,
          );
          removedParameterSystemIds.push(parameterSystemId);
        }
        updates.push({tkvSystemId, removedParameterSystemIds});

        // REQ-POL-TKV-03: a TKV left without parameters is deleted; its tag
        // stays as a bare tag.
        if (removedParameterSystemIds.length > 0) {
          const remaining = await moduleRepo.getTkvPayloadEntries(
            tkv.moduleTagIdMapSystemId,
            tkvSystemId,
          );
          if (remaining.length === 0) {
            await moduleRepo.deleteTkv(tkvSystemId, tkv.moduleTagIdMapSystemId);
            removedTkvSystemIds.push(tkvSystemId);
          }
        }
      }

      const data: RemoveTkvParametersResult = {
        groupId,
        updates,
        removedTkvSystemIds,
      };
      return issues.length > 0 ? Result.partial(data, issues) : Result.ok(data);
    });
  }
}

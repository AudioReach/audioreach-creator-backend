/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */
import type {CommandHandler} from '../../../orchestration/cqrs/commands/command-handler.js';
import type {UnitOfWork} from '../../../ports/persistence/unit-of-work.js';
import type {IdGenerationPort} from '../../../ports/id-generation/id-generation.port.js';
import type {Logger} from '../../../../shared/types/logger.interface.js';
import {Result} from '../../../shared/result/result.js';
import type {RemoveCkvParametersCommand} from './remove-ckv-parameters.command.js';
import {
  createZeroCkv,
  getCkvPolicyParamDefinitions,
} from '../shared/kv-seed-helpers.js';
import {
  getModuleWriteContext,
  type ModuleWriteContext,
} from '../shared/module-handler-helpers.js';
import type {
  CkvSummary,
  CkvPayloadEntry,
  ModuleRepository,
} from '../../../ports/persistence/repositories/module/module.repository.js';

export interface RemoveCkvParametersResult {
  groupId: string;
  removedParameterSystemIds: number[];
  removedCkvSystemIds: number[];
  affectedCkvSystemIds: number[];
}

export class RemoveCkvParametersHandler implements CommandHandler<
  RemoveCkvParametersCommand,
  Result<RemoveCkvParametersResult>
> {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly idGeneration: IdGenerationPort,
    private readonly logger?: Logger,
  ) {}

  async handle(
    command: RemoveCkvParametersCommand,
  ): Promise<Result<RemoveCkvParametersResult>> {
    const ctx = await getModuleWriteContext(
      this.uow,
      command.spfModuleSystemId,
    );
    const {groupId, transact, fileSystemId, moduleRepo} = ctx;

    const allCkvs = await moduleRepo.getAllCkvsForModule(
      command.spfModuleSystemId,
      fileSystemId,
    );
    const payloads = await moduleRepo.getCkvPayloadsForParameters(
      command.spfModuleSystemId,
      command.parameterSystemIds,
    );

    return transact(async () => {
      const affectedCkvSystemIds: number[] = [];
      const parameterSystemIds = [...new Set(command.parameterSystemIds)];

      // REQ-POL-CKV-06: remove from the CKV policy and from every CKV,
      // zero CKV included.
      const removedFromPolicy = await moduleRepo.removeCkvPolicyParams(
        command.spfModuleSystemId,
        parameterSystemIds,
      );
      const removedFromPayloads = await this.removeParametersFromCkvs(
        parameterSystemIds,
        command.spfModuleSystemId,
        allCkvs,
        payloads,
        affectedCkvSystemIds,
        moduleRepo,
      );
      const removedSet = new Set([
        ...removedFromPolicy,
        ...removedFromPayloads,
      ]);
      const removedParameterSystemIds = parameterSystemIds.filter(id =>
        removedSet.has(id),
      );

      const remainingPolicy = await moduleRepo.getCkvPolicy(
        command.spfModuleSystemId,
      );
      const removedCkvSystemIds =
        removedFromPolicy.length > 0 && remainingPolicy.length === 0
          ? await this.deleteAllCkvs(ctx, allCkvs)
          : await this.deleteEmptiedCkvs(ctx, allCkvs, affectedCkvSystemIds);

      const removedCkvIds = new Set(removedCkvSystemIds);
      return Result.ok({
        groupId,
        removedParameterSystemIds,
        removedCkvSystemIds,
        affectedCkvSystemIds: affectedCkvSystemIds.filter(
          ckvSystemId => !removedCkvIds.has(ckvSystemId),
        ),
      });
    });
  }

  /**
   * REQ-POL-CKV-07: the policy is now empty, so the module keeps no CKV.
   * Deletes every CKV, the zero CKV included (consistent with REQ-POL-UP-03).
   * A later POST ckv-parameters recreates the zero CKV (REQ-POL-CKV-05).
   * Returns the deleted CKV ids.
   */
  private async deleteAllCkvs(
    ctx: ModuleWriteContext,
    allCkvs: readonly CkvSummary[],
  ): Promise<number[]> {
    const removed: number[] = [];
    for (const ckv of allCkvs) {
      await ctx.moduleRepo.deleteCkv(ckv.systemId, ctx.spfModule.systemId);
      removed.push(ckv.systemId);
    }
    return removed;
  }

  /**
   * The policy is still non-empty, so a keyed CKV can only become empty
   * through pre-existing drift. Deletes such CKVs (REQ-DCP-03) and restores
   * the zero CKV from the policy when no CKV is left. Returns the deleted
   * CKV ids.
   */
  private async deleteEmptiedCkvs(
    ctx: ModuleWriteContext,
    allCkvs: readonly CkvSummary[],
    affectedCkvSystemIds: readonly number[],
  ): Promise<number[]> {
    const {moduleRepo, defRepo, fileSystemId, spfModule} = ctx;
    const keyedCkvs = allCkvs.filter(
      c => c.valueDefinitionSystemIds.length > 0,
    );
    const hasZeroCkv = keyedCkvs.length < allCkvs.length;
    const affected = [...new Set(affectedCkvSystemIds)];
    const countByCkv = await moduleRepo.getCkvPayloadCountByCkvs(
      affected,
      spfModule.systemId,
    );
    const removed: number[] = [];
    for (const ckv of keyedCkvs) {
      if (!affected.includes(ckv.systemId)) continue;
      if ((countByCkv.get(ckv.systemId) ?? 0) > 0) continue;
      await moduleRepo.deleteCkv(ckv.systemId, spfModule.systemId);
      removed.push(ckv.systemId);
    }
    if (
      removed.length > 0 &&
      removed.length === keyedCkvs.length &&
      !hasZeroCkv
    ) {
      const policyDefs = await getCkvPolicyParamDefinitions(
        spfModule.systemId,
        spfModule.definitionSystemId,
        moduleRepo,
        defRepo,
      );
      await createZeroCkv(
        policyDefs,
        fileSystemId,
        spfModule.systemId,
        moduleRepo,
        this.idGeneration,
        this.logger,
      );
    }
    return removed;
  }

  /** Deletes the payloads of the given parameters from every CKV. */
  private async removeParametersFromCkvs(
    parameterSystemIds: readonly number[],
    spfModuleSystemId: number,
    allCkvs: CkvSummary[],
    payloads: CkvPayloadEntry[],
    affectedCkvSystemIds: number[],
    moduleRepo: ModuleRepository,
  ): Promise<number[]> {
    const removedParameterSystemIds: number[] = [];
    for (const parameterSystemId of parameterSystemIds) {
      let removed = false;
      for (const ckv of allCkvs) {
        const payloadRow = payloads.find(
          p =>
            p.ckvSystemId === ckv.systemId &&
            p.parameterSystemId === parameterSystemId,
        );
        if (!payloadRow) continue;
        await moduleRepo.deleteParameterFromCkv(
          payloadRow.parameterSystemId,
          ckv.systemId,
          spfModuleSystemId,
        );
        removed = true;
        if (!affectedCkvSystemIds.includes(ckv.systemId)) {
          affectedCkvSystemIds.push(ckv.systemId);
        }
      }
      if (removed) removedParameterSystemIds.push(parameterSystemId);
    }
    return removedParameterSystemIds;
  }
}

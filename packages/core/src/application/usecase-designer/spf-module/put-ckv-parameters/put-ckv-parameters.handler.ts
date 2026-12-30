/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */
import type {CommandHandler} from '../../../orchestration/cqrs/commands/command-handler.js';
import type {UnitOfWork} from '../../../ports/persistence/unit-of-work.js';
import type {IdGenerationPort} from '../../../ports/id-generation/id-generation.port.js';
import type {Logger} from '../../../../shared/types/logger.interface.js';
import type {
  CkvPayloadEntry,
  CkvSummary,
  ModuleRepository,
} from '../../../ports/persistence/repositories/module/module.repository.js';
import type {ModuleParameterDefinition} from '../../../ports/persistence/repositories/module/module-definition.repository.js';
import type {ParameterDefinitionBase} from '../../../ports/persistence/repositories/shared/parameter-definition-base.js';
import {KvData} from '../../../../domain/entities/common/entities/kv-data.js';
import {ENTITY_TYPE} from '../../../../shared/entity-type.js';
import {IssueFactory} from '../../../../shared/issues/factories.js';
import type {LegacyIssue} from '../../../../shared/issues/issue.js';
import {Result} from '../../../shared/result/result.js';
import {serializeDefaultParameterData} from '../../shared/serialize-elements.js';
import {isCalibratable} from '../shared/kv-seed-helpers.js';
import {
  getModuleWriteContext,
  type ModuleWriteContext,
} from '../shared/module-handler-helpers.js';
import type {PutCkvParametersCommand} from './put-ckv-parameters.command.js';

export interface PutCkvParametersResult {
  groupId: string;
  addedParameterSystemIds: number[];
  removedParameterSystemIds: number[];
  removedCkvSystemIds: number[];
  affectedCkvSystemIds: number[];
  addedZeroCkvSystemId?: number;
}

export class PutCkvParametersHandler implements CommandHandler<
  PutCkvParametersCommand,
  Result<PutCkvParametersResult>
> {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly idGeneration: IdGenerationPort,
    private readonly logger?: Logger,
  ) {}

  async handle(
    command: PutCkvParametersCommand,
  ): Promise<Result<PutCkvParametersResult>> {
    const context = await getModuleWriteContext(
      this.uow,
      command.spfModuleSystemId,
    );
    return context.transact(() => this.putWithinTransaction(context, command));
  }

  private async putWithinTransaction(
    context: ModuleWriteContext,
    command: PutCkvParametersCommand,
  ): Promise<Result<PutCkvParametersResult>> {
    const parameterIds = [...new Set(command.parameterSystemIds)];
    const currentCkvs = await context.moduleRepo.getAllCkvsForModule(
      command.spfModuleSystemId,
      context.fileSystemId,
    );
    const currentPolicy = [
      ...new Set(
        await context.moduleRepo.getCkvPolicy(command.spfModuleSystemId),
      ),
    ];
    const addMissingOnly = command.mode === 'add-missing';
    if (addMissingOnly && parameterIds.length === 0) {
      return Result.ok(emptyPutResult(context.groupId));
    }
    const requestedPolicyIds = addMissingOnly
      ? [...new Set([...currentPolicy, ...parameterIds])]
      : parameterIds;
    const parameterIdsToEnsure = addMissingOnly
      ? parameterIds
      : requestedPolicyIds;
    const definitions =
      parameterIdsToEnsure.length === 0
        ? []
        : await context.defRepo.getParameterDefinitions(
            context.spfModule.definitionSystemId,
            parameterIdsToEnsure,
          );
    const definitionsById = new Map(
      definitions.map(definition => [definition.systemId, definition]),
    );
    const issues = this.validateDefinitions(
      parameterIdsToEnsure,
      definitionsById,
    );
    if (issues.length > 0) {
      return Result.partial(emptyPutResult(context.groupId), issues);
    }

    const {parametersToAdd, parametersToRemove} = getPolicyDifference(
      currentPolicy,
      requestedPolicyIds,
    );
    const payloadParameterIds = [
      ...new Set([...parametersToRemove, ...parameterIdsToEnsure]),
    ];
    const existingPayloads =
      await context.moduleRepo.getCkvPayloadsForParameters(
        command.spfModuleSystemId,
        payloadParameterIds,
      );
    const changes = await this.stagePolicyChanges(
      command.spfModuleSystemId,
      parametersToAdd,
      parametersToRemove,
      existingPayloads,
      context.moduleRepo,
    );
    const removedParameterSystemIds = [
      ...new Set([
        ...changes.removedFromPolicy,
        ...changes.removedFromPayloads,
      ]),
    ];

    if (!addMissingOnly && requestedPolicyIds.length === 0) {
      return Result.ok({
        groupId: context.groupId,
        addedParameterSystemIds: changes.addedToPolicy,
        removedParameterSystemIds,
        removedCkvSystemIds: await this.deleteCkvs(
          currentCkvs,
          command.spfModuleSystemId,
          context.moduleRepo,
        ),
        affectedCkvSystemIds: [],
      });
    }

    const {ckvs, addedZeroCkvSystemId} = await this.ensureTargetCkvs(
      currentCkvs,
      command.spfModuleSystemId,
      context.fileSystemId,
      context.moduleRepo,
    );
    for (const parameterSystemId of parameterIdsToEnsure) {
      const definition = definitionsById.get(parameterSystemId)!;
      await this.addMissingParameterToCkvs(
        definition,
        ckvs,
        existingPayloads,
        command.spfModuleSystemId,
        context.moduleRepo,
        changes.affectedCkvSystemIds,
      );
    }

    const policyChanged =
      changes.addedToPolicy.length > 0 ||
      removedParameterSystemIds.length > 0 ||
      addedZeroCkvSystemId !== undefined;
    if (policyChanged) {
      for (const ckv of ckvs) changes.affectedCkvSystemIds.add(ckv.systemId);
    }

    return Result.ok({
      groupId: context.groupId,
      addedParameterSystemIds: changes.addedToPolicy,
      removedParameterSystemIds,
      removedCkvSystemIds: [],
      affectedCkvSystemIds: [...changes.affectedCkvSystemIds],
      ...(addedZeroCkvSystemId !== undefined ? {addedZeroCkvSystemId} : {}),
    });
  }

  private validateDefinitions(
    requestedIds: readonly number[],
    definitionsById: ReadonlyMap<number, ModuleParameterDefinition>,
  ): LegacyIssue[] {
    const issues: LegacyIssue[] = [];
    for (const parameterSystemId of requestedIds) {
      const definition = definitionsById.get(parameterSystemId);
      if (!definition) {
        issues.push(
          IssueFactory.notFound(
            ENTITY_TYPE.SpfModuleParameterDefinition,
            parameterSystemId,
          ),
        );
      } else if (!isCalibratable(definition)) {
        issues.push(
          IssueFactory.paramNotCalibratable(
            parameterSystemId,
            definition.name,
            definition.naturalId,
          ),
        );
      }
    }
    return issues;
  }

  private async stagePolicyChanges(
    spfModuleSystemId: number,
    parametersToAdd: readonly number[],
    parametersToRemove: readonly number[],
    existingPayloads: readonly CkvPayloadEntry[],
    moduleRepo: ModuleRepository,
  ): Promise<{
    addedToPolicy: number[];
    removedFromPolicy: number[];
    removedFromPayloads: number[];
    affectedCkvSystemIds: Set<number>;
  }> {
    const removedFromPolicy = await moduleRepo.removeCkvPolicyParams(
      spfModuleSystemId,
      parametersToRemove,
    );
    const addedToPolicy = await moduleRepo.addCkvPolicyParams(
      spfModuleSystemId,
      parametersToAdd,
    );
    const removeSet = new Set(parametersToRemove);
    const removedFromPayloads = new Set<number>();
    const affectedCkvSystemIds = new Set<number>();

    for (const payload of existingPayloads) {
      if (!removeSet.has(payload.parameterSystemId)) continue;
      await moduleRepo.deleteParameterFromCkv(
        payload.parameterSystemId,
        payload.ckvSystemId,
        spfModuleSystemId,
      );
      removedFromPayloads.add(payload.parameterSystemId);
      affectedCkvSystemIds.add(payload.ckvSystemId);
    }

    return {
      addedToPolicy,
      removedFromPolicy,
      removedFromPayloads: [...removedFromPayloads],
      affectedCkvSystemIds,
    };
  }

  private async ensureTargetCkvs(
    existingCkvs: readonly CkvSummary[],
    spfModuleSystemId: number,
    fileSystemId: number,
    moduleRepo: ModuleRepository,
  ): Promise<{ckvs: CkvSummary[]; addedZeroCkvSystemId?: number}> {
    if (existingCkvs.length > 0) return {ckvs: [...existingCkvs]};

    const zeroCkvSystemId = await this.idGeneration.getNextId(fileSystemId);
    await moduleRepo.createCkv(
      new KvData({
        systemId: zeroCkvSystemId,
        valueDefinitionSystemIds: [],
        uiPersistence: null,
      }),
      spfModuleSystemId,
    );
    return {
      ckvs: [
        {
          systemId: zeroCkvSystemId,
          spfModuleSystemId,
          valueDefinitionSystemIds: [],
        },
      ],
      addedZeroCkvSystemId: zeroCkvSystemId,
    };
  }

  private async deleteCkvs(
    ckvs: readonly CkvSummary[],
    spfModuleSystemId: number,
    moduleRepo: ModuleRepository,
  ): Promise<number[]> {
    const removedCkvSystemIds: number[] = [];
    for (const ckv of ckvs) {
      await moduleRepo.deleteCkv(ckv.systemId, spfModuleSystemId);
      removedCkvSystemIds.push(ckv.systemId);
    }
    return removedCkvSystemIds;
  }

  private async addMissingParameterToCkvs(
    definition: ParameterDefinitionBase,
    targetCkvs: readonly CkvSummary[],
    existingPayloads: readonly CkvPayloadEntry[],
    spfModuleSystemId: number,
    moduleRepo: ModuleRepository,
    affectedCkvSystemIds: Set<number>,
  ): Promise<void> {
    const missingCkvs = targetCkvs.filter(
      ckv =>
        !existingPayloads.some(
          payload =>
            payload.ckvSystemId === ckv.systemId &&
            payload.parameterSystemId === definition.systemId,
        ),
    );
    if (missingCkvs.length === 0) return;

    const serialized = serializeDefaultParameterData(definition);
    if (!serialized.ok) {
      throw new Error(
        `Failed to serialize default data for parameter ${definition.systemId}: ${serialized.error}`,
      );
    }
    for (const warning of serialized.warnings) {
      this.logger?.logWarn({
        eventName: 'ckv.parameter.default_clamped',
        description: `CKV parameter default data clamped: ${warning}`,
        component: 'PutCkvParametersHandler',
        tag: 'calibration',
      });
    }

    for (const ckv of missingCkvs) {
      await moduleRepo.addParameterToCkv(
        ckv.systemId,
        spfModuleSystemId,
        definition.systemId,
        serialized.value,
      );
      affectedCkvSystemIds.add(ckv.systemId);
    }
  }
}

function getPolicyDifference(
  currentPolicy: readonly number[],
  requestedPolicy: readonly number[],
): {parametersToAdd: number[]; parametersToRemove: number[]} {
  const currentSet = new Set(currentPolicy);
  const requestedSet = new Set(requestedPolicy);
  return {
    parametersToAdd: requestedPolicy.filter(id => !currentSet.has(id)),
    parametersToRemove: currentPolicy.filter(id => !requestedSet.has(id)),
  };
}

function emptyPutResult(groupId: string): PutCkvParametersResult {
  return {
    groupId,
    addedParameterSystemIds: [],
    removedParameterSystemIds: [],
    removedCkvSystemIds: [],
    affectedCkvSystemIds: [],
  };
}

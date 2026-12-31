/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */
import type {CommandHandler} from '../../../orchestration/cqrs/commands/command-handler.js';
import type {UnitOfWork} from '../../../ports/persistence/unit-of-work.js';
import type {ModuleParameterDefinition} from '../../../ports/persistence/repositories/module/module-definition.repository.js';
import type {ModuleRepository} from '../../../ports/persistence/repositories/module/module.repository.js';
import type {Logger} from '../../../../shared/types/logger.interface.js';
import {Result} from '../../../shared/result/result.js';
import {IssueFactory} from '../../../../shared/issues/factories.js';
import {ENTITY_TYPE} from '../../../../shared/entity-type.js';
import type {LegacyIssue} from '../../../../shared/issues/issue.js';
import {serializeDefaultParameterData} from '../../shared/serialize-elements.js';
import type {PutTkvParametersCommand} from './put-tkv-parameters.command.js';
import {getModuleWriteContext} from '../shared/module-handler-helpers.js';

export interface PutTkvParametersResult {
  groupId: string;
  updates: Array<{
    tkvSystemId: number;
    addedParameterSystemIds: number[];
    removedParameterSystemIds: number[];
  }>;
  removedTkvSystemIds: number[];
}

type ModuleWriteContext = Awaited<ReturnType<typeof getModuleWriteContext>>;
type TkvParameterUpdate = PutTkvParametersResult['updates'][number];

interface TkvUpdateResult {
  update?: TkvParameterUpdate;
  removedTkvSystemId?: number;
  issues: LegacyIssue[];
}

interface ParameterAdditions {
  payloads: Map<number, Uint8Array>;
  issues: LegacyIssue[];
}

export class PutTkvParametersHandler implements CommandHandler<
  PutTkvParametersCommand,
  Result<PutTkvParametersResult>
> {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly logger?: Logger,
  ) {}

  async handle(
    command: PutTkvParametersCommand,
  ): Promise<Result<PutTkvParametersResult>> {
    const context = await getModuleWriteContext(
      this.uow,
      command.spfModuleSystemId,
    );
    const issues: LegacyIssue[] = [];
    const updates: TkvParameterUpdate[] = [];
    const removedTkvSystemIds: number[] = [];

    return context.transact(async () => {
      for (const update of command.updates) {
        const result = await this.updateTkv(command, update, context);
        issues.push(...result.issues);
        if (result.update) updates.push(result.update);
        if (result.removedTkvSystemId !== undefined) {
          removedTkvSystemIds.push(result.removedTkvSystemId);
        }
      }

      const data: PutTkvParametersResult = {
        groupId: context.groupId,
        updates,
        removedTkvSystemIds,
      };
      return issues.length > 0 ? Result.partial(data, issues) : Result.ok(data);
    });
  }

  private async updateTkv(
    command: PutTkvParametersCommand,
    update: PutTkvParametersCommand['updates'][number],
    context: ModuleWriteContext,
  ): Promise<TkvUpdateResult> {
    const {tkvSystemId, parameterSystemIds} = update;
    const tkv = await context.moduleRepo.getTkvBySystemId(
      tkvSystemId,
      command.spfModuleSystemId,
    );
    if (!tkv) {
      return {
        issues: [IssueFactory.notFound(ENTITY_TYPE.Tkv, tkvSystemId)],
      };
    }

    const existingIds = new Set(
      await context.moduleRepo.getTkvPayloadEntries(
        tkv.moduleTagIdMapSystemId,
        tkvSystemId,
      ),
    );
    const definitions = await this.getDefinitions(context, parameterSystemIds);
    const missingIssues = findMissingDefinitionIssues(
      parameterSystemIds,
      definitions,
    );
    if (missingIssues.length > 0) return {issues: missingIssues};

    const additions = this.serializeAdditions(
      parameterSystemIds,
      existingIds,
      definitions,
    );
    if (additions.issues.length > 0) return {issues: additions.issues};

    const removedParameterSystemIds = await this.removeOmittedParameters(
      context.moduleRepo,
      existingIds,
      new Set(parameterSystemIds),
      tkvSystemId,
      tkv.moduleTagIdMapSystemId,
    );
    await this.addMissingParameters(
      context.moduleRepo,
      additions.payloads,
      tkvSystemId,
      tkv.moduleTagIdMapSystemId,
    );

    const result: TkvUpdateResult = {
      update: {
        tkvSystemId,
        addedParameterSystemIds: [...additions.payloads.keys()],
        removedParameterSystemIds,
      },
      issues: [],
    };
    if (parameterSystemIds.length === 0) {
      await context.moduleRepo.deleteTkv(
        tkvSystemId,
        tkv.moduleTagIdMapSystemId,
      );
      result.removedTkvSystemId = tkvSystemId;
    }
    return result;
  }

  private async getDefinitions(
    context: ModuleWriteContext,
    parameterSystemIds: number[],
  ): Promise<Map<number, ModuleParameterDefinition>> {
    const definitions =
      parameterSystemIds.length === 0
        ? []
        : await context.defRepo.getParameterDefinitions(
            context.spfModule.definitionSystemId,
            parameterSystemIds,
          );
    return new Map(
      definitions.map(definition => [definition.systemId, definition]),
    );
  }

  private serializeAdditions(
    parameterSystemIds: number[],
    existingIds: Set<number>,
    definitions: Map<number, ModuleParameterDefinition>,
  ): ParameterAdditions {
    const payloads = new Map<number, Uint8Array>();
    const issues: LegacyIssue[] = [];

    for (const parameterSystemId of parameterSystemIds) {
      if (existingIds.has(parameterSystemId)) continue;

      const definition = definitions.get(parameterSystemId)!;
      const serialized = serializeDefaultParameterData(definition);
      if (!serialized.ok) {
        issues.push(
          IssueFactory.paramSerializationFailed(
            parameterSystemId,
            serialized.error,
          ),
        );
        continue;
      }

      this.logClampingWarnings(parameterSystemId, serialized.warnings);
      payloads.set(parameterSystemId, serialized.value);
    }

    return {payloads, issues};
  }

  private logClampingWarnings(
    parameterSystemId: number,
    warnings: string[],
  ): void {
    for (const warning of warnings) {
      this.logger?.logWarn({
        eventName: 'tkv.parameter.defaultClamped',
        description: `Parameter ${parameterSystemId}: ${warning}`,
        component: 'PutTkvParametersHandler',
        tag: 'calibration',
      });
    }
  }

  private async removeOmittedParameters(
    moduleRepo: ModuleRepository,
    existingIds: Set<number>,
    desiredIds: Set<number>,
    tkvSystemId: number,
    tagSystemId: number,
  ): Promise<number[]> {
    const removedParameterSystemIds: number[] = [];
    for (const parameterSystemId of existingIds) {
      if (desiredIds.has(parameterSystemId)) continue;
      await moduleRepo.deleteParameterFromTkv(
        parameterSystemId,
        tkvSystemId,
        tagSystemId,
      );
      removedParameterSystemIds.push(parameterSystemId);
    }
    return removedParameterSystemIds;
  }

  private async addMissingParameters(
    moduleRepo: ModuleRepository,
    payloads: Map<number, Uint8Array>,
    tkvSystemId: number,
    tagSystemId: number,
  ): Promise<void> {
    for (const [parameterSystemId, payload] of payloads) {
      await moduleRepo.addParameterToTkv(
        tkvSystemId,
        tagSystemId,
        parameterSystemId,
        payload,
      );
    }
  }
}

function findMissingDefinitionIssues(
  parameterSystemIds: number[],
  definitions: Map<number, ModuleParameterDefinition>,
): LegacyIssue[] {
  return parameterSystemIds
    .filter(parameterSystemId => !definitions.has(parameterSystemId))
    .map(parameterSystemId =>
      IssueFactory.notFound(
        ENTITY_TYPE.SpfModuleParameterDefinition,
        parameterSystemId,
      ),
    );
}

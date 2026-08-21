/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {CommandHandler} from '../../../orchestration/cqrs/commands/command-handler.js';
import type {UnitOfWork} from '../../../ports/persistence/unit-of-work.js';
import type {UpdateVcpmCalDataCommand} from './update-vcpm-cal-data.command.js';
import {
  ResourceNotFoundException,
  InvalidOperationException,
} from '../../../shared/exceptions/index.js';
import {serializeParameterData} from '../../shared/serialize-elements.js';
import {mapDtoToParameterCalibration} from '../../spf-module/get-cal-data/ckv-cal-data-dto.js';
import type {VcpmModuleDefinition} from '../../../../domain/entities/definitions/vcpm-module/vcpm-module-definition.js';
import type {ParamDefinition} from '../../../../domain/entities/definitions/common/entities/param-definition.js';
import type {ParameterElementDto} from '../../spf-module/dto/element-dto.js';
import type {UpdateVcpmCalDataPayload} from '../../../ports/persistence/repositories/subgraph/subgraph.repository.js';

export class UpdateVcpmCalDataHandler implements CommandHandler<
  UpdateVcpmCalDataCommand,
  void
> {
  constructor(private readonly uow: UnitOfWork) {}

  async handle(command: UpdateVcpmCalDataCommand): Promise<void> {
    const {session} = this.uow.getWriteContext();
    const repository = this.uow.getSubgraphRepository();

    if (
      !(await repository.subgraphExists(
        command.subgraphSystemId,
        session.fileSystemId,
      ))
    ) {
      throw new ResourceNotFoundException(
        `Subgraph ${command.subgraphSystemId} not found`,
      );
    }
    const existingVcpmData = await repository.getVcpmCkvData(
      command.subgraphSystemId,
      command.ckvSystemId,
    );
    if (existingVcpmData === null) {
      throw new ResourceNotFoundException(
        `VCPM instance not found for subgraph ${command.subgraphSystemId}`,
      );
    }
    if (existingVcpmData.instance.ckvs.length === 0) {
      throw new ResourceNotFoundException(
        `VcpmCkv ${command.ckvSystemId} not found`,
      );
    }

    const definitions = await this.uow
      .getVcpmDefinitionRepository()
      .getAllVcpmModuleDefinitions(session.fileSystemId);
    const definition = definitions.find(
      definition =>
        definition.systemId ===
        existingVcpmData.instance.vcpmModuleDefinitionSystemId,
    );
    if (!definition) {
      throw new ResourceNotFoundException(
        `No VCPM module definition ${existingVcpmData.instance.vcpmModuleDefinitionSystemId} found for file ${session.fileSystemId}`,
      );
    }
    const parameterDefinitionSystemIdByPayloadSystemId =
      existingVcpmData.payloads;
    const parameterDefinitionsBySystemId =
      this.indexParameterDefinitionsBySystemId(definition);

    const updates = this.buildParameterUpdates(
      command.ckvSystemId,
      command.parameterDataUpdates,
      parameterDefinitionSystemIdByPayloadSystemId,
      parameterDefinitionsBySystemId,
    );

    await this.uow.startTransaction();
    try {
      await repository.updateVcpmCalData(command.subgraphSystemId, updates);
      await this.uow.commit();
    } catch (error) {
      if (this.uow.isInTransaction()) await this.uow.rollback();
      throw error;
    }
  }

  private indexParameterDefinitionsBySystemId(
    definition: VcpmModuleDefinition,
  ): Map<number, ParamDefinition> {
    const definitionsBySystemId = new Map<number, ParamDefinition>();
    for (const parameter of definition.parameters) {
      definitionsBySystemId.set(parameter.systemId, parameter);
    }
    return definitionsBySystemId;
  }

  private buildParameterUpdates(
    ckvSystemId: number,
    parameterDataUpdates: UpdateVcpmCalDataCommand['parameterDataUpdates'],
    parameterDefinitionSystemIdByPayloadSystemId: Map<number, number>,
    parameterDefinitionsBySystemId: Map<number, ParamDefinition>,
  ): UpdateVcpmCalDataPayload[] {
    const updates: UpdateVcpmCalDataPayload[] = [];

    for (const parameterDataUpdate of parameterDataUpdates) {
      const parameterDefinitionSystemId =
        parameterDefinitionSystemIdByPayloadSystemId.get(
          parameterDataUpdate.payloadSystemId,
        );
      if (parameterDefinitionSystemId === undefined) {
        throw new ResourceNotFoundException(
          `Parameter payload not found: payloadSystemId=${parameterDataUpdate.payloadSystemId}`,
        );
      }

      const parameterDefinition = parameterDefinitionsBySystemId.get(
        parameterDefinitionSystemId,
      );
      if (!parameterDefinition) {
        throw new Error(
          `ParameterDefinition missing for parameterSystemId=${parameterDefinitionSystemId} — DB integrity violation`,
        );
      }

      updates.push(
        this.buildParameterUpdate(
          ckvSystemId,
          parameterDataUpdate,
          parameterDefinitionSystemId,
          parameterDefinition,
        ),
      );
    }

    return updates;
  }

  private buildParameterUpdate(
    ckvSystemId: number,
    parameterDataUpdate: UpdateVcpmCalDataCommand['parameterDataUpdates'][number],
    parameterDefinitionSystemId: number,
    parameterDefinition: ParamDefinition,
  ): UpdateVcpmCalDataPayload {
    if (parameterDefinition.isReadOnly) {
      throw new InvalidOperationException(
        `Parameter payload ${parameterDataUpdate.payloadSystemId} is read-only`,
      );
    }

    const serialized = serializeParameterData(
      parameterDefinition,
      mapDtoToParameterCalibration(
        parameterDataUpdate.elements as unknown as ParameterElementDto[],
      ),
    );
    if (!serialized.ok) {
      throw new InvalidOperationException(
        `Parameter payload ${parameterDataUpdate.payloadSystemId} serialization failed: ${serialized.error}`,
      );
    }

    return {
      payloadSystemId: parameterDataUpdate.payloadSystemId,
      vcpmCkvSystemId: ckvSystemId,
      parameterDefinitionSystemId,
      payload: serialized.value,
    };
  }
}

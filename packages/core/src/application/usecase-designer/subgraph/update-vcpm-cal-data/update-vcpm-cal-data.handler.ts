/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {CommandHandler} from '../../../orchestration/cqrs/commands/command-handler.js';
import type {UnitOfWork} from '../../../ports/persistence/unit-of-work.js';
import type {UpdateVcpmCalDataCommand} from './update-vcpm-cal-data.command.js';
import type {CkvCalDataDto} from '../../spf-module/get-cal-data/ckv-cal-data-dto.js';
import {ResourceNotFoundException} from '../../../shared/exceptions/index.js';
import {ENTITY_TYPE} from '../../../../shared/entity-type.js';
import {EntityNamer} from '../../../identity/entity-namer.js';
import {requireOne} from '../../../shared/result/require-one.js';
import {CONFIGURATION_INCLUDES} from '../../../ports/persistence/query-services/configuration-includes.js';
import {mapVcpmCkvCalData} from '../shared/map-vcpm-ckv-cal-data.js';
import {buildParameterPayloadUpdates} from '../../shared/build-parameter-payload-updates.js';

export class UpdateVcpmCalDataHandler implements CommandHandler<
  UpdateVcpmCalDataCommand,
  CkvCalDataDto
> {
  constructor(private readonly uow: UnitOfWork) {}

  async handle(command: UpdateVcpmCalDataCommand): Promise<CkvCalDataDto> {
    const {session} = this.uow.getWriteContext();
    const repository = this.uow.getSubgraphRepository();
    const namer = EntityNamer.forUnitOfWork(this.uow);

    const subgraph = requireOne(
      await repository.findSubgraphs(
        session.fileSystemId,
        [command.subgraphSystemId],
        CONFIGURATION_INCLUDES.Summary,
      ),
    );
    const subgraphRef = {
      entityType: ENTITY_TYPE.Subgraph,
      systemId: subgraph.systemId,
      identity: {name: subgraph.name, naturalId: subgraph.naturalId},
    } as const;
    const existingVcpmInstance = await repository.findVcpmInstance(
      session.fileSystemId,
      command.subgraphSystemId,
    );
    if (existingVcpmInstance === null) {
      const subgraphName = await namer.name(subgraphRef);
      throw new ResourceNotFoundException(
        `VCPM instance not found for ${subgraphName}`,
      );
    }

    const existingCkvs = await repository.getAllVcpmCkvs(
      session.fileSystemId,
      command.subgraphSystemId,
    );
    const ckv = existingCkvs.find(
      candidate =>
        candidate.systemId === command.ckvSystemId &&
        candidate.vcpmInstanceSystemId === existingVcpmInstance.systemId,
    );
    if (ckv === undefined) {
      const subgraphName = await namer.name(subgraphRef);
      throw new ResourceNotFoundException(
        `VCPM CKV not found for ${subgraphName}`,
      );
    }

    const definitions = await this.uow
      .getVcpmDefinitionRepository()
      .getAllVcpmModuleDefinitions(session.fileSystemId);
    const definition = definitions.find(
      definition =>
        definition.systemId ===
        existingVcpmInstance.vcpmModuleDefinitionSystemId,
    );
    if (!definition) {
      const subgraphName = await namer.name(subgraphRef);
      throw new ResourceNotFoundException(
        `VCPM module definition not found for ${subgraphName}`,
      );
    }
    const parameterDefinitionSystemIds = await repository.getVcpmPayloadEntries(
      session.fileSystemId,
      command.subgraphSystemId,
      command.ckvSystemId,
    );
    const updates = buildParameterPayloadUpdates(
      command.parameterDataUpdates.map(parameterDataUpdate => ({
        systemId: parameterDataUpdate.parameterSystemId,
        elements: parameterDataUpdate.elements,
      })),
      parameterDefinitionSystemIds,
      definition.parameters,
    );

    await this.uow.startTransaction();
    try {
      await repository.setVcpmCalData(
        command.ckvSystemId,
        existingVcpmInstance.systemId,
        command.subgraphSystemId,
        updates,
      );
      const aggregate = await repository.findVcpmAggregate(
        session.fileSystemId,
        command.subgraphSystemId,
        {ckvSystemId: command.ckvSystemId},
      );
      const result = mapVcpmCkvCalData(aggregate, command.ckvSystemId);
      await this.uow.commit();
      return result;
    } catch (error) {
      if (this.uow.isInTransaction()) await this.uow.rollback();
      throw error;
    }
  }
}

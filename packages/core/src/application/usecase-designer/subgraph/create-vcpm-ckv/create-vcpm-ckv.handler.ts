/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {CommandHandler} from '../../../orchestration/cqrs/commands/command-handler.js';
import type {UnitOfWork} from '../../../ports/persistence/unit-of-work.js';
import type {IdGenerationPort} from '../../../ports/id-generation/id-generation.port.js';
import type {CreateVcpmCkvCommand} from './create-vcpm-ckv.command.js';
import type {CreateVcpmCkvDto} from '../dto/subgraph-write-result-types.js';
import {KvData} from '../../../../domain/entities/common/entities/kv-data.js';
import {buildDefaultPayloads} from '../../shared/build-default-payloads.js';
import {
  ResourceNotFoundException,
  DomainRuleViolationException,
} from '../../../shared/exceptions/index.js';
import {IssueFactory} from '../../../../shared/issues/factories.js';
import {ENTITY_TYPE} from '../../../../shared/entity-type.js';
import {EntityNamer} from '../../../identity/entity-namer.js';
import {requireAll} from '../../../shared/result/require-all.js';
import {requireOne} from '../../../shared/result/require-one.js';
import {CONFIGURATION_INCLUDES} from '../../../ports/persistence/query-services/configuration-includes.js';

export class CreateVcpmCkvHandler implements CommandHandler<
  CreateVcpmCkvCommand,
  CreateVcpmCkvDto
> {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly idGeneration: IdGenerationPort,
  ) {}

  async handle(command: CreateVcpmCkvCommand): Promise<CreateVcpmCkvDto> {
    const {session} = this.uow.getWriteContext();
    const fileSystemId = session.fileSystemId;
    const repository = this.uow.getSubgraphRepository();
    const namer = EntityNamer.forUnitOfWork(this.uow);

    const subgraph = requireOne(
      await repository.findSubgraphs(
        fileSystemId,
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
    const vcpmInstanceSystemId = existingVcpmInstance.systemId;
    const existingCkvs = await repository.getAllVcpmCkvs(
      session.fileSystemId,
      command.subgraphSystemId,
    );

    const definitions = await this.uow
      .getVcpmDefinitionRepository()
      .getAllVcpmModuleDefinitions(fileSystemId);
    const definition = definitions.find(
      candidate =>
        candidate.systemId ===
        existingVcpmInstance.vcpmModuleDefinitionSystemId,
    );
    if (!definition) {
      const subgraphName = await namer.name(subgraphRef);
      throw new ResourceNotFoundException(
        `VCPM module definition not found for ${subgraphName}`,
      );
    }

    const valueSystemIds = command.ckv.flatMap(pair =>
      pair.valueSystemIds.map(Number),
    );
    const resolvedPairs = requireAll(
      await this.uow
        .getKeyValueDefinitionRepository()
        .findKeyValuePairs(fileSystemId, valueSystemIds),
    );
    const ckv = resolvedPairs.map(pair => ({
      keyNaturalId: pair.key.naturalId,
      valueNaturalId: pair.value.naturalId,
    }));
    const requestedValues = [...valueSystemIds].sort((a, b) => a - b);
    const duplicate = existingCkvs.some(ckv => {
      const existingValues = [...ckv.valueDefinitionSystemIds].sort(
        (a, b) => a - b,
      );
      return (
        existingValues.length === requestedValues.length &&
        existingValues.every((value, index) => value === requestedValues[index])
      );
    });
    if (duplicate) {
      const subgraphName = await namer.name(subgraphRef);
      throw new DomainRuleViolationException([
        IssueFactory.parseError(
          'VCPM_CKV_DUPLICATE',
          `A VCPM CKV with the requested values already exists for ${subgraphName}`,
        ),
      ]);
    }

    await this.uow.startTransaction();
    let newCkvSystemId: number;
    try {
      newCkvSystemId = await this.idGeneration.getNextId(fileSystemId);
      const vcpmCkv = new KvData({
        systemId: newCkvSystemId,
        valueDefinitionSystemIds: valueSystemIds,
        uiPersistence: null,
      });
      buildDefaultPayloads(vcpmCkv, definition.parameters);

      await repository.createVcpmCkv(
        vcpmCkv,
        vcpmInstanceSystemId,
        command.subgraphSystemId,
      );
      await this.uow.commit();
    } catch (error) {
      if (this.uow.isInTransaction()) await this.uow.rollback();
      throw error;
    }

    return {ckvSystemId: String(newCkvSystemId), ckv};
  }
}

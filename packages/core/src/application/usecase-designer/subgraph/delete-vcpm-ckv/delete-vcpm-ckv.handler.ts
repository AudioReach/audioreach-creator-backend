/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {CommandHandler} from '../../../orchestration/cqrs/commands/command-handler.js';
import type {UnitOfWork} from '../../../ports/persistence/unit-of-work.js';
import type {DeleteVcpmCkvCommand} from './delete-vcpm-ckv.command.js';
import {ResourceNotFoundException} from '../../../shared/exceptions/index.js';
import {ENTITY_TYPE} from '../../../../shared/entity-type.js';
import {EntityNamer} from '../../../identity/entity-namer.js';
import {requireOne} from '../../../shared/result/require-one.js';
import {CONFIGURATION_INCLUDES} from '../../../ports/persistence/query-services/configuration-includes.js';

export class DeleteVcpmCkvHandler implements CommandHandler<
  DeleteVcpmCkvCommand,
  void
> {
  constructor(private readonly uow: UnitOfWork) {}

  async handle(command: DeleteVcpmCkvCommand): Promise<void> {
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

    await this.uow.startTransaction();
    try {
      await repository.deleteVcpmCkv(
        command.ckvSystemId,
        existingVcpmInstance.systemId,
        command.subgraphSystemId,
      );
      await this.uow.commit();
    } catch (error) {
      if (this.uow.isInTransaction()) await this.uow.rollback();
      throw error;
    }
  }
}

/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {CommandHandler} from '../../../orchestration/cqrs/commands/command-handler.js';
import type {IdGenerationPort} from '../../../ports/id-generation/id-generation.port.js';
import type {NaturalIdGenerationPort} from '../../../ports/id-generation/natural-id-generation.port.js';
import {CONFIGURATION_INCLUDES} from '../../../ports/persistence/query-services/configuration-includes.js';
import type {ContainerRepository} from '../../../ports/persistence/repositories/container/container.repository.js';
import type {UnitOfWork} from '../../../ports/persistence/unit-of-work.js';
import {
  ConflictException,
  DomainRuleViolationException,
  InvalidInputException,
  ResourceNotFoundException,
} from '../../../shared/exceptions/index.js';
import {requireOne} from '../../../shared/result/require-one.js';
import {
  CONTAINER_PROP_ID_CAPABILITY_LIST,
  CONTAINER_PROP_ID_PROC_DOMAIN,
} from '../../../../domain/entities/definitions/container/container-property-ids.js';
import type {Container} from '../../../../domain/entities/usecase-data/container/container.js';
import {NaturalIdType} from '../../../../domain/services/natural-id-generator/natural-id-type.js';
import {ENTITY_TYPE} from '../../../../shared/entity-type.js';
import {IssueSeverity} from '../../../../shared/issues/severity.js';
import {BinaryUtils} from '../../../../shared/utilities/binary-utils.js';
import {buildContainerCopy} from '../../container/build-container-copy.js';
import {EntityNamer} from '../../../identity/entity-namer.js';
import type {UpdateSubgraphContainerIdCommand} from './update-subgraph-container-id.command.js';

export class UpdateSubgraphContainerIdHandler implements CommandHandler<
  UpdateSubgraphContainerIdCommand,
  void
> {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly idGeneration: IdGenerationPort,
    private readonly naturalIds: NaturalIdGenerationPort,
  ) {}

  async handle(command: UpdateSubgraphContainerIdCommand): Promise<void> {
    const {subgraphSystemId, oldContainerNaturalId, newContainerNaturalId} =
      command;
    const {session} = this.uow.getWriteContext();
    const {fileSystemId} = session;
    const namer = EntityNamer.forUnitOfWork(this.uow);
    const {min, max} = this.naturalIds.getRange(
      fileSystemId,
      NaturalIdType.CONTAINER,
    );
    if (
      !Number.isInteger(newContainerNaturalId) ||
      newContainerNaturalId < min ||
      newContainerNaturalId > max
    ) {
      throw new InvalidInputException(
        `New container ID must be between ${BinaryUtils.toHexString(min)} and ${BinaryUtils.toHexString(max)}.`,
      );
    }

    await this.uow.startTransaction();
    let isNewContainerIdClaimed = false;
    try {
      const subgraph = requireOne(
        await this.uow
          .getSubgraphRepository()
          .findSubgraphs(
            fileSystemId,
            [subgraphSystemId],
            CONFIGURATION_INCLUDES.Summary,
          ),
      );
      const subgraphRef = {
        entityType: ENTITY_TYPE.Subgraph,
        systemId: subgraph.systemId,
        identity: {name: subgraph.name, naturalId: subgraph.naturalId},
      } as const;
      const containerRepo = this.uow.getContainerRepository();
      const moduleRepo = this.uow.getModuleRepository();
      const oldContainer = await containerRepo.findContainerByNaturalId(
        oldContainerNaturalId,
        fileSystemId,
      );
      if (!oldContainer) {
        const subgraphName = await namer.name(subgraphRef);
        throw new ResourceNotFoundException(
          `Container ${BinaryUtils.toHexString(oldContainerNaturalId)} is not assigned to any module in ${subgraphName}.`,
        );
      }
      const subgraphModules = await moduleRepo.findModulesBySubgraphIds(
        [subgraphSystemId],
        fileSystemId,
      );
      const modules = subgraphModules.filter(
        module => module.containerSystemId === oldContainer.systemId,
      );
      if (oldContainerNaturalId === newContainerNaturalId) {
        await this.uow.commit();
        return;
      }

      let newContainer = await containerRepo.findContainerByNaturalId(
        newContainerNaturalId,
        fileSystemId,
      );
      // New container ID is not present in the system.
      if (!newContainer) {
        const isNewContainerIdAlreadyReserved = !this.naturalIds.register(
          fileSystemId,
          {
            type: NaturalIdType.CONTAINER,
            naturalId: newContainerNaturalId,
          },
        );
        if (isNewContainerIdAlreadyReserved) {
          throw new ConflictException(
            `Container ID ${BinaryUtils.toHexString(newContainerNaturalId)} is already reserved.`,
          );
        }
        isNewContainerIdClaimed = true;
      }
      // New container ID is already present in the system.
      if (newContainer) {
        await this.validateDestination(
          containerRepo,
          oldContainer,
          newContainer,
          fileSystemId,
        );
      } else {
        newContainer = buildContainerCopy(
          oldContainer,
          await this.idGeneration.getNextId(fileSystemId),
          newContainerNaturalId,
          fileSystemId,
          true,
        );
        await containerRepo.createContainer(newContainer);
      }

      for (const module of modules) {
        await moduleRepo.changeContainer(
          module.systemId,
          newContainer.systemId,
        );
      }
      await this.uow.commit();
    } catch (error) {
      if (this.uow.isInTransaction()) {
        await this.uow.rollback();
        if (isNewContainerIdClaimed) {
          this.naturalIds.release(
            fileSystemId,
            NaturalIdType.CONTAINER,
            newContainerNaturalId,
          );
        }
      }
      throw error;
    }
  }

  private async validateDestination(
    containerRepo: ContainerRepository,
    oldContainer: Container,
    newContainer: Container,
    fileSystemId: number,
  ): Promise<void> {
    const newContainerName = await EntityNamer.forUnitOfWork(this.uow).name({
      entityType: ENTITY_TYPE.Container,
      systemId: newContainer.systemId,
      identity: {naturalId: newContainer.naturalId},
    });
    const capability = await containerRepo.getPropertyDefinitionByPropertyId(
      fileSystemId,
      CONTAINER_PROP_ID_CAPABILITY_LIST,
    );
    const procDomain = await containerRepo.getPropertyDefinitionByPropertyId(
      fileSystemId,
      CONTAINER_PROP_ID_PROC_DOMAIN,
    );
    if (capability) {
      const oldPayload = oldContainer.properties
        .get(capability.systemId)
        ?.getPayloadCopy();
      const newPayload = newContainer.properties
        .get(capability.systemId)
        ?.getPayloadCopy();
      if (
        oldPayload &&
        newPayload &&
        (oldPayload.length !== newPayload.length ||
          oldPayload.some((byte, index) => byte !== newPayload[index]))
      ) {
        throw this.incompatibleDestination(
          newContainerName,
          'capability list differs from the old container',
        );
      }
    }

    if (procDomain) {
      const oldPayload = oldContainer.properties
        .get(procDomain.systemId)
        ?.getPayloadCopy();
      const newPayload = newContainer.properties
        .get(procDomain.systemId)
        ?.getPayloadCopy();
      if (
        (oldPayload && oldPayload.byteLength < 4) ||
        (newPayload && newPayload.byteLength < 4)
      ) {
        throw this.incompatibleDestination(
          newContainerName,
          'processing domain data is invalid',
        );
      }
      if (
        readProcessingDomain(oldPayload) !== readProcessingDomain(newPayload)
      ) {
        throw this.incompatibleDestination(
          newContainerName,
          'processing domain differs from the old container',
        );
      }
    }
  }

  private incompatibleDestination(
    newContainerName: string,
    reason: string,
  ): DomainRuleViolationException {
    return new DomainRuleViolationException([
      {
        code: 'DOMAIN_RULE_VIOLATION',
        message: `Cannot use ${newContainerName}: ${reason}.`,
        severity: IssueSeverity.Error,
      },
    ]);
  }
}

function readProcessingDomain(payload: Uint8Array | null | undefined): number {
  return payload
    ? new DataView(
        payload.buffer,
        payload.byteOffset,
        payload.byteLength,
      ).getUint32(0, true)
    : 0;
}

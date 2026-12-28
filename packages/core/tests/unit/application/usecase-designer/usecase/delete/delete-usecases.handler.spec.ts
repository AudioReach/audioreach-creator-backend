/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {describe, expect, it, jest} from '@jest/globals';
import type {UnitOfWork} from '../../../../../../src/application/ports/persistence/unit-of-work.js';
import {
  DomainRuleViolationException,
  ResourceNotFoundException,
} from '../../../../../../src/application/shared/exceptions/index.js';
import type {ControlLinkDeletionService} from '../../../../../../src/application/usecase-designer/control-links/delete/control-link-deletion.service.js';
import type {DataLinkDeletionService} from '../../../../../../src/application/usecase-designer/data-links/delete/data-link-deletion.service.js';
import type {DeleteSpfModuleResult} from '../../../../../../src/application/usecase-designer/spf-module/dto/delete-spf-module-result.schema.js';
import type {SubgraphDeletionService} from '../../../../../../src/application/usecase-designer/subgraph/delete/subgraph-deletion.service.js';
import type {SubsystemDeletionService} from '../../../../../../src/application/usecase-designer/subsystem/delete/subsystem-deletion.service.js';
import {DeleteUsecasesCommand} from '../../../../../../src/application/usecase-designer/usecase/delete/delete-usecases.command.js';
import {DeleteUsecasesHandler} from '../../../../../../src/application/usecase-designer/usecase/delete/delete-usecases.handler.js';
import type {DeleteUsecasesConfirmationDetails} from '../../../../../../src/application/usecase-designer/usecase/dto/delete-usecases.schema.js';
import {ENTITY_TYPE} from '../../../../../../src/shared/entity-type.js';
import {ISSUE_CODE} from '../../../../../../src/shared/issues/operational-codes.js';
import {IssueSeverity} from '../../../../../../src/shared/issues/severity.js';
import {batchOf, createMockLogger} from '../../../../../helpers/index.js';
import {NO_IDENTITY_READS} from '../../../../../helpers/identity-reads.js';

const FILE_ID = 7;
const GROUP_ID = 'group-1';
const ORPHAN_SUBSYSTEM = 500;

const ids = (...systemIds: number[]) =>
  systemIds.map(systemId => ({systemId: String(systemId)}));

const usecase = (
  systemId: number,
  subgraphSystemIds: number[],
  pairs: Array<[number, number]> = [],
) => ({
  systemId,
  subgraphSystemIds,
  subgraphPairs: pairs.map(
    ([sourceSubgraphSystemId, destSubgraphSystemId]) => ({
      sourceSubgraphSystemId,
      destSubgraphSystemId,
    }),
  ),
});

/**
 * Use case 10 has subgraphs 1 to 4 and the pair 2 → 3; use cases 20 and 21
 * keep subgraphs 2 and 3. So deleting use case 10 deletes subgraphs 1 and 4,
 * and data link 101 (2 → 3), which only its pair covers. Data link 100
 * (1 → 2) goes with subgraph 1's module.
 */
const USECASES = [
  usecase(10, [1, 2, 3, 4], [[2, 3]]),
  usecase(20, [2]),
  usecase(21, [3]),
];

/** The Delete Module result of subgraph `n`'s only module, `n * 10 + 1`. */
const moduleDeleteOf = (subgraphSystemId: number): DeleteSpfModuleResult => ({
  deleted: {
    spfModules: ids(subgraphSystemId * 10 + 1),
    subgraphs: ids(subgraphSystemId),
    containers: ids(subgraphSystemId + 200),
    dataLinks: subgraphSystemId === 1 ? ids(100) : [],
    controlLinks: [],
  },
  updated: {containers: [], usecases: []},
});

function createFixture(options: {importedSubgraphSystemIds?: number[]} = {}) {
  const imported = new Set(options.importedSubgraphSystemIds ?? []);
  let inTransaction = false;

  const usecaseRepository = {
    ...NO_IDENTITY_READS,
    findUseCases: jest.fn(
      (_fileSystemId: number, systemIds: readonly number[]) =>
        Promise.resolve(
          batchOf(
            ENTITY_TYPE.UseCase,
            USECASES.filter(item => systemIds.includes(item.systemId)),
            systemIds
              .filter(id => !USECASES.some(item => item.systemId === id))
              .map(systemId => ({systemId, reason: 'NOT_FOUND' as const})),
          ),
        ),
    ),
    findAllUseCases: jest.fn(() => Promise.resolve(USECASES)),
    deleteUsecaseAggregates: jest.fn(() => Promise.resolve()),
  };
  const subgraphRepository = {
    ...NO_IDENTITY_READS,
    findSubgraphAggregates: jest.fn(
      (_fileSystemId: number, systemIds: readonly number[]) =>
        Promise.resolve(
          batchOf(
            ENTITY_TYPE.Subgraph,
            systemIds.map(systemId => ({
              systemId,
              isImported: imported.has(systemId),
            })),
          ),
        ),
    ),
  };
  const dataLinkRepository = {
    findIntraUcLinks: jest.fn(() =>
      Promise.resolve([
        {systemId: 100, sourceSubgraphSystemId: 1, destSubgraphSystemId: 2},
        {systemId: 101, sourceSubgraphSystemId: 2, destSubgraphSystemId: 3},
      ]),
    ),
  };
  const controlLinkRepository = {
    findIntraUcLinks: jest.fn(() => Promise.resolve([])),
  };
  const subsystemRepository = {
    findOrphanSubsystemSystemIds: jest.fn(() =>
      Promise.resolve([ORPHAN_SUBSYSTEM]),
    ),
    hasSubsystems: jest.fn(() => Promise.resolve(false)),
  };
  const uow = {
    startTransaction: jest.fn(() => {
      inTransaction = true;
      return Promise.resolve();
    }),
    commit: jest.fn(() => {
      inTransaction = false;
      return Promise.resolve();
    }),
    rollback: jest.fn(() => {
      inTransaction = false;
      return Promise.resolve();
    }),
    isInTransaction: () => inTransaction,
    getWriteContext: () => ({
      session: {fileSystemId: FILE_ID},
      groupId: GROUP_ID,
    }),
    getUsecaseRepository: () => usecaseRepository,
    getSubgraphRepository: () => subgraphRepository,
    getDataLinkRepository: () => dataLinkRepository,
    getControlLinkRepository: () => controlLinkRepository,
    getSubsystemRepository: () => subsystemRepository,
  } as unknown as UnitOfWork;

  const subgraphDeletion = {
    deleteSubgraphs: jest.fn((subgraphSystemIds: readonly number[]) =>
      Promise.resolve({
        moduleResults: subgraphSystemIds.map(moduleDeleteOf),
        emptySubgraphSystemIds: [],
      }),
    ),
  };
  const subsystemDeletion = {
    findAndDeleteEmptiedSubsystems: jest.fn(() =>
      Promise.resolve({subsystems: [], dataLinks: [], controlLinks: []}),
    ),
  };
  const dataLinkDeletion = {
    deleteBySystemId: jest.fn((systemId: number) =>
      Promise.resolve({
        deleted: {dataLinks: ids(systemId), subsystemDataLinks: []},
      }),
    ),
  };
  const controlLinkDeletion = {
    deleteBySystemId: jest.fn(() => Promise.resolve(null)),
  };
  const logger = createMockLogger();

  return {
    handler: new DeleteUsecasesHandler(
      uow,
      logger,
      subgraphDeletion as unknown as SubgraphDeletionService,
      subsystemDeletion as unknown as SubsystemDeletionService,
      dataLinkDeletion as unknown as DataLinkDeletionService,
      controlLinkDeletion as unknown as ControlLinkDeletionService,
    ),
    uow: uow as unknown as {
      commit: jest.Mock;
      rollback: jest.Mock;
    },
    usecaseRepository,
    subsystemRepository,
    subgraphDeletion,
    subsystemDeletion,
    dataLinkDeletion,
    controlLinkDeletion,
    logger,
  };
}

const eventNames = (calls: unknown[][]) =>
  calls.map(([data]) => (data as {eventName: string}).eventName);

describe('DeleteUsecasesHandler', () => {
  it('deletes the use cases with the links, subgraphs and subsystems only they use, and commits', async () => {
    const fixture = createFixture();

    const result = await fixture.handler.handle(
      new DeleteUsecasesCommand([10]),
    );

    expect(
      fixture.usecaseRepository.deleteUsecaseAggregates,
    ).toHaveBeenCalledWith([10], FILE_ID);
    expect(fixture.dataLinkDeletion.deleteBySystemId.mock.calls).toEqual([
      [101, FILE_ID],
    ]);
    expect(fixture.controlLinkDeletion.deleteBySystemId).not.toHaveBeenCalled();
    expect(fixture.subgraphDeletion.deleteSubgraphs).toHaveBeenCalledWith(
      [1, 4],
      FILE_ID,
      new Set(),
    );
    expect(
      fixture.subsystemDeletion.findAndDeleteEmptiedSubsystems,
    ).toHaveBeenCalledWith(new Set([ORPHAN_SUBSYSTEM]), FILE_ID);
    // The subsystems that were already empty, and whether the file has
    // subsystems, are read before the first write.
    const firstWrite =
      fixture.usecaseRepository.deleteUsecaseAggregates.mock
        .invocationCallOrder[0];
    expect(
      fixture.subsystemRepository.findOrphanSubsystemSystemIds.mock
        .invocationCallOrder[0],
    ).toBeLessThan(firstWrite);
    expect(
      fixture.subsystemRepository.hasSubsystems.mock.invocationCallOrder[0],
    ).toBeLessThan(firstWrite);

    expect(result).toEqual({
      groupId: GROUP_ID,
      response: {
        deleted: {
          usecases: ids(10),
          spfModules: ids(11, 41),
          subgraphs: ids(1, 4),
          containers: ids(201, 204),
          dataLinks: ids(100, 101),
          controlLinks: [],
        },
        updated: {containers: []},
      },
    });
    expect(fixture.uow.commit).toHaveBeenCalledTimes(1);
    expect(fixture.uow.rollback).not.toHaveBeenCalled();
    expect(eventNames(fixture.logger.logInfo.mock.calls)).toEqual([
      'usecase.delete.committed',
    ]);
  });

  it('deletes each use case once when the request repeats an ID', async () => {
    const fixture = createFixture();

    await fixture.handler.handle(new DeleteUsecasesCommand([10, 10]));

    expect(fixture.usecaseRepository.findUseCases).toHaveBeenCalledWith(
      FILE_ID,
      [10],
    );
    expect(
      fixture.usecaseRepository.deleteUsecaseAggregates,
    ).toHaveBeenCalledWith([10], FILE_ID);
  });

  it('returns 404 with one ENTITY_NOT_FOUND issue per missing use case, and writes nothing', async () => {
    const fixture = createFixture();

    const error = await fixture.handler
      .handle(new DeleteUsecasesCommand([10, 98, 99]))
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ResourceNotFoundException);
    expect(
      (error as ResourceNotFoundException).issues?.map(issue => ({
        code: issue.code,
        systemId: issue.impactedEntity?.systemId,
      })),
    ).toEqual([
      {code: ISSUE_CODE.ENTITY_NOT_FOUND, systemId: 98},
      {code: ISSUE_CODE.ENTITY_NOT_FOUND, systemId: 99},
    ]);
    expect(
      fixture.usecaseRepository.deleteUsecaseAggregates,
    ).not.toHaveBeenCalled();
    expect(fixture.dataLinkDeletion.deleteBySystemId).not.toHaveBeenCalled();
    expect(fixture.subgraphDeletion.deleteSubgraphs).not.toHaveBeenCalled();
    expect(
      fixture.subsystemDeletion.findAndDeleteEmptiedSubsystems,
    ).not.toHaveBeenCalled();
    expect(fixture.uow.rollback).toHaveBeenCalledTimes(1);
    expect(fixture.uow.commit).not.toHaveBeenCalled();
    expect(eventNames(fixture.logger.logError.mock.calls)).toEqual([
      'usecase.delete.failed',
    ]);
  });

  it('removes the confirmed imported subgraphs whole and ignores confirmed IDs the request does not remove', async () => {
    const fixture = createFixture({importedSubgraphSystemIds: [1, 4]});

    await fixture.handler.handle(new DeleteUsecasesCommand([10], [1, 4, 99]));

    expect(fixture.subgraphDeletion.deleteSubgraphs).toHaveBeenCalledWith(
      [1, 4],
      FILE_ID,
      new Set([1, 4]),
    );
    expect(fixture.uow.commit).toHaveBeenCalledTimes(1);
  });

  it('rolls back with 422 when an imported subgraph is not confirmed, with what to confirm and what the confirmed request deletes', async () => {
    const confirmed = await createFixture({
      importedSubgraphSystemIds: [1, 4],
    }).handler.handle(new DeleteUsecasesCommand([10], [1, 4]));
    const fixture = createFixture({importedSubgraphSystemIds: [1, 4]});

    const error = await fixture.handler
      .handle(new DeleteUsecasesCommand([10], [4]))
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(DomainRuleViolationException);
    const violation = error as DomainRuleViolationException;
    expect(violation.issues).toEqual([
      expect.objectContaining({
        code: ISSUE_CODE.UC_IMPORTED_SUBGRAPH_REMOVAL_UNCONFIRMED,
        severity: IssueSeverity.Error,
        impactedEntity: expect.objectContaining({
          entityType: ENTITY_TYPE.Subgraph,
          systemId: 1,
        }),
        impactedUsecases: [
          expect.objectContaining({
            entityType: ENTITY_TYPE.UseCase,
            systemId: 10,
          }),
        ],
      }),
    ]);
    const details = violation.details as DeleteUsecasesConfirmationDetails;
    expect(details.requiredConfirmations).toEqual({
      confirmedImportedSubgraphSystemIds: ['1', '4'],
    });
    expect(details.wouldDelete).toEqual(confirmed.response);
    // The whole delete ran, which is what makes `wouldDelete` complete.
    expect(fixture.subgraphDeletion.deleteSubgraphs).toHaveBeenCalledWith(
      [1, 4],
      FILE_ID,
      new Set([1, 4]),
    );
    expect(fixture.uow.rollback).toHaveBeenCalledTimes(1);
    expect(fixture.uow.commit).not.toHaveBeenCalled();
    expect(eventNames(fixture.logger.logInfo.mock.calls)).toEqual([
      'usecase.delete.confirmation_required',
    ]);
    expect(fixture.logger.logError).not.toHaveBeenCalled();
  });
});

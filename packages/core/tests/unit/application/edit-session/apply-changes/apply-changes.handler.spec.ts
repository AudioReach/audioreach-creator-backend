/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {describe, expect, it, jest} from '@jest/globals';
import type {IdGenerationPort} from '../../../../../src/application/ports/id-generation/id-generation.port.js';
import type {UnitOfWork} from '../../../../../src/application/ports/persistence/unit-of-work.js';
import {
  Result,
  RESULT_KIND,
} from '../../../../../src/application/shared/result/result.js';
import {CommitValidationFailedException} from '../../../../../src/application/shared/exceptions/commit-validation-failed.exception.js';
import type {IssueFact} from '../../../../../src/domain/issues/issue-fact.js';
import {IssueSeverity} from '../../../../../src/shared/issues/severity.js';
import {ISSUE_CODE} from '../../../../../src/shared/issues/operational-codes.js';
import {ApplyChangesCommand} from '../../../../../src/application/edit-session/apply-changes/apply-changes.command.js';
import {ApplyChangesHandler} from '../../../../../src/application/edit-session/apply-changes/apply-changes.handler.js';
import type {CommitValidationService} from '../../../../../src/application/edit-session/apply-changes/commit-validation/commit-validation.service.js';
import type {UsecaseCorrection} from '../../../../../src/application/edit-session/apply-changes/commit-validation/commit-validation.types.js';
import type {SgkvMaterializationService} from '../../../../../src/application/edit-session/apply-changes/commit-validation/sgkv-materialization.service.js';
import type {SubsystemLinkResolutionService} from '../../../../../src/application/usecase-designer/use-case-creator/services/subsystem-link-resolution.service.js';
import {SOURCE} from '../../../../../src/application/shared/change-vocabulary.js';
import {USECASE_TYPE} from '../../../../../src/domain/entities/usecase-data/usecase/usecase-type.js';

const blockingFact: IssueFact = {
  code: ISSUE_CODE.ROUTING_ISLAND_DETECTED,
  severity: IssueSeverity.Error,
  impactedEntity: {
    entityType: 'Subgraph',
    systemId: 5,
    identity: {name: 'Mic in', naturalId: 5},
  },
};

const projection = {
  fileSystemId: 7,
  stagedSgkvAssignments: [{subgraphSystemId: 5, valueDefinitionSystemIds: [9]}],
  stagedDeletions: {
    subgraphSystemIds: [6],
    dataLinkSystemIds: [],
    controlLinkSystemIds: [],
  },
};

function setup(corrections: readonly UsecaseCorrection[] = []) {
  const calls: string[] = [];
  const track =
    <T>(name: string, value: T) =>
    async () => {
      calls.push(name);
      return value;
    };
  const usecases = {
    reverseSgPairDirection: jest.fn(track('reverse', undefined)),
    changeType: jest.fn(track('changeType', undefined)),
  };
  let open = false;
  const uow = {
    startTransaction: jest.fn(async () => {
      open = true;
      calls.push('start');
    }),
    applyChanges: jest.fn(track('apply', true)),
    commit: jest.fn(async () => {
      open = false;
      calls.push('commit');
    }),
    rollback: jest.fn(async () => {
      open = false;
      calls.push('rollback');
    }),
    isInTransaction: jest.fn(() => open),
    applyCachedActions: jest.fn(track('flush', undefined)),
    getWriteContext: () => ({session: {fileSystemId: 7}}),
    getCommitProjectionQuery: () => ({load: track('load', projection)}),
    getUsecaseRepository: () => usecases,
  } as unknown as jest.Mocked<UnitOfWork>;
  const resolver = {
    resolveAllChains: jest.fn(track('resolve', Result.ok(undefined))),
  };
  const validator = {
    validate: jest.fn(() => {
      calls.push('validate');
      return Result.ok({usecaseCorrections: corrections});
    }),
  };
  const materializer = {
    materialize: jest.fn(track('materialize', {created: 1, reused: 0})),
  };
  const idGeneration = {} as IdGenerationPort;
  const handler = new ApplyChangesHandler(
    uow,
    idGeneration,
    undefined,
    resolver as unknown as SubsystemLinkResolutionService,
    validator as unknown as CommitValidationService,
    materializer as unknown as SgkvMaterializationService,
  );
  return {calls, uow, usecases, resolver, validator, materializer, handler};
}

const run = (handler: ApplyChangesHandler) =>
  handler.handle(new ApplyChangesCommand('1'));

describe('ApplyChangesHandler', () => {
  it('resolves, validates, stages the SGKVs and applies inside one transaction', async () => {
    const {calls, materializer, handler} = setup();

    const result = await run(handler);

    expect(calls).toEqual([
      'start',
      'resolve',
      'load',
      'validate',
      'materialize',
      'apply',
      'commit',
    ]);
    expect(materializer.materialize).toHaveBeenCalledWith(
      expect.anything(),
      7,
      projection.stagedSgkvAssignments,
      [6],
    );
    expect(result).toEqual({kind: RESULT_KIND.Ok, data: {}});
  });

  it('stages the ISLAND corrections as manual edits before applying', async () => {
    const {calls, usecases, handler} = setup([
      {
        usecaseSystemId: 30,
        pairCorrections: [
          {
            usecaseSystemId: 30,
            removePair: {sourceSubgraphSystemId: 2, destSubgraphSystemId: 1},
            addPair: {sourceSubgraphSystemId: 1, destSubgraphSystemId: 2},
          },
        ],
        newType: USECASE_TYPE.Linked,
      },
    ]);

    await run(handler);

    expect(usecases.reverseSgPairDirection).toHaveBeenCalledWith(30, 2, 1, {
      source: SOURCE.Manual,
    });
    expect(usecases.changeType).toHaveBeenCalledWith(30, USECASE_TYPE.Linked, {
      source: SOURCE.Manual,
    });
    expect(calls.indexOf('changeType')).toBeLessThan(calls.indexOf('apply'));
  });

  it('blocks the commit with every rendered issue when a check fails', async () => {
    const {uow, validator, materializer, handler} = setup();
    validator.validate.mockReturnValue(Result.fail(blockingFact));

    const error = await run(handler).catch((thrown: unknown) => thrown);

    expect(error).toBeInstanceOf(CommitValidationFailedException);
    expect((error as CommitValidationFailedException).issues).toEqual([
      expect.objectContaining({code: ISSUE_CODE.ROUTING_ISLAND_DETECTED}),
    ]);
    expect(uow.applyChanges).not.toHaveBeenCalled();
    expect(materializer.materialize).not.toHaveBeenCalled();
    expect(uow.rollback).toHaveBeenCalledTimes(1);
    expect(uow.commit).not.toHaveBeenCalled();
  });

  it('blocks the commit before validation when a subsystem chain cannot be resolved', async () => {
    const {uow, resolver, validator, handler} = setup();
    resolver.resolveAllChains.mockResolvedValue(Result.fail(blockingFact));

    await expect(run(handler)).rejects.toBeInstanceOf(
      CommitValidationFailedException,
    );
    expect(validator.validate).not.toHaveBeenCalled();
    expect(uow.rollback).toHaveBeenCalledTimes(1);
  });

  it('rolls back without applying when SGKV staging fails', async () => {
    const {uow, materializer, handler} = setup();
    materializer.materialize.mockRejectedValue(new Error('stage failed'));

    await expect(run(handler)).rejects.toThrow('stage failed');
    expect(uow.applyChanges).not.toHaveBeenCalled();
    expect(uow.rollback).toHaveBeenCalledTimes(1);
    expect(uow.commit).not.toHaveBeenCalled();
  });

  it('returns a warning Result when applyChanges reports nothing staged', async () => {
    const {uow, handler} = setup();
    uow.applyChanges.mockResolvedValue(false);

    const result = await run(handler);

    expect(uow.commit).toHaveBeenCalledTimes(1);
    expect(result.kind).toBe(RESULT_KIND.Ok);
    if (result.kind === RESULT_KIND.Ok) {
      expect(result.issues).toHaveLength(1);
      expect(result.issues![0].code).toBe(ISSUE_CODE.NO_STAGED_CHANGES);
      expect(result.issues![0].severity).toBe(IssueSeverity.Warning);
    }
  });

  it('requires a session and accepts every active mode', () => {
    expect(ApplyChangesCommand.requiresSession).toBe(true);
    expect(ApplyChangesCommand.allowedModes).toEqual([]);
  });
});

/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */
import {describe, it, expect, jest} from '@jest/globals';
import type {UnitOfWork, ModuleRepository} from '@arc/core';
import {ResourceNotFoundException} from '../../../../../../src/application/shared/exceptions/index.js';
import {RemoveTkvParametersHandler} from '../../../../../../src/application/usecase-designer/spf-module/remove-tkv-parameters/remove-tkv-parameters.handler.js';
import {RemoveTkvParametersCommand} from '../../../../../../src/application/usecase-designer/spf-module/remove-tkv-parameters/remove-tkv-parameters.command.js';

const MODULE_ID = 1;
const FILE_ID = 10;
const TKV_ID = 80;
const PARAM_ID = 200;
const PAYLOAD_ID = 999;

function makeModuleRepo(
  overrides: Partial<ModuleRepository> = {},
): jest.Mocked<ModuleRepository> {
  return {
    findModuleById: jest.fn().mockResolvedValue({
      systemId: MODULE_ID,
      definitionSystemId: 5,
      subgraphSystemId: 3,
      containerSystemId: 4,
    }),
    getTkvBySystemId: jest.fn().mockResolvedValue({
      systemId: TKV_ID,
      moduleTagIdMapSystemId: 50,
      valueDefinitionSystemIds: [],
    }),
    getTkvPayloadEntries: jest.fn().mockResolvedValue([PARAM_ID]),
    deleteParameterFromTkv: jest.fn().mockResolvedValue(undefined),
    deleteTkv: jest.fn().mockResolvedValue(undefined),
    findModuleForPatch: jest.fn(),
    renameModule: jest.fn(),
    changeContainer: jest.fn(),
    addDataPort: jest.fn(),
    deleteDataPort: jest.fn(),
    addControlPort: jest.fn(),
    deleteControlPort: jest.fn(),
    createModule: jest.fn(),
    ckvExists: jest.fn(),
    createCkv: jest.fn(),
    ...overrides,
  } as unknown as jest.Mocked<ModuleRepository>;
}

function makeUow(
  moduleRepo: jest.Mocked<ModuleRepository>,
): jest.Mocked<UnitOfWork> {
  return {
    getWriteContext: jest.fn().mockReturnValue({
      session: {sessionId: 7, fileSystemId: FILE_ID},
      groupId: 'grp',
    }),
    getModuleRepository: jest.fn().mockReturnValue(moduleRepo),
    getModuleDefinitionRepository: jest.fn().mockReturnValue({}),
    startTransaction: jest.fn().mockResolvedValue(undefined),
    commit: jest.fn().mockResolvedValue(undefined),
    rollback: jest.fn().mockResolvedValue(undefined),
    isInTransaction: jest.fn().mockReturnValue(false),
  } as unknown as jest.Mocked<UnitOfWork>;
}

describe('RemoveTkvParametersHandler', () => {
  it('throws ResourceNotFoundException when SpfModule not found', async () => {
    const moduleRepo = makeModuleRepo({
      findModuleById: jest.fn().mockResolvedValue(null),
    });
    await expect(
      new RemoveTkvParametersHandler(makeUow(moduleRepo)).handle(
        new RemoveTkvParametersCommand(String(MODULE_ID), [
          {tkvSystemId: String(TKV_ID), parameterSystemIds: [String(PARAM_ID)]},
        ]),
      ),
    ).rejects.toThrow(ResourceNotFoundException);
  });

  it('calls removeParameterFromTkv for matching payload', async () => {
    const moduleRepo = makeModuleRepo();
    await new RemoveTkvParametersHandler(makeUow(moduleRepo)).handle(
      new RemoveTkvParametersCommand(String(MODULE_ID), [
        {tkvSystemId: String(TKV_ID), parameterSystemIds: [String(PARAM_ID)]},
      ]),
    );
    expect(moduleRepo.deleteParameterFromTkv).toHaveBeenCalledWith(
      PARAM_ID,
      TKV_ID,
      50,
    );
  });

  it('collects per-item error for TKV not found', async () => {
    const moduleRepo = makeModuleRepo({
      getTkvBySystemId: jest.fn().mockResolvedValue(null),
    });
    const result = await new RemoveTkvParametersHandler(
      makeUow(moduleRepo),
    ).handle(
      new RemoveTkvParametersCommand(String(MODULE_ID), [
        {tkvSystemId: String(TKV_ID), parameterSystemIds: [String(PARAM_ID)]},
      ]),
    );
    expect(moduleRepo.deleteParameterFromTkv).not.toHaveBeenCalled();
    expect(result.issues).toHaveLength(1);
  });

  const update = (ids: number[]) =>
    new RemoveTkvParametersCommand(String(MODULE_ID), [
      {tkvSystemId: String(TKV_ID), parameterSystemIds: ids.map(String)},
    ]);

  it('deletes a TKV left with no parameters and reports it (REQ-POL-TKV-03/04)', async () => {
    const moduleRepo = makeModuleRepo({
      getTkvPayloadEntries: jest
        .fn()
        .mockResolvedValueOnce([PARAM_ID])
        .mockResolvedValueOnce([]),
    });
    const result = await new RemoveTkvParametersHandler(
      makeUow(moduleRepo),
    ).handle(update([PARAM_ID]));

    expect(moduleRepo.deleteTkv).toHaveBeenCalledWith(TKV_ID, 50);
    expect(result.data.removedTkvSystemIds).toEqual([TKV_ID]);
    expect(result.data.updates).toEqual([
      {tkvSystemId: TKV_ID, removedParameterSystemIds: [PARAM_ID]},
    ]);
  });

  it('keeps a TKV that still has parameters', async () => {
    const moduleRepo = makeModuleRepo({
      getTkvPayloadEntries: jest
        .fn()
        .mockResolvedValueOnce([PARAM_ID, 201])
        .mockResolvedValueOnce([201]),
    });
    const result = await new RemoveTkvParametersHandler(
      makeUow(moduleRepo),
    ).handle(update([PARAM_ID]));

    expect(moduleRepo.deleteTkv).not.toHaveBeenCalled();
    expect(result.data.removedTkvSystemIds).toEqual([]);
  });

  it('does not delete a TKV when no requested parameter was on it', async () => {
    const moduleRepo = makeModuleRepo({
      getTkvPayloadEntries: jest.fn().mockResolvedValue([]),
    });
    const result = await new RemoveTkvParametersHandler(
      makeUow(moduleRepo),
    ).handle(update([PARAM_ID]));

    expect(moduleRepo.deleteParameterFromTkv).not.toHaveBeenCalled();
    expect(moduleRepo.deleteTkv).not.toHaveBeenCalled();
    expect(result.data.removedTkvSystemIds).toEqual([]);
  });
});

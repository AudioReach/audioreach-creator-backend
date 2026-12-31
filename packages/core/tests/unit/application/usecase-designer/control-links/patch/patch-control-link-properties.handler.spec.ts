/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {describe, expect, it, jest} from '@jest/globals';
import {PatchControlLinkPropertiesHandler} from '../../../../../../src/application/usecase-designer/control-links/patch/patch-control-link-properties.handler.js';
import {PatchControlLinkPropertiesCommand} from '../../../../../../src/application/usecase-designer/control-links/patch/patch-control-link-properties.command.js';
import {ControlLink} from '../../../../../../src/domain/entities/usecase-data/links/control-link.js';
import {CONTROL_LINK_TYPE} from '../../../../../../src/domain/entities/usecase-data/links/control-link-type.js';
import {ENTITY_TYPE} from '../../../../../../src/shared/entity-type.js';
import {batchOf} from '../../../../../helpers/batch-read.js';
import type {UnitOfWork} from '../../../../../../src/application/ports/persistence/unit-of-work.js';

describe('PatchControlLinkPropertiesHandler', () => {
  it('updates only the requested canonical link heap ID', async () => {
    const target = new ControlLink(
      1,
      10,
      11,
      12,
      101,
      102,
      1,
      CONTROL_LINK_TYPE.Normal,
      1,
      1,
    );
    const connected = new ControlLink(
      2,
      10,
      12,
      13,
      102,
      103,
      1,
      CONTROL_LINK_TYPE.Normal,
      1,
      1,
    );
    const repo = {
      findControlLinks: jest
        .fn()
        .mockImplementation((_fileSystemId: number, ids: number[]) =>
          Promise.resolve(
            batchOf(
              ENTITY_TYPE.ControlLink,
              ids.map(id => (id === 1 ? target : connected)),
            ),
          ),
        ),
      findLinkIdsByPorts: jest
        .fn()
        .mockResolvedValue([{linkSystemId: 2, portSystemId: 102}]),
      updateHeapId: jest.fn().mockResolvedValue(undefined),
    };
    const uow = {
      startTransaction: jest.fn().mockResolvedValue(undefined),
      applyCachedActions: jest.fn().mockResolvedValue(undefined),
      commit: jest.fn().mockResolvedValue(undefined),
      rollback: jest.fn().mockResolvedValue(undefined),
      isInTransaction: jest.fn().mockReturnValue(true),
      getWriteContext: jest.fn().mockReturnValue({
        session: {fileSystemId: 10},
      }),
      getControlLinkRepository: jest.fn().mockReturnValue(repo),
    } as unknown as UnitOfWork;
    const handler = new PatchControlLinkPropertiesHandler(
      uow,
      {getNextId: jest.fn()} as never,
      {} as never,
    );

    const result = await handler.handle(
      new PatchControlLinkPropertiesCommand(1, undefined, 5),
    );

    expect(repo.updateHeapId).toHaveBeenCalledWith(1, 5);
    expect(repo.updateHeapId).toHaveBeenCalledTimes(1);
    expect(result).toEqual([expect.objectContaining({systemId: '1'})]);
  });

  describe('allocatedIntents across the connected graph', () => {
    // L1: M1P1(101) – M2P2(102); L2: M1P1(101) – M3P3(103).
    // M3's definition supports intent 8 only; M1/M2 support 7 and 8.
    // An unrelated segment M4P4(104) – M5P5(105) has M5 supporting 8 only.
    const portOf: Record<number, number> = {
      11: 101,
      12: 102,
      13: 103,
      14: 104,
      15: 105,
    };
    const l1 = new ControlLink(
      1,
      10,
      11,
      12,
      101,
      102,
      1,
      CONTROL_LINK_TYPE.Normal,
      1,
      1,
    );
    const l2 = new ControlLink(
      2,
      10,
      11,
      13,
      101,
      103,
      1,
      CONTROL_LINK_TYPE.Normal,
      1,
      1,
    );
    const linksById = new Map([
      [1, l1],
      [2, l2],
    ]);

    function setup() {
      let nextId = 1000;
      const repo = {
        findControlLinks: jest
          .fn()
          .mockImplementation((_fileSystemId: number, ids: number[]) =>
            Promise.resolve(
              batchOf(
                ENTITY_TYPE.ControlLink,
                ids.flatMap(id => linksById.get(id) ?? []),
              ),
            ),
          ),
        findLinkIdsByPorts: jest
          .fn()
          .mockImplementation((_fileSystemId: number, ports: number[]) =>
            Promise.resolve(
              [...linksById.values()]
                .filter(
                  link =>
                    ports.includes(link.nodeAPortSystemId) ||
                    ports.includes(link.nodeBPortSystemId),
                )
                .map(link => ({linkSystemId: link.systemId})),
            ),
          ),
        getAllLinks: jest.fn().mockResolvedValue({
          controlLinks: [l1, l2],
          unresolvedSubsystemControlLinks: [
            {
              systemId: 900,
              controlLinkSystemId: null,
              peerNodeASystemId: 14,
              peerNodeBSystemId: 15,
              nodeAPortSystemId: 104,
              nodeBPortSystemId: 105,
            },
          ],
        }),
        findAllocatedIntents: jest
          .fn()
          .mockResolvedValue([{intentSystemId: 7}, {intentSystemId: 8}]),
        updateIntents: jest.fn().mockResolvedValue(undefined),
      };
      const uow = {
        startTransaction: jest.fn().mockResolvedValue(undefined),
        applyCachedActions: jest.fn().mockResolvedValue(undefined),
        commit: jest.fn().mockResolvedValue(undefined),
        rollback: jest.fn().mockResolvedValue(undefined),
        isInTransaction: jest.fn().mockReturnValue(true),
        getWriteContext: jest.fn().mockReturnValue({
          session: {fileSystemId: 10},
        }),
        getControlLinkRepository: jest.fn().mockReturnValue(repo),
        getModuleRepository: jest.fn().mockReturnValue({
          findModuleById: jest.fn().mockImplementation((id: number) =>
            Promise.resolve({
              definitionSystemId: id === 13 || id === 15 ? 902 : 901,
              controlPorts: [{systemId: portOf[id], naturalId: 1}],
            }),
          ),
        }),
        getModuleDefinitionRepository: jest.fn().mockReturnValue({
          findBySystemId: jest.fn().mockImplementation((id: number) =>
            Promise.resolve({
              staticControlPorts: [
                {
                  naturalId: 1,
                  staticIntents:
                    id === 902
                      ? [{naturalId: 8}]
                      : [{naturalId: 7}, {naturalId: 8}],
                },
              ],
              dynamicIntents: [],
            }),
          ),
        }),
      } as unknown as UnitOfWork;
      const handler = new PatchControlLinkPropertiesHandler(uow, {
        getNextId: jest
          .fn()
          .mockImplementation(() => Promise.resolve(nextId++)),
      } as never);
      return {repo, uow, handler};
    }

    const intents = (...ids: number[]) =>
      ids.map(id => ({id, name: `intent-${id}`}));

    it('rejects intents a module on another path from the port does not support, and writes nothing', async () => {
      const {repo, uow, handler} = setup();

      await expect(
        handler.handle(new PatchControlLinkPropertiesCommand(1, intents(7, 8))),
      ).rejects.toThrow('does not support every requested control intent');

      expect(repo.updateIntents).not.toHaveBeenCalled();
      expect(uow.rollback).toHaveBeenCalledTimes(1);
      expect(uow.commit).not.toHaveBeenCalled();
    });

    it('sets the new intents on every reached port and returns every connected link', async () => {
      const {repo, handler} = setup();

      const result = await handler.handle(
        new PatchControlLinkPropertiesCommand(1, intents(8)),
      );

      const writtenPorts = (repo.updateIntents as jest.Mock).mock.calls.map(
        call => call[0],
      );
      expect(new Set(writtenPorts)).toEqual(new Set([101, 102, 103]));
      for (const call of (repo.updateIntents as jest.Mock).mock.calls) {
        expect(call[1]).toEqual([expect.objectContaining({intentId: 8})]);
        expect(call[2]).toEqual([7, 8]);
      }
      expect(result.map(link => link.systemId).sort()).toEqual(['1', '2']);
    });

    it('ignores modules on unrelated paths when validating', async () => {
      const {repo, handler} = setup();
      linksById.delete(2);
      try {
        // M1P1–M2P2 alone supports {7, 8}; M5 on the unrelated segment must
        // not be checked.
        await handler.handle(
          new PatchControlLinkPropertiesCommand(1, intents(7, 8)),
        );
      } finally {
        linksById.set(2, l2);
      }

      const writtenPorts = (repo.updateIntents as jest.Mock).mock.calls.map(
        call => call[0],
      );
      expect(new Set(writtenPorts)).toEqual(new Set([101, 102]));
    });
  });
});

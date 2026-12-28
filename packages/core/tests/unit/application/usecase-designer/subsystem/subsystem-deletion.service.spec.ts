/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {describe, expect, it, jest} from '@jest/globals';
import {NodeType} from '@arc/core';
import type {UnitOfWork} from '../../../../../src/application/ports/persistence/unit-of-work.js';
import {SubsystemDeletionService} from '../../../../../src/application/usecase-designer/subsystem/delete/subsystem-deletion.service.js';

const FILE_ID = 7;
const MODULE = 1;

type SubsystemSeed = {
  systemId: number;
  parentSystemId: number | null;
  moduleSystemIds?: number[];
};

const dataSegment = (
  systemId: number,
  sourceNodeSystemId: number,
  destinationNodeSystemId: number,
) => ({
  systemId,
  sourceNodeSystemId,
  destinationNodeSystemId,
  sourcePortSystemId: systemId * 10,
  destinationPortSystemId: systemId * 10 + 1,
  dataLinkSystemId: null,
  fileSystemId: FILE_ID,
});

const controlSegment = (
  systemId: number,
  peerNodeASystemId: number,
  peerNodeBSystemId: number,
) => ({
  systemId,
  peerNodeASystemId,
  peerNodeBSystemId,
  nodeAPortSystemId: systemId * 10,
  nodeBPortSystemId: systemId * 10 + 1,
  controlLinkSystemId: null,
  fileSystemId: FILE_ID,
  version: 1,
});

/**
 * Repositories that keep state: a deleted subsystem or segment disappears
 * from later reads, as it does from the effective state of a session.
 */
function createFixture(options: {
  subsystems: SubsystemSeed[];
  orphansNow: number[];
  dataSegments?: ReturnType<typeof dataSegment>[];
  controlSegments?: ReturnType<typeof controlSegment>[];
}) {
  const subsystems = new Map(
    options.subsystems.map(seed => [seed.systemId, seed]),
  );
  let dataSegments = [...(options.dataSegments ?? [])];
  let controlSegments = [...(options.controlSegments ?? [])];

  const subsystemRepository = {
    findOrphanSubsystemSystemIds: jest
      .fn()
      .mockResolvedValue(options.orphansNow),
    getSubsystems: jest.fn(() =>
      Promise.resolve(
        [...subsystems.values()].map(seed => ({
          systemId: seed.systemId,
          naturalId: seed.systemId,
          name: `ss-${seed.systemId}`,
          parentSystemId: seed.parentSystemId,
          moduleSystemIds: seed.moduleSystemIds ?? [],
          subsystemSystemIds: [...subsystems.values()]
            .filter(child => child.parentSystemId === seed.systemId)
            .map(child => child.systemId),
        })),
      ),
    ),
    deleteSubsystem: jest.fn((systemId: number) => {
      subsystems.delete(systemId);
      return Promise.resolve();
    }),
    getAllNodesWithParents: jest.fn(() =>
      Promise.resolve([
        {systemId: MODULE, parentSystemId: null, type: NodeType.Module},
        ...[...subsystems.values()].map(seed => ({
          systemId: seed.systemId,
          parentSystemId: seed.parentSystemId,
          type: NodeType.Subsystem,
        })),
      ]),
    ),
    clearControlPortIntents: jest.fn().mockResolvedValue(undefined),
  };
  const dataLinkRepository = {
    getAllLinks: jest.fn(() =>
      Promise.resolve({
        dataLinks: [],
        unresolvedSubsystemDataLinks: dataSegments,
      }),
    ),
    deleteSubsystemDataLinks: jest.fn(
      (deleted: readonly {systemId: number}[]) => {
        const ids = new Set(deleted.map(segment => segment.systemId));
        dataSegments = dataSegments.filter(
          segment => !ids.has(segment.systemId),
        );
        return Promise.resolve();
      },
    ),
    deleteAggregate: jest.fn(),
  };
  const controlLinkRepository = {
    getAllLinks: jest.fn(() =>
      Promise.resolve({
        controlLinks: [],
        unresolvedSubsystemControlLinks: controlSegments,
      }),
    ),
    deleteSubsystemControlLinks: jest.fn(
      (deleted: readonly {systemId: number}[]) => {
        const ids = new Set(deleted.map(segment => segment.systemId));
        controlSegments = controlSegments.filter(
          segment => !ids.has(segment.systemId),
        );
        return Promise.resolve();
      },
    ),
    deleteAggregate: jest.fn(),
  };
  const uow = {
    getSubsystemRepository: () => subsystemRepository,
    getDataLinkRepository: () => dataLinkRepository,
    getControlLinkRepository: () => controlLinkRepository,
  } as unknown as UnitOfWork;

  return {
    service: new SubsystemDeletionService(uow),
    subsystemRepository,
    dataLinkRepository,
    controlLinkRepository,
  };
}

describe('SubsystemDeletionService.findAndDeleteEmptiedSubsystems', () => {
  it('deletes the subsystems the deletes emptied, each child before its parent, and keeps those that were already empty', async () => {
    const fixture = createFixture({
      subsystems: [
        {systemId: 100, parentSystemId: null},
        {systemId: 101, parentSystemId: 100},
        {systemId: 200, parentSystemId: null},
        {systemId: 300, parentSystemId: null, moduleSystemIds: [MODULE]},
      ],
      orphansNow: [100, 101, 200],
    });

    const result = await fixture.service.findAndDeleteEmptiedSubsystems(
      new Set([200]),
      FILE_ID,
    );

    expect(fixture.subsystemRepository.deleteSubsystem.mock.calls).toEqual([
      [101],
      [100],
    ]);
    expect(result.subsystems).toEqual([
      {systemId: 101, naturalId: 101, name: 'ss-101', parentSystemId: 100},
      {systemId: 100, naturalId: 100, name: 'ss-100', parentSystemId: null},
    ]);
  });

  it('also deletes an already empty subsystem inside a deleted one, which cannot outlive its parent', async () => {
    const fixture = createFixture({
      subsystems: [
        {systemId: 100, parentSystemId: null},
        {systemId: 102, parentSystemId: 100},
      ],
      orphansNow: [100, 102],
    });

    const result = await fixture.service.findAndDeleteEmptiedSubsystems(
      new Set([102]),
      FILE_ID,
    );

    expect(fixture.subsystemRepository.deleteSubsystem.mock.calls).toEqual([
      [102],
      [100],
    ]);
    expect(result.subsystems.map(subsystem => subsystem.systemId)).toEqual([
      102, 100,
    ]);
  });

  it('first deletes the segments still attached to a deleted subsystem and reports them', async () => {
    const fixture = createFixture({
      subsystems: [
        {systemId: 100, parentSystemId: null},
        {systemId: 400, parentSystemId: null, moduleSystemIds: [MODULE]},
      ],
      orphansNow: [100],
      dataSegments: [dataSegment(500, 100, 400), dataSegment(501, 400, MODULE)],
      controlSegments: [controlSegment(600, 400, 100)],
    });

    const result = await fixture.service.findAndDeleteEmptiedSubsystems(
      new Set(),
      FILE_ID,
    );

    expect(
      fixture.dataLinkRepository.deleteSubsystemDataLinks,
    ).toHaveBeenCalledWith([dataSegment(500, 100, 400)], FILE_ID);
    expect(
      fixture.dataLinkRepository.deleteSubsystemDataLinks,
    ).toHaveBeenCalledTimes(1);
    expect(
      fixture.controlLinkRepository.deleteSubsystemControlLinks,
    ).toHaveBeenCalledWith([controlSegment(600, 400, 100)], FILE_ID);
    expect(fixture.subsystemRepository.deleteSubsystem).toHaveBeenCalledWith(
      100,
    );
    expect(result.dataLinks).toEqual([
      {deleted: {dataLinks: [], subsystemDataLinks: [{systemId: '500'}]}},
    ]);
    expect(result.controlLinks.map(deleted => deleted.deleted)).toEqual([
      {controlLinks: [], subsystemControlLinks: [{systemId: '600'}]},
    ]);
  });
});

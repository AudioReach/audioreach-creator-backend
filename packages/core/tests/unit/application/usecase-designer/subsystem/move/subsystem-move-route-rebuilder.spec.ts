/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {jest} from '@jest/globals';
import {DataLink} from '../../../../../../src/domain/entities/usecase-data/links/data-link.js';
import {DATA_LINK_TYPE} from '../../../../../../src/domain/entities/usecase-data/links/data-link-type.js';
import {CONTROL_LINK_TYPE} from '../../../../../../src/domain/entities/usecase-data/links/control-link-type.js';
import {PORT_IO_TYPE} from '../../../../../../src/domain/entities/common/enums/port-io-type.js';
import {NodeType} from '../../../../../../src/domain/entities/usecase-data/node/node.js';
import {Subsystem} from '../../../../../../src/domain/entities/usecase-data/subsystem/subsystem.js';
import {DataPort} from '../../../../../../src/domain/entities/usecase-data/node/entities/data-port.js';
import {ControlPort} from '../../../../../../src/domain/entities/usecase-data/node/entities/control-port.js';
import {ControlLink} from '../../../../../../src/domain/entities/usecase-data/links/control-link.js';
import {SubsystemControlLink} from '../../../../../../src/domain/entities/usecase-data/links/subsystem-control-link.js';
import {SubsystemDataLink} from '../../../../../../src/domain/entities/usecase-data/links/subsystem-data-link.js';
import {
  ensureNoMovedPartialConnections,
  rebuildMoveSubsystemImpact,
} from '../../../../../../src/application/usecase-designer/subsystem/move/subsystem-move-route-rebuilder.js';

describe('rebuildMoveSubsystemImpact', () => {
  it('blocks partial but allows complete unresolved module-to-module chains', () => {
    const topology = [
      {systemId: 1, parentSystemId: null, type: NodeType.Module},
      {systemId: 10, parentSystemId: null, type: NodeType.Subsystem},
      {systemId: 2, parentSystemId: null, type: NodeType.Module},
    ];
    const partial = [
      new SubsystemDataLink({
        systemId: 101,
        sourceNodeSystemId: 1,
        destinationNodeSystemId: 10,
        sourcePortSystemId: 1,
        destinationPortSystemId: 2,
        dataLinkSystemId: null,
        fileSystemId: 7,
        linkType: DATA_LINK_TYPE.Normal,
      }),
    ];
    const complete = [
      ...partial,
      new SubsystemDataLink({
        systemId: 102,
        sourceNodeSystemId: 10,
        destinationNodeSystemId: 2,
        sourcePortSystemId: 3,
        destinationPortSystemId: 4,
        dataLinkSystemId: null,
        fileSystemId: 7,
        linkType: DATA_LINK_TYPE.Normal,
      }),
    ];

    expect(() =>
      ensureNoMovedPartialConnections(new Set([10]), topology, partial, []),
    ).toThrow('partial module-to-module subsystem connection');
    expect(() =>
      ensureNoMovedPartialConnections(new Set([10]), topology, complete, []),
    ).not.toThrow();
  });

  it('rebuilds a data-link route and reports the new subsystem port', async () => {
    const link = new DataLink({
      systemId: 50,
      sourceNodeSystemId: 1,
      destinationNodeSystemId: 2,
      sourcePortSystemId: 101,
      destinationPortSystemId: 201,
      linkType: DATA_LINK_TYPE.Normal,
      sourceSubgraphSystemId: 11,
      destSubgraphSystemId: 22,
      fileSystemId: 7,
    });
    const addedPorts: unknown[] = [];
    const replacedSegments: unknown[] = [];
    const createDataLink = jest.fn();
    const deleteAggregate = jest.fn();
    const subsystem = new Subsystem({
      systemId: 10,
      fileSystemId: 7,
      parentSystemId: null,
      name: 'S1',
      subsystemId: 1,
      filteredKeySystemIds: [],
      dataPorts: [],
      controlPorts: [],
    });
    const result = await rebuildMoveSubsystemImpact(
      7,
      [
        {systemId: 1, parentSystemId: null, type: NodeType.Module},
        {systemId: 2, parentSystemId: null, type: NodeType.Module},
        {systemId: 10, parentSystemId: null, type: NodeType.Subsystem},
      ],
      [{systemId: 1, parentSystemId: 10}],
      [],
      {
        subsystemRepository: {
          getSubsystem: jest.fn().mockResolvedValue(subsystem),
          addDataPort: jest.fn().mockImplementation(port => {
            addedPorts.push(port);
          }),
          addControlPort: jest.fn(),
          removeDataPort: jest.fn(),
          removeControlPort: jest.fn(),
        } as never,
        dataLinkRepository: {
          getAllLinks: jest.fn().mockResolvedValue({
            dataLinks: [link],
            unresolvedSubsystemDataLinks: [],
          }),
          createSubsystemDataLinks: jest
            .fn()
            .mockImplementation(createdSegments => {
              replacedSegments.push(createdSegments);
            }),
          deleteSubsystemDataLinks: jest.fn(),
          createDataLink,
          deleteAggregate,
        } as never,
        controlLinkRepository: {
          getAllLinks: jest.fn().mockResolvedValue({
            controlLinks: [] as ControlLink[],
            unresolvedSubsystemControlLinks: [],
          }),
          createSubsystemControlLinks: jest.fn(),
          deleteSubsystemControlLinks: jest.fn(),
        } as never,
        idGeneration: {
          getNextId: jest
            .fn()
            .mockResolvedValueOnce(900)
            .mockResolvedValueOnce(1000)
            .mockResolvedValueOnce(1001)
            .mockResolvedValueOnce(1002),
        } as never,
      },
      {
        parentBefore: new Map([
          [1, null],
          [2, null],
          [10, null],
        ]),
        movedNodeIds: new Set([1]),
      },
    );

    expect(result.addedDataLinks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({systemId: 1001}),
        expect.objectContaining({systemId: 1002}),
      ]),
    );
    expect(result.addedDataLinks).toHaveLength(2);
    expect(result.removedDataLinks).toEqual([]);
    expect(result.subsystemPortChanges[0]?.systemId).toBe(10);
    expect(result.subsystemPortChanges[0]?.addedDataPorts).toHaveLength(1);
    expect(addedPorts).toHaveLength(1);
    expect(replacedSegments).toHaveLength(1);
    expect(
      (replacedSegments[0] as Array<{sourceNodeSystemId: number}>)[0],
    ).toMatchObject({
      sourceNodeSystemId: 1,
      dataLinkSystemId: 900,
    });
    expect(deleteAggregate).toHaveBeenCalledWith(50, 7);
    expect(createDataLink).toHaveBeenCalledWith(
      expect.objectContaining({systemId: 900}),
      [],
    );
  });

  it('assigns the control-port base ID to a new boundary port', async () => {
    const link = new ControlLink(
      60,
      7,
      1,
      2,
      101,
      201,
      0,
      CONTROL_LINK_TYPE.Normal,
      11,
      22,
    );
    const addedPorts: ControlPort[] = [];
    const createAggregate = jest.fn();
    const deleteAggregate = jest.fn();
    const createSubsystemControlLinks = jest.fn();
    const subsystem = new Subsystem({
      systemId: 10,
      fileSystemId: 7,
      parentSystemId: null,
      name: 'S1',
      subsystemId: 1,
      filteredKeySystemIds: [],
      dataPorts: [],
      controlPorts: [],
    });

    const result = await rebuildMoveSubsystemImpact(
      7,
      [
        {systemId: 1, parentSystemId: null, type: NodeType.Module},
        {systemId: 2, parentSystemId: null, type: NodeType.Module},
        {systemId: 10, parentSystemId: null, type: NodeType.Subsystem},
      ],
      [{systemId: 1, parentSystemId: 10}],
      [],
      {
        subsystemRepository: {
          getSubsystem: jest.fn().mockResolvedValue(subsystem),
          addDataPort: jest.fn(),
          addControlPort: jest.fn().mockImplementation(port => {
            addedPorts.push(port);
          }),
          removeDataPort: jest.fn(),
          removeControlPort: jest.fn(),
        } as never,
        dataLinkRepository: {
          getAllLinks: jest.fn().mockResolvedValue({
            dataLinks: [],
            unresolvedSubsystemDataLinks: [],
          }),
          createSubsystemDataLinks: jest.fn(),
          deleteSubsystemDataLinks: jest.fn(),
        } as never,
        controlLinkRepository: {
          getAllLinks: jest.fn().mockResolvedValue({
            controlLinks: [link],
            unresolvedSubsystemControlLinks: [],
          }),
          createAggregate,
          deleteAggregate,
          createSubsystemControlLinks,
          deleteSubsystemControlLinks: jest.fn(),
        } as never,
        idGeneration: {
          getNextId: jest
            .fn()
            .mockResolvedValueOnce(900)
            .mockResolvedValueOnce(1000)
            .mockResolvedValueOnce(1001)
            .mockResolvedValueOnce(1002),
        } as never,
      },
      {
        parentBefore: new Map([
          [1, null],
          [2, null],
          [10, null],
        ]),
        movedNodeIds: new Set([1]),
      },
    );

    expect(addedPorts).toHaveLength(1);
    expect(addedPorts[0]?.naturalId).toBe(0x80_00_00_00);
    expect(deleteAggregate).toHaveBeenCalledWith(60, 7);
    expect(createAggregate).toHaveBeenCalledWith(
      expect.objectContaining({systemId: 900}),
      7,
    );
    expect(createSubsystemControlLinks).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({controlLinkSystemId: 900}),
      ]),
      7,
    );
    expect(result.addedControlLinks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({systemId: 1001}),
        expect.objectContaining({systemId: 1002}),
      ]),
    );
    expect(result.addedControlLinks).toHaveLength(2);
    expect(result.removedControlLinks).toEqual([]);
  });

  it('rebuilds affected unresolved data and control chains without touching unrelated chains', async () => {
    const unresolvedData = [
      new SubsystemDataLink({
        systemId: 101,
        sourceNodeSystemId: 1,
        destinationNodeSystemId: 10,
        sourcePortSystemId: 1,
        destinationPortSystemId: 2,
        dataLinkSystemId: null,
        fileSystemId: 7,
        linkType: DATA_LINK_TYPE.Normal,
      }),
      new SubsystemDataLink({
        systemId: 102,
        sourceNodeSystemId: 10,
        destinationNodeSystemId: 20,
        sourcePortSystemId: 3,
        destinationPortSystemId: 4,
        dataLinkSystemId: null,
        fileSystemId: 7,
        linkType: DATA_LINK_TYPE.Normal,
      }),
      new SubsystemDataLink({
        systemId: 103,
        sourceNodeSystemId: 20,
        destinationNodeSystemId: 40,
        sourcePortSystemId: 5,
        destinationPortSystemId: 6,
        dataLinkSystemId: null,
        fileSystemId: 7,
        linkType: DATA_LINK_TYPE.Normal,
      }),
      new SubsystemDataLink({
        systemId: 201,
        sourceNodeSystemId: 2,
        destinationNodeSystemId: 3,
        sourcePortSystemId: 7,
        destinationPortSystemId: 8,
        dataLinkSystemId: null,
        fileSystemId: 7,
        linkType: DATA_LINK_TYPE.Normal,
      }),
    ];
    const unresolvedControl = [
      new SubsystemControlLink(
        301,
        1,
        10,
        1,
        2,
        null,
        7,
        CONTROL_LINK_TYPE.Normal,
        0,
      ),
      new SubsystemControlLink(
        302,
        10,
        20,
        2,
        4,
        null,
        7,
        CONTROL_LINK_TYPE.Normal,
        0,
      ),
      new SubsystemControlLink(
        303,
        20,
        40,
        4,
        6,
        null,
        7,
        CONTROL_LINK_TYPE.Normal,
        0,
      ),
      new SubsystemControlLink(
        401,
        2,
        3,
        7,
        8,
        null,
        7,
        CONTROL_LINK_TYPE.Normal,
        0,
      ),
    ];
    const addDataLinks = jest.fn();
    const removeDataLinks = jest.fn();
    const addControlLinks = jest.fn();
    const removeControlLinks = jest.fn();

    const result = await rebuildMoveSubsystemImpact(
      7,
      [
        {systemId: 1, parentSystemId: 10, type: NodeType.Module},
        {systemId: 10, parentSystemId: 20, type: NodeType.Subsystem},
        {systemId: 20, parentSystemId: null, type: NodeType.Subsystem},
        {systemId: 2, parentSystemId: 30, type: NodeType.Module},
        {systemId: 3, parentSystemId: 30, type: NodeType.Module},
        {systemId: 30, parentSystemId: null, type: NodeType.Subsystem},
        {systemId: 40, parentSystemId: null, type: NodeType.Subsystem},
      ],
      [],
      [{systemId: 10, parentSystemId: 40}],
      {
        subsystemRepository: {
          getSubsystem: jest.fn().mockResolvedValue(
            new Subsystem({
              systemId: 10,
              fileSystemId: 7,
              parentSystemId: 20,
              name: 'S1',
              subsystemId: 1,
              filteredKeySystemIds: [],
              dataPorts: [
                new DataPort({
                  systemId: 3,
                  naturalId: 1,
                  portIoType: PORT_IO_TYPE.OutputInput,
                  isStatic: false,
                  name: 'S1 data',
                }),
                new DataPort({
                  systemId: 5,
                  naturalId: 2,
                  portIoType: PORT_IO_TYPE.OutputInput,
                  isStatic: false,
                  name: 'S2 data',
                }),
              ],
              controlPorts: [
                new ControlPort({
                  systemId: 3,
                  naturalId: 1,
                  isStatic: false,
                  nodeSystemId: 10,
                  name: 'S1 control',
                  intentSystemIds: [],
                }),
                new ControlPort({
                  systemId: 5,
                  naturalId: 2,
                  isStatic: false,
                  nodeSystemId: 20,
                  name: 'S2 control',
                  intentSystemIds: [],
                }),
              ],
            }),
          ),
          addDataPort: jest.fn(),
          addControlPort: jest.fn(),
          removeDataPort: jest.fn(),
          removeControlPort: jest.fn(),
        } as never,
        dataLinkRepository: {
          getAllLinks: jest.fn().mockResolvedValue({
            dataLinks: [],
            unresolvedSubsystemDataLinks: unresolvedData,
          }),
          createSubsystemDataLinks: addDataLinks,
          deleteSubsystemDataLinks: removeDataLinks,
        } as never,
        controlLinkRepository: {
          getAllLinks: jest.fn().mockResolvedValue({
            controlLinks: [] as ControlLink[],
            unresolvedSubsystemControlLinks: unresolvedControl,
          }),
          createSubsystemControlLinks: addControlLinks,
          deleteSubsystemControlLinks: removeControlLinks,
        } as never,
        idGeneration: {
          getNextId: jest
            .fn()
            .mockResolvedValueOnce(501)
            .mockResolvedValueOnce(502),
        } as never,
      },
      {
        parentBefore: new Map([
          [1, 10],
          [10, 20],
          [20, null],
          [2, 30],
          [3, 30],
          [30, null],
          [40, null],
        ]),
        movedNodeIds: new Set([1, 10]),
      },
    );

    expect(removeDataLinks).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({systemId: 102}),
        expect.objectContaining({systemId: 103}),
      ]),
      7,
    );
    expect(addDataLinks).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({
          sourceNodeSystemId: 10,
          destinationNodeSystemId: 40,
        }),
      ]),
      7,
    );
    expect(removeControlLinks).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({systemId: 302}),
        expect.objectContaining({systemId: 303}),
      ]),
      7,
    );
    expect(addControlLinks).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({
          peerNodeASystemId: 10,
          peerNodeBSystemId: 40,
        }),
      ]),
      7,
    );
    expect(result.addedDataLinks).toEqual([
      expect.objectContaining({systemId: 501}),
    ]);
    expect(result.removedDataLinks).toEqual([102, 103]);
    expect(result.addedControlLinks).toEqual([
      expect.objectContaining({systemId: 502}),
    ]);
    expect(result.removedControlLinks).toEqual([302, 303]);
  });
});

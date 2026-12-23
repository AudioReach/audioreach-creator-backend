/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {BadRequestException} from '@nestjs/common';
import {describe, expect, it, jest} from '@jest/globals';
import {Result} from '@arc/core';
import {SubsystemController} from '../../../../../../src/presentation/rest/modules/subsystem/subsystem.controller.js';

const subsystems = [
  {
    systemId: '10',
    naturalId: 100,
    name: 'Subsystem_100',
    parentSystemId: '20',
    dataPorts: [],
    controlPorts: [],
    filteredKeys: [],
  },
];

function createController() {
  const commandBus = {execute: jest.fn()};
  const queryBus = {
    execute: jest.fn().mockResolvedValue(Result.ok(subsystems)),
  };
  return {
    controller: new SubsystemController(commandBus as never, queryBus as never),
    commandBus,
    queryBus,
  };
}

describe('SubsystemController', () => {
  describe('getAllSubsystems', () => {
    it('dispatches GetAllSubsystemsQuery and returns the result', async () => {
      const {controller, queryBus} = createController();

      const response = await controller.getAllSubsystems(
        '7',
        undefined,
        'client-1',
      );

      expect(queryBus.execute).toHaveBeenCalledTimes(1);
      const query = queryBus.execute.mock.calls[0][0] as any;
      expect(query.constructor.name).toBe('GetAllSubsystemsQuery');
      expect(query.projectId).toBe(7);
      expect(query.clientId).toBe('client-1');
      expect(query.systemIds).toBeUndefined();
      expect(response.data).toEqual(subsystems);
    });

    it('passes parsed subsystem system IDs to the query', async () => {
      const {controller, queryBus} = createController();

      await controller.getAllSubsystems('7', '10,20', 'client-1');

      const query = queryBus.execute.mock.calls[0][0] as any;
      expect(query.systemIds).toEqual([10, 20]);
    });

    it('rejects empty and invalid system IDs', async () => {
      const {controller} = createController();

      await expect(
        controller.getAllSubsystems('7', ' ', 'client-1'),
      ).rejects.toThrow(BadRequestException);
      await expect(
        controller.getAllSubsystems('7', '10,abc', 'client-1'),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('moveComponents', () => {
    it('counts added boundary-link references at each new port', async () => {
      const {controller, commandBus} = createController();
      commandBus.execute.mockResolvedValue({
        groupId: 'group-1',
        updatedModules: [{systemId: 102, parentSystemId: 203}],
        updatedSubsystems: [],
        addedDataLinks: [
          {
            systemId: 702,
            sourceNodeSystemId: 101,
            destinationNodeSystemId: 203,
            sourcePortSystemId: 1101,
            destinationPortSystemId: 701,
            linkType: 'NORMAL',
          },
          {
            systemId: 703,
            sourceNodeSystemId: 203,
            destinationNodeSystemId: 102,
            sourcePortSystemId: 701,
            destinationPortSystemId: 1201,
            linkType: 'NORMAL',
          },
        ],
        removedDataLinks: [],
        addedControlLinks: [
          {
            systemId: 802,
            peerNodeASystemId: 101,
            peerNodeBSystemId: 203,
            nodeAPortSystemId: 3101,
            nodeBPortSystemId: 801,
            linkType: 'NORMAL',
          },
          {
            systemId: 803,
            peerNodeASystemId: 203,
            peerNodeBSystemId: 102,
            nodeAPortSystemId: 801,
            nodeBPortSystemId: 3201,
            linkType: 'NORMAL',
          },
        ],
        removedControlLinks: [],
        subsystemPortChanges: [
          {
            systemId: 203,
            addedDataPorts: [
              {
                systemId: 701,
                naturalId: 2,
                portIoType: 'INPUT_OUTPUT',
                isStatic: false,
                name: '',
              },
            ],
            removedDataPorts: [],
            addedControlPorts: [
              {
                systemId: 801,
                naturalId: 0x80_00_00_00,
                isStatic: false,
                name: '',
              },
            ],
            removedControlPorts: [],
          },
        ],
      });

      const response = await controller.moveComponents(
        '7',
        {subgraphSystemIds: ['302'], targetSubsystemSystemId: '203'},
        {fileSystemId: 1} as never,
      );

      expect(response.data?.subsystemPortChanges?.[0]).toMatchObject({
        addedDataPorts: [{systemId: '701', totalLinksAtPort: 2}],
        addedControlPorts: [{systemId: '801', totalLinksAtPort: 2}],
      });
    });
  });
});

/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {describe, expect, it, jest} from '@jest/globals';
import {ControlLinkController} from '../../../../../../src/presentation/rest/modules/control-link/control-link.controller.js';

describe('ControlLinkController', () => {
  it('returns the properties response after patching a control link', async () => {
    const properties = {
      AllocatedIntents: {
        propNaturalId: 0x08_00_10_62,
        propName: 'Intents Property',
        intents: [],
      },
      HeapId: {
        propNaturalId: 0x08_00_13_6f,
        propName: 'Heap Property',
        heapId: 2,
        supportedHeapIds: [
          {name: 'Default', value: '1'},
          {name: 'Low Power', value: '2'},
        ],
      },
    };
    const commandBus = {execute: jest.fn().mockResolvedValue([])};
    const queryBus = {execute: jest.fn().mockResolvedValue(properties)};
    const controller = new ControlLinkController(
      commandBus as never,
      queryBus as never,
    );

    const response = await controller.updateControlLinkProperties(
      7,
      10,
      {HeapId: {value: 2}},
      {fileSystemId: 55} as never,
      'client-1',
    );

    expect(commandBus.execute).toHaveBeenCalledTimes(1);
    expect(queryBus.execute).toHaveBeenCalledTimes(1);
    const query = queryBus.execute.mock.calls[0][0] as any;
    expect(query.constructor.name).toBe('GetControlLinkPropertiesQuery');
    expect(query.controlLinkSystemId).toBe(10);
    expect(query.projectId).toBe(7);
    expect(query.clientId).toBe('client-1');
    expect(response.data).toEqual(properties);
  });
});

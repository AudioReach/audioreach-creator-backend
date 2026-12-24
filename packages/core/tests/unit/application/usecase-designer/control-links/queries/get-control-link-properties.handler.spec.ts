/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {describe, expect, it, jest} from '@jest/globals';
import type {QueryServices} from '../../../../../../src/application/ports/persistence/query-services/query-services.js';
import {RESULT_KIND} from '../../../../../../src/application/shared/result/result.js';
import {ControlLinkPropertiesDtoSchema} from '../../../../../../src/application/usecase-designer/control-links/dto/control-link-properties-dto.js';
import {GetControlLinkPropertiesHandler} from '../../../../../../src/application/usecase-designer/control-links/queries/get-control-link-properties.handler.js';
import {GetControlLinkPropertiesQuery} from '../../../../../../src/application/usecase-designer/control-links/queries/get-control-link-properties.query.js';
import {ENTITY_TYPE} from '../../../../../../src/shared/entity-type.js';

describe('GetControlLinkPropertiesHandler', () => {
  it('returns supported heap IDs as name-value pairs under HeapId', async () => {
    const services = {
      projectQueryService: {
        getFileIdByProjectId: jest.fn().mockResolvedValue(55),
      },
      controlLinkQueryService: {
        findControlLinks: jest.fn().mockResolvedValue({
          entityType: ENTITY_TYPE.ControlLink,
          items: [
            {
              systemId: 10,
              peerNodeASystemId: 101,
              peerNodeBSystemId: 102,
              nodeAPortSystemId: 201,
              nodeBPortSystemId: 202,
              heapId: 2,
            },
          ],
          failed: [],
        }),
        findControlLinkSegments: jest.fn().mockResolvedValue([]),
      },
      spfModuleQueryService: {
        getSpfModule: jest.fn().mockResolvedValue({
          kind: RESULT_KIND.Fail,
          issues: [],
        }),
      },
    } as unknown as QueryServices;

    const result = await new GetControlLinkPropertiesHandler(services).handle(
      new GetControlLinkPropertiesQuery(10, 7, 'client-1'),
    );

    expect(result.HeapId).toEqual({
      propNaturalId: 0x08_00_13_6f,
      propName: 'Heap Property',
      heapId: 2,
      supportedHeapIds: [
        {name: 'Default', value: '1'},
        {name: 'Low Power', value: '2'},
      ],
    });
    expect(ControlLinkPropertiesDtoSchema.parse(result)).toEqual(result);
  });
});

/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {describe, expect, it, jest} from '@jest/globals';
import type {EntityManager} from 'typeorm';
import {CONTROL_LINK_TYPE, DATA_LINK_TYPE} from '@arc/core';
import type {EditActionsQueryService} from '../../../../src/persistence-typeorm-sqllite/queries/edit-session/edit-actions-query-service.js';
import type {IntentFetcher} from '../../../../src/persistence-typeorm-sqllite/fetchers/intent-fetcher.js';
import type {LinkOverlayFetcher} from '../../../../src/persistence-typeorm-sqllite/fetchers/link-overlay-fetcher.js';
import type {UsecaseOverlayFetcher} from '../../../../src/persistence-typeorm-sqllite/fetchers/usecase-overlay-fetcher.js';
import type {DataLinkBase} from '../../../../src/persistence-typeorm-sqllite/entity-schema/usecase-data/Links/data-link.js';
import type {ControlLinkBase} from '../../../../src/persistence-typeorm-sqllite/entity-schema/usecase-data/Links/control-link.js';
import {DbDataLinkQueryService} from '../../../../src/persistence-typeorm-sqllite/queries/link/db-data-link-query-service.js';
import {DbControlLinkQueryService} from '../../../../src/persistence-typeorm-sqllite/queries/link/db-control-link-query-service.js';

const FILE_ID = 55;

function createManager(): EntityManager {
  const queryBuilder = {
    select: jest.fn().mockReturnThis(),
    where: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    getOne: jest.fn().mockResolvedValue(null),
  };
  return {
    getRepository: jest.fn().mockReturnValue({
      createQueryBuilder: jest.fn().mockReturnValue(queryBuilder),
    }),
  } as unknown as EntityManager;
}

function dataLink(
  systemId: number,
  sourceSubgraphSystemId: number,
  destSubgraphSystemId: number,
  sourceNodeSystemId: number,
  sourcePortSystemId: number,
  destinationNodeSystemId: number,
  destinationPortSystemId: number,
  linkType: DataLinkBase['linkType'] = DATA_LINK_TYPE.Normal,
): DataLinkBase {
  return {
    systemId,
    fileSystemId: FILE_ID,
    sourceSubgraphSystemId,
    destSubgraphSystemId,
    sourceNodeSystemId,
    sourcePortSystemId,
    destinationNodeSystemId,
    destinationPortSystemId,
    linkType,
  };
}

function controlLink(
  systemId: number,
  sourceSubgraphSystemId: number,
  destSubgraphSystemId: number,
  peerNodeASystemId: number,
  nodeAPortSystemId: number,
  peerNodeBSystemId: number,
  nodeBPortSystemId: number,
  linkType: ControlLinkBase['linkType'] = CONTROL_LINK_TYPE.Normal,
): ControlLinkBase {
  return {
    systemId,
    fileSystemId: FILE_ID,
    sourceSubgraphSystemId,
    destSubgraphSystemId,
    peerNodeASystemId,
    nodeAPortSystemId,
    peerNodeBSystemId,
    nodeBPortSystemId,
    heapId: 0,
    linkType,
  };
}

function usecase(
  systemId: number,
  sourceSubgraphSystemId: number,
  destSubgraphSystemId: number,
) {
  return {
    systemId,
    subgraphSystemIds: [sourceSubgraphSystemId, destSubgraphSystemId],
    subgraphPairs: [{sourceSubgraphSystemId, destSubgraphSystemId}],
  };
}

describe('project link query services', () => {
  it('returns data links by module when the endpoint is the source or destination', async () => {
    const links = [
      dataLink(1, 10, 20, 101, 201, 102, 202),
      dataLink(2, 20, 10, 103, 203, 101, 201),
      dataLink(3, 30, 40, 101, 201, 104, 204),
      dataLink(4, 50, 60, 105, 205, 106, 206),
    ];
    const linkFetcher = {
      loadDataLinkRows: jest.fn().mockResolvedValue(links),
    };
    const usecaseFetcher = {
      getUsecases: jest
        .fn()
        .mockResolvedValue([usecase(1001, 10, 20), usecase(1002, 30, 40)]),
    };
    const service = new DbDataLinkQueryService(
      createManager(),
      {} as EditActionsQueryService,
      usecaseFetcher as unknown as UsecaseOverlayFetcher,
      linkFetcher as unknown as LinkOverlayFetcher,
    );

    const result = await service.findModuleLinks(FILE_ID, 101, [201]);

    expect(result.map(link => link.link.systemId)).toEqual([1, 2, 3]);
    expect(linkFetcher.loadDataLinkRows).toHaveBeenCalledWith(FILE_ID, null, {
      $or: [
        {sourceNodeSystemId: 101, sourcePortSystemId: [201]},
        {destinationNodeSystemId: 101, destinationPortSystemId: [201]},
      ],
    });
  });

  it('associates a dangling data link with usecases on both endpoints', async () => {
    const links = [
      dataLink(1, 10, 20, 101, 201, 102, 202, DATA_LINK_TYPE.InterUsecase),
    ];
    const linkFetcher = {
      loadDataLinkRows: jest.fn().mockResolvedValue(links),
    };
    const usecaseFetcher = {
      getUsecases: jest
        .fn()
        .mockResolvedValue([usecase(1001, 10, 30), usecase(1002, 20, 40)]),
    };
    const service = new DbDataLinkQueryService(
      createManager(),
      {} as EditActionsQueryService,
      usecaseFetcher as unknown as UsecaseOverlayFetcher,
      linkFetcher as unknown as LinkOverlayFetcher,
    );

    const sourceResult = await service.findModuleLinks(FILE_ID, 101, [201]);
    const destinationResult = await service.findModuleLinks(
      FILE_ID,
      102,
      [202],
    );

    expect(sourceResult[0].usecaseSystemIds).toEqual([1001, 1002]);
    expect(destinationResult[0].usecaseSystemIds).toEqual([1001, 1002]);
  });

  it('matches control-link module ports on either peer and returns empty usecase associations', async () => {
    const links = [
      controlLink(
        11,
        10,
        20,
        101,
        201,
        102,
        202,
        CONTROL_LINK_TYPE.InterUsecase,
      ),
      controlLink(
        12,
        20,
        30,
        103,
        203,
        101,
        201,
        CONTROL_LINK_TYPE.InterUsecase,
      ),
      controlLink(13, 30, 40, 104, 204, 105, 205),
    ];
    const linkFetcher = {
      loadControlLinkRows: jest.fn().mockResolvedValue(links),
    };
    const usecaseFetcher = {
      getUsecases: jest.fn().mockResolvedValue([]),
    };
    const service = new DbControlLinkQueryService(
      createManager(),
      {} as EditActionsQueryService,
      usecaseFetcher as unknown as UsecaseOverlayFetcher,
      linkFetcher as unknown as LinkOverlayFetcher,
      {} as IntentFetcher,
    );

    const result = await service.findModuleLinks(FILE_ID, 101, [201]);

    expect(result.map(link => link.link.systemId)).toEqual([11, 12]);
    expect(result.every(link => link.usecaseSystemIds.length === 0)).toBe(true);
  });

  it('associates a dangling control link with usecases on both endpoints', async () => {
    const links = [
      controlLink(
        11,
        20,
        10,
        101,
        201,
        102,
        202,
        CONTROL_LINK_TYPE.InterUsecase,
      ),
    ];
    const linkFetcher = {
      loadControlLinkRows: jest.fn().mockResolvedValue(links),
    };
    const usecaseFetcher = {
      getUsecases: jest
        .fn()
        .mockResolvedValue([usecase(2001, 10, 30), usecase(2002, 20, 40)]),
    };
    const service = new DbControlLinkQueryService(
      createManager(),
      {} as EditActionsQueryService,
      usecaseFetcher as unknown as UsecaseOverlayFetcher,
      linkFetcher as unknown as LinkOverlayFetcher,
      {} as IntentFetcher,
    );

    const sourceResult = await service.findModuleLinks(FILE_ID, 101, [201]);
    const destinationResult = await service.findModuleLinks(
      FILE_ID,
      102,
      [202],
    );

    expect(sourceResult[0].usecaseSystemIds).toEqual([2001, 2002]);
    expect(destinationResult[0].usecaseSystemIds).toEqual([2001, 2002]);
  });

  it('returns control links by module when either stored peer endpoint matches', async () => {
    const links = [
      controlLink(11, 10, 20, 101, 201, 102, 202),
      controlLink(12, 20, 30, 103, 203, 101, 201),
      controlLink(13, 30, 40, 101, 201, 104, 204),
      controlLink(14, 50, 60, 105, 205, 106, 206),
    ];
    const linkFetcher = {
      loadControlLinkRows: jest.fn().mockResolvedValue(links),
    };
    const usecaseFetcher = {
      getUsecases: jest
        .fn()
        .mockResolvedValue([
          usecase(2001, 10, 20),
          usecase(2002, 20, 30),
          usecase(2003, 30, 40),
        ]),
    };
    const service = new DbControlLinkQueryService(
      createManager(),
      {} as EditActionsQueryService,
      usecaseFetcher as unknown as UsecaseOverlayFetcher,
      linkFetcher as unknown as LinkOverlayFetcher,
      {} as IntentFetcher,
    );

    const result = await service.findModuleLinks(FILE_ID, 101, [201]);

    expect(result.map(link => link.link.systemId)).toEqual([11, 12, 13]);
    expect(linkFetcher.loadControlLinkRows).toHaveBeenCalledWith(
      FILE_ID,
      null,
      {
        $or: [
          {peerNodeASystemId: 101, nodeAPortSystemId: [201]},
          {peerNodeBSystemId: 101, nodeBPortSystemId: [201]},
        ],
      },
    );
  });
});

describe.each(['data', 'control'] as const)(
  '%s module link usecase association',
  kind => {
    function createModuleService() {
      const links =
        kind === 'data'
          ? [
              dataLink(1, 10, 20, 101, 201, 102, 202),
              dataLink(
                2,
                10,
                30,
                101,
                201,
                103,
                203,
                DATA_LINK_TYPE.InterUsecase,
              ),
              dataLink(3, 10, 20, 101, 201, 102, 204, DATA_LINK_TYPE.Ec),
            ]
          : [
              controlLink(1, 10, 20, 101, 201, 102, 202),
              controlLink(
                2,
                10,
                30,
                101,
                201,
                103,
                203,
                CONTROL_LINK_TYPE.InterUsecase,
              ),
            ];
      const linkFetcher = {
        loadDataLinkRows: jest.fn().mockResolvedValue(links),
        loadControlLinkRows: jest.fn().mockResolvedValue(links),
      };
      const usecaseFetcher = {
        getUsecases: jest
          .fn()
          .mockResolvedValue([
            {...usecase(1001, 10, 20), subgraphPairs: []},
            usecase(1002, 10, 50),
            usecase(1003, 20, 60),
            usecase(1004, 30, 40),
          ]),
      };
      const service =
        kind === 'data'
          ? new DbDataLinkQueryService(
              createManager(),
              {} as EditActionsQueryService,
              usecaseFetcher as unknown as UsecaseOverlayFetcher,
              linkFetcher as unknown as LinkOverlayFetcher,
            )
          : new DbControlLinkQueryService(
              createManager(),
              {} as EditActionsQueryService,
              usecaseFetcher as unknown as UsecaseOverlayFetcher,
              linkFetcher as unknown as LinkOverlayFetcher,
              {} as IntentFetcher,
            );
      return {service, linkFetcher};
    }

    it('returns all module links when the port selection is empty', async () => {
      const {service, linkFetcher} = createModuleService();
      const result = await service.findModuleLinks(FILE_ID, 101, []);
      expect(result.map(item => item.link.systemId)).toEqual(
        kind === 'data' ? [1, 2, 3] : [1, 2],
      );
      expect(
        kind === 'data'
          ? linkFetcher.loadDataLinkRows
          : linkFetcher.loadControlLinkRows,
      ).toHaveBeenCalledWith(FILE_ID, null, {
        $or:
          kind === 'data'
            ? [{sourceNodeSystemId: 101}, {destinationNodeSystemId: 101}]
            : [{peerNodeASystemId: 101}, {peerNodeBSystemId: 101}],
      });
    });

    it('uses common membership for normal links without a pair row', async () => {
      const {service} = createModuleService();
      const result = await service.findModuleLinks(FILE_ID, 101);
      expect(result[0].usecaseSystemIds).toEqual([1001]);
      if (kind === 'data') {
        expect(
          result.find(item => item.link.systemId === 3)?.usecaseSystemIds,
        ).toEqual([1001]);
      }
    });

    it('returns all usecases from both ends of dangling links', async () => {
      const {service} = createModuleService();
      const result = await service.findModuleLinks(FILE_ID, 101, [201]);
      expect(result.map(item => item.link.systemId)).toEqual(
        kind === 'data' ? [1, 2, 3] : [1, 2],
      );
      expect(
        result.find(item => item.link.systemId === 2)?.usecaseSystemIds,
      ).toEqual([1001, 1002, 1004]);
    });
  },
);

/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {describe, expect, it, jest} from '@jest/globals';
import type {EntityManager} from 'typeorm';
import {
  CONTROL_LINK_TYPE,
  DATA_LINK_TYPE,
  type SubgraphPeerLinkFilter,
} from '@arc/core';
import type {EditActionsQueryService} from '../../../../src/persistence-typeorm-sqllite/queries/edit-session/edit-actions-query-service.js';
import type {IntentFetcher} from '../../../../src/persistence-typeorm-sqllite/fetchers/intent-fetcher.js';
import type {LinkOverlayFetcher} from '../../../../src/persistence-typeorm-sqllite/fetchers/link-overlay-fetcher.js';
import type {UsecaseOverlayFetcher} from '../../../../src/persistence-typeorm-sqllite/fetchers/usecase-overlay-fetcher.js';
import type {SpfModuleOverlayFetcher} from '../../../../src/persistence-typeorm-sqllite/fetchers/spf-module-overlay-fetcher.js';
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

function moduleFetcher(
  systemId: number,
  subgraphSystemId: number,
): SpfModuleOverlayFetcher {
  return {
    fetchMany: jest.fn().mockResolvedValue([
      {
        systemId,
        naturalId: systemId,
        alias: null,
        subgraphSystemId,
        containerSystemId: 1,
        definitionSystemId: 1,
        fileSystemId: FILE_ID,
        heapId: null,
      },
    ]),
  } as unknown as SpfModuleOverlayFetcher;
}

describe('project link query services', () => {
  it('returns incoming and outgoing cross-subgraph data links and excludes internal links', async () => {
    const links = [
      dataLink(1, 10, 20, 101, 201, 102, 202),
      dataLink(2, 20, 10, 103, 203, 104, 204),
      dataLink(3, 10, 10, 105, 205, 106, 206),
      dataLink(4, 30, 40, 107, 207, 108, 208),
    ];
    const linkFetcher = {
      loadDataLinkRows: jest.fn().mockResolvedValue(links),
    };
    const usecaseFetcher = {
      getUsecases: jest
        .fn()
        .mockResolvedValue([usecase(1001, 10, 20), usecase(1002, 20, 10)]),
    };
    const service = new DbDataLinkQueryService(
      createManager(),
      {} as EditActionsQueryService,
      usecaseFetcher as unknown as UsecaseOverlayFetcher,
      linkFetcher as unknown as LinkOverlayFetcher,
    );

    const result = await service.findSubgraphPeerLinks(FILE_ID, {
      subgraphSystemId: 10,
    });

    expect(result.map(link => link.link.systemId)).toEqual([1, 2]);
    expect(result[0].usecaseSystemIds).toEqual([1001]);
    expect(result[1].usecaseSystemIds).toEqual([1002]);
    expect(linkFetcher.loadDataLinkRows).toHaveBeenCalledWith(FILE_ID, null, {
      $or: [{sourceSubgraphSystemId: 10}, {destSubgraphSystemId: 10}],
    });
  });

  it('matches data-link module ports on either endpoint and intersects with subgraph filters', async () => {
    const links = [
      dataLink(1, 10, 20, 101, 201, 102, 202),
      dataLink(2, 20, 10, 103, 203, 101, 201),
      dataLink(3, 30, 40, 101, 201, 104, 204),
    ];
    const linkFetcher = {
      loadDataLinkRows: jest.fn().mockResolvedValue(links),
    };
    const usecaseFetcher = {
      getUsecases: jest.fn().mockResolvedValue([]),
    };
    const service = new DbDataLinkQueryService(
      createManager(),
      {} as EditActionsQueryService,
      usecaseFetcher as unknown as UsecaseOverlayFetcher,
      linkFetcher as unknown as LinkOverlayFetcher,
    );

    const filter: SubgraphPeerLinkFilter = {
      subgraphSystemId: 10,
      moduleSystemId: 101,
      portSystemId: 201,
    };
    const result = await service.findSubgraphPeerLinks(FILE_ID, filter);

    expect(result.map(link => link.link.systemId)).toEqual([1, 2]);
    expect(linkFetcher.loadDataLinkRows).toHaveBeenCalledWith(FILE_ID, null, {
      $or: [
        {sourceSubgraphSystemId: 10},
        {destSubgraphSystemId: 10},
        {sourceNodeSystemId: 101, sourcePortSystemId: 201},
        {destinationNodeSystemId: 101, destinationPortSystemId: 201},
      ],
    });
  });

  it('returns data links by module-port when the endpoint is the source or destination', async () => {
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
      getUsecases: jest.fn().mockResolvedValue([]),
    };
    const service = new DbDataLinkQueryService(
      createManager(),
      {} as EditActionsQueryService,
      usecaseFetcher as unknown as UsecaseOverlayFetcher,
      linkFetcher as unknown as LinkOverlayFetcher,
    );

    const result = await service.findSubgraphPeerLinks(FILE_ID, {
      moduleSystemId: 101,
      portSystemId: 201,
    });

    expect(result.map(link => link.link.systemId)).toEqual([1, 2, 3]);
    expect(linkFetcher.loadDataLinkRows).toHaveBeenCalledWith(FILE_ID, null, {
      $or: [
        {sourceNodeSystemId: 101, sourcePortSystemId: 201},
        {destinationNodeSystemId: 101, destinationPortSystemId: 201},
      ],
    });
  });

  it('associates an inter-usecase data link with usecases on the queried endpoint side', async () => {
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

    const sourceResult = await service.findSubgraphPeerLinks(FILE_ID, {
      moduleSystemId: 101,
      portSystemId: 201,
    });
    const destinationResult = await service.findSubgraphPeerLinks(FILE_ID, {
      moduleSystemId: 102,
      portSystemId: 202,
    });

    expect(sourceResult[0].usecaseSystemIds).toEqual([1001]);
    expect(destinationResult[0].usecaseSystemIds).toEqual([1002]);
  });

  it('associates an inter-usecase data link with usecases on the selected subgraph side', async () => {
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

    const result = await service.findSubgraphPeerLinks(FILE_ID, {
      subgraphSystemId: 10,
    });

    expect(result[0].usecaseSystemIds).toEqual([1001]);
  });

  it('returns data links between a selected subgraph and optional peer in either direction', async () => {
    const links = [
      dataLink(1, 10, 20, 101, 201, 102, 202),
      dataLink(2, 20, 10, 103, 203, 104, 204),
      dataLink(3, 10, 30, 105, 205, 106, 206),
      dataLink(4, 10, 10, 107, 207, 108, 208),
    ];
    const linkFetcher = {
      loadDataLinkRows: jest.fn().mockResolvedValue(links),
    };
    const usecaseFetcher = {
      getUsecases: jest
        .fn()
        .mockResolvedValue([usecase(1001, 10, 20), usecase(1002, 20, 10)]),
    };
    const service = new DbDataLinkQueryService(
      createManager(),
      {} as EditActionsQueryService,
      usecaseFetcher as unknown as UsecaseOverlayFetcher,
      linkFetcher as unknown as LinkOverlayFetcher,
    );

    const result = await service.findSubgraphPeerLinks(FILE_ID, {
      subgraphSystemId: 10,
      subgraphPeerSystemId: 20,
    });

    expect(result.map(link => link.link.systemId)).toEqual([1, 2]);
    expect(result[0].usecaseSystemIds).toEqual([1001]);
    expect(result[1].usecaseSystemIds).toEqual([1002]);
    expect(linkFetcher.loadDataLinkRows).toHaveBeenCalledWith(FILE_ID, null, {
      $or: [{sourceSubgraphSystemId: 10}, {destSubgraphSystemId: 10}],
    });
  });

  it('returns control links in either peer direction and excludes internal links', async () => {
    const links = [
      controlLink(11, 10, 20, 101, 201, 102, 202),
      controlLink(12, 20, 10, 103, 203, 104, 204),
      controlLink(13, 10, 10, 105, 205, 106, 206),
    ];
    const linkFetcher = {
      loadControlLinkRows: jest.fn().mockResolvedValue(links),
    };
    const usecaseFetcher = {
      getUsecases: jest.fn().mockResolvedValue([usecase(2001, 10, 20)]),
    };
    const service = new DbControlLinkQueryService(
      createManager(),
      {} as EditActionsQueryService,
      usecaseFetcher as unknown as UsecaseOverlayFetcher,
      linkFetcher as unknown as LinkOverlayFetcher,
      {} as SpfModuleOverlayFetcher,
      {} as IntentFetcher,
    );

    const result = await service.findSubgraphPeerLinks(FILE_ID, {
      subgraphSystemId: 10,
    });

    expect(result.map(link => link.link.systemId)).toEqual([11, 12]);
    expect(result[0].usecaseSystemIds).toEqual([2001]);
    expect(result[1].usecaseSystemIds).toEqual([2001]);
  });

  it('matches control-link module ports on either peer and returns empty usecase associations', async () => {
    const links = [
      controlLink(11, 10, 20, 101, 201, 102, 202),
      controlLink(12, 20, 30, 103, 203, 101, 201),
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
      {} as SpfModuleOverlayFetcher,
      {} as IntentFetcher,
    );

    const result = await service.findSubgraphPeerLinks(FILE_ID, {
      moduleSystemId: 101,
      portSystemId: 201,
    });

    expect(result.map(link => link.link.systemId)).toEqual([11, 12]);
    expect(result.every(link => link.usecaseSystemIds.length === 0)).toBe(true);
  });

  it('associates an inter-usecase control link with usecases on the queried endpoint side', async () => {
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
      moduleFetcher(101, 10),
      {} as IntentFetcher,
    );

    const result = await service.findSubgraphPeerLinks(FILE_ID, {
      moduleSystemId: 101,
      portSystemId: 201,
    });

    expect(result[0].usecaseSystemIds).toEqual([2001]);
  });

  it('associates an inter-usecase control link with usecases on the selected subgraph side', async () => {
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
      {} as SpfModuleOverlayFetcher,
      {} as IntentFetcher,
    );

    const result = await service.findSubgraphPeerLinks(FILE_ID, {
      subgraphSystemId: 10,
    });

    expect(result[0].usecaseSystemIds).toEqual([2001]);
  });

  it('returns control links by module-port when either stored peer endpoint matches', async () => {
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
      getUsecases: jest.fn().mockResolvedValue([]),
    };
    const service = new DbControlLinkQueryService(
      createManager(),
      {} as EditActionsQueryService,
      usecaseFetcher as unknown as UsecaseOverlayFetcher,
      linkFetcher as unknown as LinkOverlayFetcher,
      {} as SpfModuleOverlayFetcher,
      {} as IntentFetcher,
    );

    const result = await service.findSubgraphPeerLinks(FILE_ID, {
      moduleSystemId: 101,
      portSystemId: 201,
    });

    expect(result.map(link => link.link.systemId)).toEqual([11, 12, 13]);
    expect(linkFetcher.loadControlLinkRows).toHaveBeenCalledWith(
      FILE_ID,
      null,
      {
        $or: [
          {peerNodeASystemId: 101, nodeAPortSystemId: 201},
          {peerNodeBSystemId: 101, nodeBPortSystemId: 201},
        ],
      },
    );
  });

  it('returns control links between a selected subgraph and optional peer in either direction', async () => {
    const links = [
      controlLink(11, 10, 20, 101, 201, 102, 202),
      controlLink(12, 20, 10, 103, 203, 104, 204),
      controlLink(13, 10, 30, 105, 205, 106, 206),
      controlLink(14, 10, 10, 107, 207, 108, 208),
    ];
    const linkFetcher = {
      loadControlLinkRows: jest.fn().mockResolvedValue(links),
    };
    const usecaseFetcher = {
      getUsecases: jest.fn().mockResolvedValue([usecase(2001, 10, 20)]),
    };
    const service = new DbControlLinkQueryService(
      createManager(),
      {} as EditActionsQueryService,
      usecaseFetcher as unknown as UsecaseOverlayFetcher,
      linkFetcher as unknown as LinkOverlayFetcher,
      {} as SpfModuleOverlayFetcher,
      {} as IntentFetcher,
    );

    const result = await service.findSubgraphPeerLinks(FILE_ID, {
      subgraphSystemId: 10,
      subgraphPeerSystemId: 20,
    });

    expect(result.map(link => link.link.systemId)).toEqual([11, 12]);
    expect(result[0].usecaseSystemIds).toEqual([2001]);
    expect(result[1].usecaseSystemIds).toEqual([2001]);
    expect(linkFetcher.loadControlLinkRows).toHaveBeenCalledWith(
      FILE_ID,
      null,
      {
        $or: [{sourceSubgraphSystemId: 10}, {destSubgraphSystemId: 10}],
      },
    );
  });
});

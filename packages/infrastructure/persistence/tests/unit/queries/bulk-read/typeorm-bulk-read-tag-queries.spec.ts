/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {describe, it, expect, beforeEach, jest} from '@jest/globals';
import {TypeOrmBulkReadQueryService} from '../../../../src/persistence-typeorm-sqllite/queries/bulk-read/typeorm-bulk-read-query-service.js';
import type {DataSource, Repository, SelectQueryBuilder} from 'typeorm';

function makeMockQb(rows: unknown[]): SelectQueryBuilder<any> {
  return {
    leftJoinAndSelect: jest.fn().mockReturnThis(),
    innerJoinAndSelect: jest.fn().mockReturnThis(),
    innerJoin: jest.fn().mockReturnThis(),
    leftJoinAndMapOne: jest.fn().mockReturnThis(),
    where: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    orderBy: jest.fn().mockReturnThis(),
    addOrderBy: jest.fn().mockReturnThis(),
    getMany: jest.fn().mockResolvedValue(rows),
  } as unknown as SelectQueryBuilder<any>;
}

function makeRepo(qb: SelectQueryBuilder<any>): Repository<any> {
  return {
    createQueryBuilder: jest.fn().mockReturnValue(qb),
  } as unknown as Repository<any>;
}

describe('TypeOrmBulkReadQueryService — readTagKeys', () => {
  let service: TypeOrmBulkReadQueryService;
  let mockDataSource: jest.Mocked<DataSource>;

  beforeEach(() => {
    mockDataSource = {
      query: jest.fn(),
      getRepository: jest.fn(),
    } as unknown as jest.Mocked<DataSource>;
    service = new TypeOrmBulkReadQueryService(mockDataSource);
  });

  it('returns empty array when no tag definitions exist', async () => {
    (mockDataSource.getRepository as jest.Mock).mockReturnValueOnce(
      makeRepo(makeMockQb([])),
    );

    const result = await service.readTagKeys(1);
    expect(result).toEqual([]);
  });

  it('returns empty array when tags have no key links', async () => {
    const rows = [{naturalId: 0x100, keys: []}];
    (mockDataSource.getRepository as jest.Mock).mockReturnValueOnce(
      makeRepo(makeMockQb(rows)),
    );

    const result = await service.readTagKeys(1);
    expect(result).toEqual([]); // filtered out — no keys
  });

  it('maps tagNaturalId and keyIds for a tag with key links', async () => {
    const rows = [
      {
        naturalId: 0x100,
        keys: [
          {keyDefinition: {naturalId: 0x10}},
          {keyDefinition: {naturalId: 0x20}},
        ],
      },
    ];
    (mockDataSource.getRepository as jest.Mock).mockReturnValueOnce(
      makeRepo(makeMockQb(rows)),
    );

    const result = await service.readTagKeys(1);

    expect(result).toHaveLength(1);
    expect(result[0].tagNaturalId).toBe(0x100);
    expect(result[0].keyIds).toEqual([0x10, 0x20]);
  });

  it('filters out key links with null keyDefinition', async () => {
    const rows = [
      {
        naturalId: 0x100,
        keys: [{keyDefinition: {naturalId: 0x10}}, {keyDefinition: null}],
      },
    ];
    (mockDataSource.getRepository as jest.Mock).mockReturnValueOnce(
      makeRepo(makeMockQb(rows)),
    );

    const result = await service.readTagKeys(1);

    expect(result[0].keyIds).toEqual([0x10]);
  });

  it('returns multiple tags in query result order', async () => {
    const rows = [
      {naturalId: 0x100, keys: [{keyDefinition: {naturalId: 0x10}}]},
      {naturalId: 0x200, keys: [{keyDefinition: {naturalId: 0x30}}]},
    ];
    (mockDataSource.getRepository as jest.Mock).mockReturnValueOnce(
      makeRepo(makeMockQb(rows)),
    );

    const result = await service.readTagKeys(1);

    expect(result).toHaveLength(2);
    expect(result[0].tagNaturalId).toBe(0x100);
    expect(result[1].tagNaturalId).toBe(0x200);
  });
});

describe('TypeOrmBulkReadQueryService — readTaggedModuleData', () => {
  let service: TypeOrmBulkReadQueryService;
  let mockDataSource: jest.Mocked<DataSource>;

  beforeEach(() => {
    mockDataSource = {
      query: jest.fn(),
      getRepository: jest.fn(),
    } as unknown as jest.Mocked<DataSource>;
    service = new TypeOrmBulkReadQueryService(mockDataSource);
  });

  it('returns empty array when no module tag map entries exist', async () => {
    (mockDataSource.getRepository as jest.Mock).mockReturnValueOnce(
      makeRepo(makeMockQb([])),
    );

    const result = await service.readTaggedModuleData(1);
    expect(result).toEqual([]);
  });

  it('groups module instances by (subgraphNaturalId, tagNaturalId)', async () => {
    const rows = [
      {
        module: {
          subgraph: {naturalId: 1},
          definition: {naturalId: 0xa0},
          naturalId: 0xb0,
        },
        tagDefinition: {naturalId: 0x10, isVoice: false},
      },
      {
        module: {
          subgraph: {naturalId: 1},
          definition: {naturalId: 0xa1},
          naturalId: 0xb1,
        },
        tagDefinition: {naturalId: 0x10, isVoice: false},
      },
    ];
    (mockDataSource.getRepository as jest.Mock).mockReturnValueOnce(
      makeRepo(makeMockQb(rows)),
    );

    const result = await service.readTaggedModuleData(1);

    expect(result).toHaveLength(1);
    expect(result[0].subgraphNaturalId).toBe(1);
    expect(result[0].tagNaturalId).toBe(0x10);
    expect(result[0].isVoice).toBe(false);
    expect(result[0].moduleInstances).toHaveLength(2);
    expect(result[0].moduleInstances[0]).toEqual({
      moduleNaturalId: 0xa0,
      instanceNaturalId: 0xb0,
    });
    expect(result[0].moduleInstances[1]).toEqual({
      moduleNaturalId: 0xa1,
      instanceNaturalId: 0xb1,
    });
  });

  it('creates separate groups for different (subgraphNaturalId, tagNaturalId) pairs', async () => {
    const rows = [
      {
        module: {
          subgraph: {naturalId: 1},
          definition: {naturalId: 1},
          naturalId: 10,
        },
        tagDefinition: {naturalId: 0x10, isVoice: false},
      },
      {
        module: {
          subgraph: {naturalId: 1},
          definition: {naturalId: 2},
          naturalId: 20,
        },
        tagDefinition: {naturalId: 0x20, isVoice: true},
      },
    ];
    (mockDataSource.getRepository as jest.Mock).mockReturnValueOnce(
      makeRepo(makeMockQb(rows)),
    );

    const result = await service.readTaggedModuleData(1);

    expect(result).toHaveLength(2);
    expect(result[0].tagNaturalId).toBe(0x10);
    expect(result[0].isVoice).toBe(false);
    expect(result[1].tagNaturalId).toBe(0x20);
    expect(result[1].isVoice).toBe(true);
  });
});

describe('TypeOrmBulkReadQueryService — readTagData', () => {
  let service: TypeOrmBulkReadQueryService;
  let mockDataSource: jest.Mocked<DataSource>;

  beforeEach(() => {
    mockDataSource = {
      query: jest.fn(),
      getRepository: jest.fn(),
    } as unknown as jest.Mocked<DataSource>;
    service = new TypeOrmBulkReadQueryService(mockDataSource);
  });

  it('returns empty array when no module tag map rows exist', async () => {
    // Only 1 call — base query returns empty, returns early
    (mockDataSource.getRepository as jest.Mock).mockReturnValueOnce(
      makeRepo(makeMockQb([])),
    );

    const result = await service.readTagData(1);
    expect(result).toEqual([]);
  });

  it('returns empty array when row has no tkvs', async () => {
    // Call 1: base ModuleTagIdMap rows
    // Call 2: TKV rows by mapId (returns empty — no TKVs)
    const mapRows = [
      {
        systemId: 1,
        module: {subgraph: {naturalId: 1}, naturalId: 100},
        tagDefinition: {naturalId: 0x10},
      },
    ];

    (mockDataSource.getRepository as jest.Mock)
      .mockReturnValueOnce(makeRepo(makeMockQb(mapRows)))
      .mockReturnValueOnce(makeRepo(makeMockQb([])));

    const result = await service.readTagData(1);
    expect(result).toEqual([]);
  });

  it('maps tkv data with parameters for a single entry', async () => {
    // Call 1: base ModuleTagIdMap rows
    const mapRows = [
      {
        systemId: 1,
        tagDefinitionSystemId: 7,
        module: {subgraph: {naturalId: 5}, naturalId: 300},
        tagDefinition: {naturalId: 0x100},
      },
    ];

    // Call 2: TKV rows by mapId
    const tkvRows = [{systemId: 99, moduleTagIdMapSystemId: 1}];

    // Call 3: TKV values (Promise.all[0])
    const valRows = [
      {
        tkvSystemId: 99,
        valueDef: {keySystemId: 51, keys: {naturalId: 0x10}, naturalId: 0xa0},
        tagKeyLink: {
          systemId: 1,
          tagDefinitionSystemId: 7,
          keyReferenceSystemId: 51,
        },
      },
      {
        tkvSystemId: 99,
        valueDef: {keySystemId: 52, keys: {naturalId: 0x20}, naturalId: 0xb0},
        tagKeyLink: {
          systemId: 2,
          tagDefinitionSystemId: 7,
          keyReferenceSystemId: 52,
        },
      },
    ];

    // Call 4: TKV parameter payloads (Promise.all[1])
    const paramRows = [
      {
        tkvSystemId: 99,
        spfParameter: {naturalId: 0x400},
        payload: new Uint8Array([0xde, 0xad]),
      },
    ];

    (mockDataSource.getRepository as jest.Mock)
      .mockReturnValueOnce(makeRepo(makeMockQb(mapRows)))
      .mockReturnValueOnce(makeRepo(makeMockQb(tkvRows)))
      .mockReturnValueOnce(makeRepo(makeMockQb(valRows)))
      .mockReturnValueOnce(makeRepo(makeMockQb(paramRows)));

    const result = await service.readTagData(1);

    expect(result).toHaveLength(1);
    expect(result[0].subgraphNaturalId).toBe(5);
    expect(result[0].tagNaturalId).toBe(0x100);
    expect(result[0].numTagKeyValues).toBe(2);
    expect(result[0].tkvs).toHaveLength(1);
    expect(result[0].tkvs[0].tagKeyValues).toEqual([0xa0, 0xb0]);
    expect(result[0].tkvs[0].modules[0].naturalId).toBe(300);
    expect(result[0].tkvs[0].modules[0].parameters).toHaveLength(1);
    expect(result[0].tkvs[0].modules[0].parameters[0].naturalId).toBe(0x400);
  });

  describe('tagKeyValues (ordered by the TKV values query)', () => {
    const mapRows = [
      {
        systemId: 1,
        tagDefinitionSystemId: 7,
        module: {subgraph: {naturalId: 1}, naturalId: 10},
        tagDefinition: {naturalId: 0x10},
      },
    ];
    const tkvRows = [{systemId: 10, moduleTagIdMapSystemId: 1}];
    const link = (keyReferenceSystemId: number) => ({
      systemId: keyReferenceSystemId,
      tagDefinitionSystemId: 7,
      keyReferenceSystemId,
    });
    const mockRows = (valRows: unknown[]): void => {
      (mockDataSource.getRepository as jest.Mock)
        .mockReturnValueOnce(makeRepo(makeMockQb(mapRows)))
        .mockReturnValueOnce(makeRepo(makeMockQb(tkvRows)))
        .mockReturnValueOnce(makeRepo(makeMockQb(valRows)))
        .mockReturnValueOnce(makeRepo(makeMockQb([])));
    };

    it('keeps the order the values query returns (key 0x20 before 0x10)', async () => {
      mockRows([
        {
          tkvSystemId: 10,
          valueDef: {keySystemId: 52, keys: {naturalId: 0x20}, naturalId: 0xb0},
          tagKeyLink: link(52),
        },
        {
          tkvSystemId: 10,
          valueDef: {keySystemId: 51, keys: {naturalId: 0x10}, naturalId: 0xa0},
          tagKeyLink: link(51),
        },
      ]);

      const result = await service.readTagData(1);
      expect(result[0].tkvs[0].tagKeyValues).toEqual([0xb0, 0xa0]);
    });

    it('throws when a value belongs to a key the tag does not have', async () => {
      mockRows([
        {
          tkvSystemId: 10,
          valueDef: {keySystemId: 51, keys: {naturalId: 0x10}, naturalId: 0xa0},
          tagKeyLink: link(51),
        },
        {
          tkvSystemId: 10,
          valueDef: {keySystemId: 52, keys: {naturalId: 0x20}, naturalId: 0xb0},
        },
      ]);

      await expect(service.readTagData(1)).rejects.toThrow(
        /key 0x20, which is not one of the tag's keys/,
      );
    });
  });

  it('chunks TKV parameter queries when tkv IDs exceed 999', async () => {
    const mapRows = [
      {
        systemId: 1,
        module: {subgraph: {naturalId: 1}, naturalId: 1},
        tagDefinition: {naturalId: 0x10},
      },
    ];
    const tkvRows = Array.from({length: 1500}, (_, i) => ({
      systemId: i + 1,
      moduleTagIdMapSystemId: 1,
    }));

    (mockDataSource.getRepository as jest.Mock)
      .mockReturnValueOnce(makeRepo(makeMockQb(mapRows))) // base
      .mockReturnValueOnce(makeRepo(makeMockQb(tkvRows))) // TKVs by mapId
      .mockReturnValue(makeRepo(makeMockQb([]))); // values + params chunks

    await service.readTagData(1);

    // 1 base + 1 TKV fetch + 2 value chunks (999+501) + 2 param chunks (999+501) = 6 total
    const extraCallCount =
      (mockDataSource.getRepository as jest.Mock).mock.calls.length - 1;
    expect(extraCallCount).toBe(5);
  });
});

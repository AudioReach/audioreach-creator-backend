/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {DataSource} from 'typeorm';
import {DATA_LINK_TYPE, DataLink} from '@arc/core';
import {
  setupIntegrationTest,
  teardownIntegrationTest,
  setupEachTest,
  getTestDataSource,
} from '../../helpers/test-database-setup.js';
import {TypeOrmValidationQueryRepository} from '../../../../src/persistence-typeorm-sqllite/repositories/validation/typeorm-validation-query.repository.js';
import {
  FILE_ID,
  OTHER_FILE_ID,
  seedDataLink,
  seedFiles,
  seedTwoSubgraphs,
} from './link-usecase-seed.js';
import {
  describe,
  it,
  expect,
  beforeAll,
  afterAll,
  beforeEach,
} from '@jest/globals';

describe('TypeOrmValidationQueryRepository.findDataLinksByFile', () => {
  let ds: DataSource;
  let repo: TypeOrmValidationQueryRepository;

  beforeAll(async () => {
    await setupIntegrationTest();
    ds = getTestDataSource();
  });

  afterAll(async () => {
    await teardownIntegrationTest();
  });

  beforeEach(async () => {
    await setupEachTest();
    repo = new TypeOrmValidationQueryRepository(ds);
    await seedFiles();
  });

  it('returns [] for a file with no data links', async () => {
    expect(await repo.findDataLinksByFile(FILE_ID)).toEqual([]);
  });

  it('returns the data links of the file with their link type and subgraphs', async () => {
    const first = await seedTwoSubgraphs(ds, FILE_ID, 1000);
    const second = await seedTwoSubgraphs(ds, FILE_ID, 3000);
    await seedDataLink(ds, 700, FILE_ID, first, 'INTER_USECASE');
    await seedDataLink(ds, 701, FILE_ID, second, 'NORMAL');

    const result = await repo.findDataLinksByFile(FILE_ID);

    expect(result.map(link => link.systemId)).toEqual([700, 701]);
    expect(result[0]).toBeInstanceOf(DataLink);
    expect(result[0]).toMatchObject({
      systemId: 700,
      fileSystemId: FILE_ID,
      linkType: DATA_LINK_TYPE.InterUsecase,
      sourceNodeSystemId: first.sourceNodeId,
      destinationNodeSystemId: first.destNodeId,
      sourcePortSystemId: first.sourceDataPortId,
      destinationPortSystemId: first.destDataPortId,
      sourceSubgraphSystemId: first.sourceSubgraphId,
      destSubgraphSystemId: first.destSubgraphId,
      subsystemDataLinks: [],
    });
    expect(result[1].linkType).toBe(DATA_LINK_TYPE.Normal);
  });

  it('does not return the data links of another file', async () => {
    const own = await seedTwoSubgraphs(ds, FILE_ID, 1000);
    const other = await seedTwoSubgraphs(ds, OTHER_FILE_ID, 2000);
    await seedDataLink(ds, 700, FILE_ID, own, 'NORMAL');
    await seedDataLink(ds, 800, OTHER_FILE_ID, other, 'NORMAL');

    const result = await repo.findDataLinksByFile(FILE_ID);

    expect(result.map(link => link.systemId)).toEqual([700]);
  });
});

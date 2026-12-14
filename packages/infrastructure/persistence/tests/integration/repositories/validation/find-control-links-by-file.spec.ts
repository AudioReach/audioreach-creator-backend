/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {DataSource} from 'typeorm';
import {CONTROL_LINK_TYPE, ControlLink} from '@arc/core';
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
  seedControlLink,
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

describe('TypeOrmValidationQueryRepository.findControlLinksByFile', () => {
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

  it('returns [] for a file with no control links', async () => {
    expect(await repo.findControlLinksByFile(FILE_ID)).toEqual([]);
  });

  it('returns the control links of the file with their link type and subgraphs', async () => {
    const first = await seedTwoSubgraphs(ds, FILE_ID, 1000);
    const second = await seedTwoSubgraphs(ds, FILE_ID, 3000);
    await seedControlLink(ds, 900, FILE_ID, first, 'INTER_USECASE');
    await seedControlLink(ds, 901, FILE_ID, second, 'NORMAL');

    const result = await repo.findControlLinksByFile(FILE_ID);

    expect(result.map(link => link.systemId)).toEqual([900, 901]);
    expect(result[0]).toBeInstanceOf(ControlLink);
    expect(result[0]).toMatchObject({
      systemId: 900,
      fileSystemId: FILE_ID,
      linkType: CONTROL_LINK_TYPE.InterUsecase,
      peerNodeASystemId: first.sourceNodeId,
      peerNodeBSystemId: first.destNodeId,
      nodeAPortSystemId: first.sourceControlPortId,
      nodeBPortSystemId: first.destControlPortId,
      heapId: 0,
      sourceSubgraphSystemId: first.sourceSubgraphId,
      destSubgraphSystemId: first.destSubgraphId,
      subsystemControlLinks: [],
    });
    expect(result[1].linkType).toBe(CONTROL_LINK_TYPE.Normal);
  });

  it('does not return the control links of another file', async () => {
    const own = await seedTwoSubgraphs(ds, FILE_ID, 1000);
    const other = await seedTwoSubgraphs(ds, OTHER_FILE_ID, 2000);
    await seedControlLink(ds, 900, FILE_ID, own, 'NORMAL');
    await seedControlLink(ds, 950, OTHER_FILE_ID, other, 'NORMAL');

    const result = await repo.findControlLinksByFile(FILE_ID);

    expect(result.map(link => link.systemId)).toEqual([900]);
  });
});

/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {DataSource} from 'typeorm';
import {USECASE_TYPE, UseCase} from '@arc/core';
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
  seedFiles,
  seedGkvValue,
  seedKeyWithValues,
  seedTwoSubgraphs,
  seedUseCase,
  seedUseCasePair,
  seedUseCaseSubgraph,
} from './link-usecase-seed.js';
import {
  describe,
  it,
  expect,
  beforeAll,
  afterAll,
  beforeEach,
} from '@jest/globals';

const KEY_ID = 5000;
const VALUE_A_ID = 5001;
const VALUE_B_ID = 5002;

describe('TypeOrmValidationQueryRepository.findUsecasesByFile', () => {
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

  it('returns [] for a file with no use cases', async () => {
    expect(await repo.findUsecasesByFile(FILE_ID)).toEqual([]);
  });

  it('returns a use case with its key vector values, subgraphs and subgraph pairs', async () => {
    const sg = await seedTwoSubgraphs(ds, FILE_ID, 1000);
    await seedKeyWithValues(ds, FILE_ID, KEY_ID, [VALUE_A_ID, VALUE_B_ID]);
    await seedUseCase(ds, 500, FILE_ID, 'uc-a', 1);
    await seedGkvValue(ds, 6001, 500, VALUE_A_ID);
    await seedGkvValue(ds, 6002, 500, VALUE_B_ID);
    await seedUseCaseSubgraph(ds, 7001, 500, sg.sourceSubgraphId);
    await seedUseCaseSubgraph(ds, 7002, 500, sg.destSubgraphId);
    await seedUseCasePair(
      ds,
      8001,
      500,
      sg.sourceSubgraphId,
      sg.destSubgraphId,
    );

    const result = await repo.findUsecasesByFile(FILE_ID);

    expect(result).toHaveLength(1);
    expect(result[0]).toBeInstanceOf(UseCase);
    expect(result[0]).toMatchObject({
      systemId: 500,
      fileSystemId: FILE_ID,
      alias: 'uc-a',
      aliasId: 1,
      type: USECASE_TYPE.Linked,
      keyVector: {valueSystemIds: [VALUE_A_ID, VALUE_B_ID]},
      subgraphSystemIds: [sg.sourceSubgraphId, sg.destSubgraphId],
      subgraphPairs: [
        {
          sourceSubgraphSystemId: sg.sourceSubgraphId,
          destSubgraphSystemId: sg.destSubgraphId,
        },
      ],
    });
  });

  it('gives subgraphPairs: [] for a use case with no pairs', async () => {
    const sg = await seedTwoSubgraphs(ds, FILE_ID, 1000);
    await seedUseCase(ds, 500, FILE_ID, 'uc-a', 1);
    await seedUseCaseSubgraph(ds, 7001, 500, sg.sourceSubgraphId);

    const [usecase] = await repo.findUsecasesByFile(FILE_ID);

    expect(usecase.subgraphPairs).toEqual([]);
    expect(usecase.subgraphSystemIds).toEqual([sg.sourceSubgraphId]);
    expect(usecase.keyVector.valueSystemIds).toEqual([]);
  });

  it('does not return the use cases of another file', async () => {
    await seedUseCase(ds, 500, FILE_ID, 'uc-a', 1);
    await seedUseCase(ds, 501, FILE_ID, 'uc-b', 2);
    await seedUseCase(ds, 600, OTHER_FILE_ID, 'uc-other', 3);

    const result = await repo.findUsecasesByFile(FILE_ID);

    expect(result.map(uc => uc.systemId)).toEqual([500, 501]);
  });
});

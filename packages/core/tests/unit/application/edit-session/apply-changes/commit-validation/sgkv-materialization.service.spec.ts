/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {describe, expect, it, jest} from '@jest/globals';
import type {SubgraphRepository} from '../../../../../../src/application/ports/persistence/repositories/subgraph/subgraph.repository.js';
import type {UnitOfWork} from '../../../../../../src/application/ports/persistence/unit-of-work.js';
import {Sgkv} from '../../../../../../src/domain/entities/usecase-data/subgraph/entities/sgkv.js';
import {SgkvMaterializationService} from '../../../../../../src/application/edit-session/apply-changes/commit-validation/sgkv-materialization.service.js';
import type {Logger} from '../../../../../../src/shared/types/logger.interface.js';

const FILE = 1;

interface Row {
  readonly systemId: number;
  readonly subgraphSystemId: number;
  readonly valueDefinitionSystemIds: readonly number[];
}

/** A SubgraphRepository over an array; it has no SGKV delete. */
function setup(existing: Row[] = []) {
  const rows = [...existing];
  let nextId = 1000;
  const repository = {
    findSgkvs: jest.fn(
      async (_fileSystemId: number, ids: readonly number[]) => {
        const bySubgraph = new Map<number, Sgkv[]>();
        for (const row of rows.filter(item =>
          ids.includes(item.subgraphSystemId),
        ))
          bySubgraph.set(row.subgraphSystemId, [
            ...(bySubgraph.get(row.subgraphSystemId) ?? []),
            new Sgkv(row),
          ]);
        return bySubgraph;
      },
    ),
    addSgkv: jest.fn(
      async (subgraphSystemId: number, valueIds: readonly number[]) => {
        const systemId = nextId++;
        rows.push({
          systemId,
          subgraphSystemId,
          valueDefinitionSystemIds: valueIds,
        });
        return systemId;
      },
    ),
  } satisfies Pick<SubgraphRepository, 'findSgkvs' | 'addSgkv'>;
  const logger = {logInfo: jest.fn(), logWarn: jest.fn()};
  const uow = {
    getSubgraphRepository: () => repository,
  } as unknown as UnitOfWork;
  const service = new SgkvMaterializationService(logger as unknown as Logger);
  const materialize = (
    assignments: {
      subgraphSystemId: number;
      valueDefinitionSystemIds: number[];
    }[],
    deleted: number[] = [],
  ) => service.materialize(uow, FILE, assignments, deleted);
  return {rows, repository, logger, materialize};
}

const assign = (subgraphSystemId: number, ...valueIds: number[]) => ({
  subgraphSystemId,
  valueDefinitionSystemIds: valueIds,
});

describe('SgkvMaterializationService', () => {
  it('reuses an existing SGKV with the same values in any order', async () => {
    const {repository, materialize} = setup([
      {systemId: 50, subgraphSystemId: 5, valueDefinitionSystemIds: [11, 21]},
    ]);

    const summary = await materialize([assign(5, 21, 11)]);

    expect(summary).toEqual({created: 0, reused: 1});
    expect(repository.addSgkv).not.toHaveBeenCalled();
  });

  it('stages a new SGKV with its value set on the subgraph', async () => {
    const {repository, materialize} = setup();

    const summary = await materialize([assign(5, 21, 11)]);

    expect(summary).toEqual({created: 1, reused: 0});
    expect(repository.findSgkvs).toHaveBeenCalledWith(FILE, [5]);
    expect(repository.addSgkv).toHaveBeenCalledWith(5, [11, 21]);
  });

  it('stages a set needed by two use cases only once', async () => {
    const {repository, materialize} = setup();

    await materialize([assign(5, 11, 21), assign(5, 21, 11)]);

    expect(repository.addSgkv).toHaveBeenCalledTimes(1);
  });

  it('creates one SGKV per distinct set on a shared subgraph', async () => {
    const {rows, materialize} = setup();

    await materialize([assign(5, 11), assign(5, 12)]);

    expect(rows.map(row => row.valueDefinitionSystemIds)).toEqual([[11], [12]]);
  });

  it('treats a superset or a subset of an existing SGKV as a new set', async () => {
    const {rows, materialize} = setup([
      {systemId: 50, subgraphSystemId: 5, valueDefinitionSystemIds: [11, 21]},
    ]);

    const summary = await materialize([assign(5, 11), assign(5, 11, 21, 31)]);

    expect(summary).toEqual({created: 2, reused: 0});
    expect(rows).toHaveLength(3);
  });

  it('reuses one of several existing duplicates without staging', async () => {
    const {repository, materialize} = setup([
      {systemId: 60, subgraphSystemId: 5, valueDefinitionSystemIds: [11]},
      {systemId: 50, subgraphSystemId: 5, valueDefinitionSystemIds: [11]},
    ]);

    expect(await materialize([assign(5, 11)])).toEqual({created: 0, reused: 1});
    expect(repository.addSgkv).not.toHaveBeenCalled();
  });

  it('matches only SGKVs on the same subgraph', async () => {
    const {materialize} = setup([
      {systemId: 50, subgraphSystemId: 6, valueDefinitionSystemIds: [11]},
    ]);

    expect(await materialize([assign(5, 11)])).toEqual({created: 1, reused: 0});
  });

  it('skips empty sets and subgraphs deleted in this commit, logging the deleted one', async () => {
    const {repository, logger, materialize} = setup();

    const summary = await materialize([assign(5), assign(6, 11)], [6]);

    expect(summary).toEqual({created: 0, reused: 0});
    expect(repository.findSgkvs).not.toHaveBeenCalled();
    expect(logger.logWarn).toHaveBeenCalledWith(
      expect.objectContaining({
        eventName: 'commit.sgkv.skipped_deleted_subgraph',
      }),
    );
  });
});

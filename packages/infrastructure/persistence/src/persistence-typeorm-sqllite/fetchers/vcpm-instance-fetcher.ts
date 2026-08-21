/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {EntityManager} from 'typeorm';
import {ENTITY_NAMES} from '../entity-schema/entity-table-names.js';
import {OverlayMergeImpl} from '../queries/edit-session/overlay-merge.js';
import type {VcpmInstanceBase} from '../entity-schema/usecase-data/subgraph/subgraph-vcpm-data.js';
import type {VcpmQueryContext} from './vcpm-query-context.js';

export class VcpmInstanceFetcher {
  private readonly overlay = new OverlayMergeImpl();

  constructor(private readonly manager: EntityManager) {}

  async fetchOne(
    subgraphSystemId: number,
    fileSystemId: number,
    context: VcpmQueryContext,
  ): Promise<VcpmInstanceBase | null> {
    const baseRows = (await this.manager
      .getRepository(ENTITY_NAMES.VcpmInstance)
      .createQueryBuilder('instance')
      .innerJoin(
        'instance.subgraph',
        'subgraph',
        'subgraph.systemId = :subgraphSystemId AND subgraph.fileSystemId = :fileSystemId',
        {subgraphSystemId, fileSystemId},
      )
      .getMany()) as unknown as VcpmInstanceBase[];

    const instances =
      context.sessionId === null
        ? baseRows
        : this.overlay
            .applyToCollection(
              baseRows,
              context.editActions.filter(
                action => action.targetTable === ENTITY_NAMES.VcpmInstance,
              ),
              {
                matchesEffective: row =>
                  Number(row.subgraphSystemId) === subgraphSystemId,
              },
            )
            .map(row => row.effective);

    if (instances.length === 0) return null;
    if (instances.length > 1) {
      throw new Error(
        `Expected at most one VCPM instance for subgraph ${subgraphSystemId}, found ${instances.length}`,
      );
    }
    return instances[0];
  }
}

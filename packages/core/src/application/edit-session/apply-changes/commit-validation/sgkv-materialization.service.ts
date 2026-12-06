/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {UsecaseSgkvAssignment} from '../../../ports/persistence/repositories/usecase/usecase.repository.js';
import type {UnitOfWork} from '../../../ports/persistence/unit-of-work.js';
import type {Logger} from '../../../../shared/types/logger.interface.js';
import {BinaryUtils} from '../../../../shared/utilities/binary-utils.js';
import {sortedUnique} from '../../../../shared/utilities/array-utils.js';

const COMPONENT = 'SgkvMaterializationService';
const TAG = 'commit';

export interface SgkvMaterializationSummary {
  readonly created: number;
  readonly reused: number;
}

function sgkvKey(
  subgraphSystemId: number,
  valueIds: readonly number[],
): string {
  return `${subgraphSystemId}:${valueIds.join(',')}`;
}

/**
 * Commit step ⑤: stages an SGKV for each staged assignment whose subgraph and
 * exact value-definition set do not exist yet (FR-KV-COMMIT-01), through
 * `SubgraphRepository.addSgkv`. Runs before `applyChanges()`, which writes the
 * staged SGKVs with the rest of the commit. Never deletes (FR-KV-COMMIT-02).
 *
 * - E2: an empty set is skipped.
 * - E4: an assignment on a subgraph deleted in this commit is skipped and
 *   logged; check (b1) blocks that case first.
 * - E5: one new SGKV per distinct set, shared by every UseCase that needs it.
 * - E6: a superset or subset is not a match.
 * - E7: a set that already exists, even more than once, is not added again.
 */
export class SgkvMaterializationService {
  constructor(private readonly logger?: Logger) {}

  async materialize(
    uow: UnitOfWork,
    fileSystemId: number,
    assignments: readonly UsecaseSgkvAssignment[],
    deletedSubgraphSystemIds: readonly number[] = [],
  ): Promise<SgkvMaterializationSummary> {
    const needed = this.distinctAssignments(
      assignments,
      new Set(deletedSubgraphSystemIds),
    );
    if (needed.size === 0) return {created: 0, reused: 0};

    const repository = uow.getSubgraphRepository();
    const subgraphIds = sortedUnique(
      [...needed.values()].map(item => item.subgraphSystemId),
    );
    const existingKeys = new Set<string>();
    for (const [subgraphSystemId, sgkvs] of await repository.findSgkvs(
      fileSystemId,
      subgraphIds,
    ))
      for (const sgkv of sgkvs)
        existingKeys.add(
          sgkvKey(
            subgraphSystemId,
            sortedUnique(sgkv.valueDefinitionSystemIds),
          ),
        );

    let created = 0;
    let reused = 0;
    for (const key of [...needed.keys()].sort((left, right) =>
      left.localeCompare(right),
    )) {
      const item = needed.get(key);
      if (item === undefined) continue;
      if (existingKeys.has(key)) {
        reused++;
        continue;
      }
      const systemId = await repository.addSgkv(
        item.subgraphSystemId,
        item.valueDefinitionSystemIds,
      );
      created++;
      this.logger?.logInfo({
        eventName: 'commit.sgkv.created',
        description: `SGKV (${BinaryUtils.toHexString(systemId)}) staged on subgraph (${BinaryUtils.toHexString(item.subgraphSystemId)}) with ${item.valueDefinitionSystemIds.length} value(s)`,
        component: COMPONENT,
        tag: TAG,
      });
    }

    this.logger?.logInfo({
      eventName: 'commit.sgkv.materialized',
      description: `SGKV materialization done: ${created} created, ${reused} reused`,
      component: COMPONENT,
      tag: TAG,
    });
    return {created, reused};
  }

  private distinctAssignments(
    assignments: readonly UsecaseSgkvAssignment[],
    deletedSubgraphs: ReadonlySet<number>,
  ): Map<string, UsecaseSgkvAssignment> {
    const needed = new Map<string, UsecaseSgkvAssignment>();
    for (const assignment of assignments) {
      const valueIds = sortedUnique(assignment.valueDefinitionSystemIds);
      if (valueIds.length === 0) continue;
      if (deletedSubgraphs.has(assignment.subgraphSystemId)) {
        this.logger?.logWarn({
          eventName: 'commit.sgkv.skipped_deleted_subgraph',
          description: `SGKV assignment skipped: subgraph (${BinaryUtils.toHexString(assignment.subgraphSystemId)}) is deleted in this commit`,
          component: COMPONENT,
          tag: TAG,
        });
        continue;
      }
      needed.set(sgkvKey(assignment.subgraphSystemId, valueIds), {
        subgraphSystemId: assignment.subgraphSystemId,
        valueDefinitionSystemIds: valueIds,
      });
    }
    return needed;
  }
}

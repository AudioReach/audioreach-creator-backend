/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {
  CommitGraphSnapshot,
  CommitProjection,
  CommitUsecaseProjectionModel,
} from '../../../../../../src/application/ports/persistence/commit-projection-query.js';
import type {ControlLink} from '../../../../../../src/domain/entities/usecase-data/links/control-link.js';
import type {DataLink} from '../../../../../../src/domain/entities/usecase-data/links/data-link.js';
import {
  USECASE_TYPE,
  type UsecaseType,
} from '../../../../../../src/domain/entities/usecase-data/usecase/usecase-type.js';

/** The commit checks read only the id and the subgraph endpoints of a link. */
export function dataLink(
  systemId: number,
  sourceSubgraphSystemId: number,
  destSubgraphSystemId: number,
): DataLink {
  return {
    systemId,
    sourceSubgraphSystemId,
    destSubgraphSystemId,
  } as unknown as DataLink;
}

export function controlLink(
  systemId: number,
  sourceSubgraphSystemId: number,
  destSubgraphSystemId: number,
): ControlLink {
  return {
    systemId,
    sourceSubgraphSystemId,
    destSubgraphSystemId,
  } as unknown as ControlLink;
}

/** A use case; `pairs` are `[source, dest]` subgraph systemIds. */
export function usecase(
  systemId: number,
  subgraphSystemIds: readonly number[],
  pairs: readonly (readonly [number, number])[] = [],
  type: UsecaseType = USECASE_TYPE.Island,
): CommitUsecaseProjectionModel {
  return {
    systemId,
    type,
    subgraphSystemIds,
    pairs: pairs.map(([sourceSubgraphSystemId, destSubgraphSystemId]) => ({
      sourceSubgraphSystemId,
      destSubgraphSystemId,
    })),
  };
}

export function graphState(
  overrides: Partial<CommitGraphSnapshot> = {},
): CommitGraphSnapshot {
  return {
    subgraphSystemIds: [],
    dataLinks: [],
    controlLinks: [],
    interUsecaseDataLinks: [],
    interUsecaseControlLinks: [],
    usecases: [],
    orphanSubsystemSystemIds: [],
    ...overrides,
  };
}

export interface ProjectionOverrides extends Partial<
  Omit<CommitProjection, 'stagedUsecaseSystemIds' | 'stagedDeletions'>
> {
  readonly stagedUsecaseSystemIds?: Partial<
    CommitProjection['stagedUsecaseSystemIds']
  >;
  readonly stagedDeletions?: Partial<CommitProjection['stagedDeletions']>;
}

/**
 * A projection. `after` defaults to `before`, so a test states only what
 * the commit changes.
 */
export function projection(
  overrides: ProjectionOverrides = {},
): CommitProjection {
  const before = overrides.before ?? graphState();
  return {
    fileSystemId: 1,
    activeManualUsecaseEdits: [],
    stagedSgkvAssignments: [],
    missingValueDefinitionSystemIds: [],
    keySystemIdByValueDefinitionSystemId: new Map(),
    ...overrides,
    before,
    after: overrides.after ?? before,
    stagedUsecaseSystemIds: {
      created: [],
      updated: [],
      deleted: [],
      ...overrides.stagedUsecaseSystemIds,
    },
    stagedDeletions: {
      subgraphSystemIds: [],
      dataLinkSystemIds: [],
      controlLinkSystemIds: [],
      ...overrides.stagedDeletions,
    },
  };
}

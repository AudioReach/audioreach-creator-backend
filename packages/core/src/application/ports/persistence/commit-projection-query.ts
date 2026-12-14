/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {ControlLink} from '../../../domain/entities/usecase-data/links/control-link.js';
import type {DataLink} from '../../../domain/entities/usecase-data/links/data-link.js';
import type {SubgraphPair} from '../../../domain/entities/usecase-data/usecase/usecase.js';
import type {UsecaseType} from '../../../domain/entities/usecase-data/usecase/usecase-type.js';
import type {
  ActiveManualUsecaseEdit,
  UsecaseSgkvAssignment,
} from './repositories/usecase/usecase.repository.js';

/** A use case as the commit checks see it: type, members and pairs. */
export interface CommitUsecaseProjectionModel {
  readonly systemId: number;
  readonly type: UsecaseType;
  readonly subgraphSystemIds: readonly number[];
  readonly pairs: readonly SubgraphPair[];
}

/**
 * The routing-relevant graph of one file, before or after the commit.
 *
 * `dataLinks` and `controlLinks` are the links routing reads: data links of
 * type Normal or Ec and control links of type Normal, between two different
 * subgraphs. Inter-usecase links are kept apart, because they are never
 * routed and never back a subgraph pair. All subgraph endpoints are resolved.
 */
export interface CommitGraphSnapshot {
  readonly subgraphSystemIds: readonly number[];
  readonly dataLinks: readonly DataLink[];
  readonly controlLinks: readonly ControlLink[];
  readonly interUsecaseDataLinks: readonly DataLink[];
  readonly interUsecaseControlLinks: readonly ControlLink[];
  readonly usecases: readonly CommitUsecaseProjectionModel[];
  readonly orphanSubsystemSystemIds: readonly number[];
}

/**
 * What a commit changes, read before it is applied.
 *
 * `before` is the committed state. `after` is the committed state plus the
 * STAGED edit actions only; UNSTAGED rows are never read. All id lists are
 * sorted ascending.
 */
export interface CommitProjection {
  readonly fileSystemId: number;
  readonly before: CommitGraphSnapshot;
  readonly after: CommitGraphSnapshot;
  readonly stagedUsecaseSystemIds: {
    readonly created: readonly number[];
    readonly updated: readonly number[];
    readonly deleted: readonly number[];
  };
  readonly stagedDeletions: {
    readonly subgraphSystemIds: readonly number[];
    readonly dataLinkSystemIds: readonly number[];
    readonly controlLinkSystemIds: readonly number[];
  };
  /** STAGED MANUAL UseCase CREATE/UPDATE actions, `usecase` read from `after`. */
  readonly activeManualUsecaseEdits: readonly ActiveManualUsecaseEdit[];
  /** SGKV assignments carried by the final STAGED payload of each kept use case. */
  readonly stagedSgkvAssignments: readonly UsecaseSgkvAssignment[];
  /** Value ids referenced by the assignments that do not exist in `after`. */
  readonly missingValueDefinitionSystemIds: readonly number[];
  /** Key systemId of each referenced value that exists in `after`. */
  readonly keySystemIdByValueDefinitionSystemId: ReadonlyMap<number, number>;
}

/** Reads the projection of the active session's STAGED changes. */
export interface CommitProjectionQuery {
  load(): Promise<CommitProjection>;
}

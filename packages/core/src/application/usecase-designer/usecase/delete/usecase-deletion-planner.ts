/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {
  buildUsecaseCoverage,
  isOrphanControlLink,
  isOrphanDataLink,
  type LinkEndpoints,
  type UsecaseCoverage,
  type UsecaseStructure,
} from '../../use-case-creator/shared/orphan-predicates.js';
import {unique} from '../../../../shared/utilities/array-utils.js';

/** A use case, by its identity and the structure that decides coverage. */
export interface PlannedUsecase extends UsecaseStructure {
  readonly systemId: number;
}

/** A data or control link, by its identity and the subgraphs it joins. */
export interface PlannedLink extends LinkEndpoints {
  readonly systemId: number;
}

/** Effective-state reads the plan is worked out from. */
export interface UsecaseDeletionPlanInput {
  /** The requested use cases. */
  readonly requestedUsecases: readonly PlannedUsecase[];
  /**
   * Every use case in effective state, the requested ones included. Every
   * use case outside the request survives, whatever its change status.
   */
  readonly allUsecases: readonly PlannedUsecase[];
  /** The imported subgraphs among the requested use cases' members. */
  readonly importedSubgraphSystemIds: ReadonlySet<number>;
  /**
   * The links a pair can cover: Normal and Ec data links, and Normal control
   * links, between two different subgraphs (`findIntraUcLinks`). An
   * inter-usecase link is deleted only with a deleted subgraph's modules.
   */
  readonly dataLinks: readonly PlannedLink[];
  readonly controlLinks: readonly PlannedLink[];
  /** The imported subgraphs the request confirms removing. */
  readonly confirmedImportedSubgraphSystemIds: ReadonlySet<number>;
}

/** An imported subgraph that the request removes from the file. */
export interface PlannedImportedSubgraph {
  readonly systemId: number;
  /** The requested use cases that contain it. */
  readonly usecaseSystemIds: readonly number[];
  readonly confirmed: boolean;
}

/**
 * What deleting the requested use cases deletes. Every list is
 * duplicate-free; the order of its entries is not specified.
 */
export interface UsecaseDeletionPlan {
  readonly usecaseSystemIds: readonly number[];
  /** FR-DU-02: members of a requested use case and of no other use case. */
  readonly subgraphSystemIds: readonly number[];
  /** FR-DU-05: the imported subgraphs among `subgraphSystemIds`. */
  readonly importedSubgraphs: readonly PlannedImportedSubgraph[];
  /** FR-DU-03: links between two surviving subgraphs, see `plan`. */
  readonly dataLinkSystemIds: readonly number[];
  readonly controlLinkSystemIds: readonly number[];
}

const coversDataLink = (coverage: UsecaseCoverage, link: LinkEndpoints) =>
  !isOrphanDataLink(link, coverage);

const coversControlLink = (coverage: UsecaseCoverage, link: LinkEndpoints) =>
  !isOrphanControlLink(link, coverage);

/**
 * Works out what deleting use cases also deletes, from effective-state reads
 * only. Coverage uses the commit orphan check's own predicates, so a commit
 * cannot flag what the deletion leaves behind (design D2).
 */
export const UsecaseDeletionPlanner = {
  /**
   * - Subgraphs (FR-DU-02): every member of a requested use case that no
   *   surviving use case contains. A subgraph is deleted with its modules,
   *   which also deletes every link with an end in it.
   * - Links (FR-DU-03): every link between two surviving subgraphs that a
   *   requested use case's pair covers and no surviving use case's pair
   *   covers. A pair covers a data link in its own direction, and a control
   *   link in either direction.
   * - Imported subgraphs (FR-DU-05): the deleted subgraphs that are imported,
   *   each with the requested use cases that contain it and whether the
   *   request confirms removing it. Confirmed IDs the request does not remove
   *   are ignored.
   */
  plan(input: UsecaseDeletionPlanInput): UsecaseDeletionPlan {
    const usecaseSystemIds = unique(
      input.requestedUsecases.map(usecase => usecase.systemId),
    );
    const requestedIds = new Set(usecaseSystemIds);
    const requestedCoverage = buildUsecaseCoverage(input.requestedUsecases);
    const survivorCoverage = buildUsecaseCoverage(
      input.allUsecases.filter(usecase => !requestedIds.has(usecase.systemId)),
    );

    const subgraphSystemIds = [...requestedCoverage.subgraphSystemIds].filter(
      systemId => !survivorCoverage.subgraphSystemIds.has(systemId),
    );
    const deletedSubgraphs = new Set(subgraphSystemIds);
    const joinsSurvivors = (link: LinkEndpoints) =>
      !deletedSubgraphs.has(link.sourceSubgraphSystemId) &&
      !deletedSubgraphs.has(link.destSubgraphSystemId);

    const dataLinkSystemIds = unique(
      input.dataLinks
        .filter(
          link =>
            joinsSurvivors(link) &&
            coversDataLink(requestedCoverage, link) &&
            !coversDataLink(survivorCoverage, link),
        )
        .map(link => link.systemId),
    );
    const controlLinkSystemIds = unique(
      input.controlLinks
        .filter(
          link =>
            joinsSurvivors(link) &&
            coversControlLink(requestedCoverage, link) &&
            !coversControlLink(survivorCoverage, link),
        )
        .map(link => link.systemId),
    );

    const importedSubgraphs = subgraphSystemIds
      .filter(systemId => input.importedSubgraphSystemIds.has(systemId))
      .map(systemId => ({
        systemId,
        usecaseSystemIds: unique(
          input.requestedUsecases
            .filter(usecase => usecase.subgraphSystemIds.includes(systemId))
            .map(usecase => usecase.systemId),
        ),
        confirmed: input.confirmedImportedSubgraphSystemIds.has(systemId),
      }));

    return {
      usecaseSystemIds,
      subgraphSystemIds,
      importedSubgraphs,
      dataLinkSystemIds,
      controlLinkSystemIds,
    };
  },
} as const;

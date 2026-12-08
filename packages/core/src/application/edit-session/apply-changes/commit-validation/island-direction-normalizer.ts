/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {
  CommitProjection,
  CommitUsecaseProjectionModel,
} from '../../../ports/persistence/commit-projection-query.js';
import type {SubgraphPair} from '../../../ports/persistence/repositories/shared/links-for-pair.js';
import {USECASE_TYPE} from '../../../../domain/entities/usecase-data/usecase/usecase-type.js';
import {hasDirectedDataLink} from '../../../usecase-designer/use-case-creator/phases/island-transition/effective-graph.js';
import type {EffectiveGraph} from '../../../usecase-designer/use-case-creator/phases/island-transition/effective-graph.js';
import {computeUsecaseType} from '../../../usecase-designer/use-case-creator/shared/usecase-type-classifier.js';
import {directedPairKeyOf} from '../../../usecase-designer/use-case-creator/shared/usecase-topology.js';
import type {
  PairCorrection,
  UsecaseCorrection,
} from './commit-validation.types.js';

export interface IslandNormalizationResult {
  readonly corrections: readonly UsecaseCorrection[];
  /** `projection.after.usecases` with the corrections applied. */
  readonly correctedUsecases: readonly CommitUsecaseProjectionModel[];
}

/**
 * Check (a): flips each pair of a staged ISLAND UseCase whose data link runs
 * the other way. A pair with a data link in its own direction, or with no data
 * link at all (control only), is kept. A flip is skipped when the UseCase
 * already holds the reversed pair. Idempotent: corrected pairs are not
 * flipped again.
 */
export function normalizeIslandDirections(
  projection: CommitProjection,
  afterGraph: EffectiveGraph,
): IslandNormalizationResult {
  const scope = new Set([
    ...projection.stagedUsecaseSystemIds.created,
    ...projection.stagedUsecaseSystemIds.updated,
  ]);
  const corrections: UsecaseCorrection[] = [];
  const correctedUsecases = projection.after.usecases.map(usecase => {
    if (!scope.has(usecase.systemId) || usecase.type !== USECASE_TYPE.Island)
      return usecase;
    const correction = correctUsecase(
      usecase,
      afterGraph,
      projection.after.dataLinks,
    );
    if (correction === null) return usecase;
    corrections.push(correction.correction);
    return correction.usecase;
  });
  corrections.sort(
    (left, right) => left.usecaseSystemId - right.usecaseSystemId,
  );
  return {corrections, correctedUsecases};
}

function correctUsecase(
  usecase: CommitUsecaseProjectionModel,
  afterGraph: EffectiveGraph,
  dataLinks: CommitProjection['after']['dataLinks'],
): {
  correction: UsecaseCorrection;
  usecase: CommitUsecaseProjectionModel;
} | null {
  const storedKeys = new Set(
    usecase.pairs.map(pair => directedPairKeyOf(pair)),
  );
  const pairCorrections: PairCorrection[] = [];
  const pairs: SubgraphPair[] = usecase.pairs.map(pair => {
    const reversed: SubgraphPair = {
      sourceSubgraphSystemId: pair.destSubgraphSystemId,
      destSubgraphSystemId: pair.sourceSubgraphSystemId,
    };
    const shouldFlip =
      !hasDirectedDataLink(
        afterGraph,
        pair.sourceSubgraphSystemId,
        pair.destSubgraphSystemId,
      ) &&
      hasDirectedDataLink(
        afterGraph,
        pair.destSubgraphSystemId,
        pair.sourceSubgraphSystemId,
      ) &&
      !storedKeys.has(directedPairKeyOf(reversed));
    if (!shouldFlip) return pair;
    pairCorrections.push({
      usecaseSystemId: usecase.systemId,
      removePair: pair,
      addPair: reversed,
    });
    return reversed;
  });
  if (pairCorrections.length === 0) return null;

  const type = computeUsecaseType(usecase.subgraphSystemIds, pairs, dataLinks);
  const newType = type === usecase.type ? undefined : type;
  return {
    correction: {
      usecaseSystemId: usecase.systemId,
      pairCorrections,
      ...(newType === undefined ? {} : {newType}),
    },
    usecase: {...usecase, pairs, type},
  };
}

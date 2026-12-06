/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {SubgraphPair} from '../../../ports/persistence/repositories/shared/links-for-pair.js';
import type {UsecaseType} from '../../../../domain/entities/usecase-data/usecase/usecase-type.js';

/** One ISLAND pair flipped to the direction of its data link (check a). */
export interface PairCorrection {
  readonly usecaseSystemId: number;
  readonly removePair: SubgraphPair;
  readonly addPair: SubgraphPair;
}

export interface UsecaseCorrection {
  readonly usecaseSystemId: number;
  readonly pairCorrections: readonly PairCorrection[];
  /** The type after the corrections, when it differs from the staged type. */
  readonly newType?: UsecaseType;
}

export interface CommitValidationOutcome {
  readonly usecaseCorrections: readonly UsecaseCorrection[];
}

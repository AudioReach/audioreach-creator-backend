/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {BaseCommand} from '../../../shared/base-command.js';
import {SESSION_MODE} from '../../../shared/change-vocabulary.js';
import type {SessionMode} from '../../../shared/change-vocabulary.js';

/**
 * Deletes use cases, and everything only they use, in one transaction.
 * `confirmedImportedSubgraphSystemIds` are the imported subgraphs the user
 * confirmed removing from the file.
 */
export class DeleteUsecasesCommand extends BaseCommand {
  static override readonly requiresSession = true;
  static override readonly allowedModes: readonly SessionMode[] = [
    SESSION_MODE.Designer,
  ];

  // TODO(diff-merge-selection-dependencies): add SessionMode.DiffMerge after
  // deletes register and stage required dependency closures (design D9).
  constructor(
    public readonly usecaseSystemIds: readonly number[],
    public readonly confirmedImportedSubgraphSystemIds: readonly number[] = [],
  ) {
    super();
  }
}

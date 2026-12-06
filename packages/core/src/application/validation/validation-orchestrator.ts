/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {IssueFact} from '../../domain/issues/issue-fact.js';
import type {ValidationIssue} from '../../domain/validation/issue.js';
import type {ValidationRuleGroup} from '../../domain/validation/validation-rule.js';
import type {ValidationContextBuilder} from './validation-context-builder.js';
import type {ValidationEngine} from './validation-engine.js';

/** What one validation run found, before rendering. */
export interface ValidationRun {
  /**
   * What the rules found, after preferences, in rule order. Not rendered:
   * the caller renders the facts (design §3.2 step 5).
   */
  readonly facts: IssueFact[];
  /**
   * DATA_LOSS issues stored at upload. They already have their text and are
   * added to the report unchanged (design §3.2 step 6).
   */
  readonly storedIssues: ValidationIssue[];
}

/**
 * Runs validation for one file and rule group.
 *
 * Steps (design §3.2):
 *   1. Collect the required entity types of the group's rules
 *   2. Build the FileValidationContext, loading only those tables
 *   3–4. Run the engine: rule facts after preferences
 *   6. Load the stored DATA_LOSS issues from files.data_loss_issues
 *
 * Step 5, rendering, is done by the caller, which also builds the
 * ValidationReport.
 */
export class ValidationOrchestrator {
  constructor(
    private readonly engine: ValidationEngine,
    private readonly contextBuilder: ValidationContextBuilder,
  ) {}

  async validate(
    fileSystemId: number,
    group: ValidationRuleGroup,
  ): Promise<ValidationRun> {
    const requiredEntityTypes = this.engine.getRequiredEntityTypes(group);
    const context = await this.contextBuilder.fromDb(
      fileSystemId,
      requiredEntityTypes,
    );
    const facts = this.engine.run(context, group);
    const storedIssues =
      await this.contextBuilder.queryRepo.findStoredDataLossIssues(
        fileSystemId,
      );
    return {facts, storedIssues};
  }
}

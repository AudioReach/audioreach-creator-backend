/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {IssueFact} from '../../domain/issues/issue-fact.js';
import type {Issue} from '../issues/issue.js';
import {
  VALIDATION_RULE_GROUP,
  type ValidationRuleGroup,
} from '../../domain/validation/validation-rule.js';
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
   * The stored upload issues from `files.upload_issues`, already rendered at
   * upload (§5.9.2). Added to the report unchanged (design §3.2 step 6).
   */
  readonly storedIssues: Issue[];
}

/**
 * Runs validation for one file and rule group.
 *
 * Steps (design §3.2):
 *   1. Collect the required entity types of the group's rules
 *   2. Build the FileValidationContext, loading only those tables
 *   3–4. Run the engine: rule facts after preferences
 *   6. Load the stored upload issues from files.upload_issues
 *
 * For UPLOAD_FILE, steps 1–4 are skipped and only the stored upload issues are returned (FR-REST-001).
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
    // §5.9.2: every run returns the stored upload issues, already rendered at upload.
    const storedIssues =
      await this.contextBuilder.queryRepo.findStoredUploadIssues(fileSystemId);

    // FR-REST-001: UPLOAD_FILE runs no rules (§3.2 steps 1–5 are skipped).
    if (group === VALIDATION_RULE_GROUP.UploadFile) {
      return {facts: [], storedIssues};
    }

    const requiredEntityTypes = this.engine.getRequiredEntityTypes(group);
    const context = await this.contextBuilder.fromDb(
      fileSystemId,
      requiredEntityTypes,
    );
    const facts = this.engine.run(context, group);
    return {facts, storedIssues};
  }
}

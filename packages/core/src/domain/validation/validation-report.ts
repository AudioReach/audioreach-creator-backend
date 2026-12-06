/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {IssueCategory} from '../../shared/issues/index.js';
import type {IssueSeverity} from '../../shared/issues/index.js';

export interface ValidationSummary {
  /** Number of issues in the report. */
  total: number;
  /** Number of issues of each effective severity (after preferences). */
  bySeverity: Record<IssueSeverity, number>;
  /** Number of BLOCKING issues; any of them sets `blockedSave`. */
  blocking: number;
  /** Number of issues that are neither BLOCKING nor DATA_LOSS. */
  nonBlocking: number;
  /** Number of DATA_LOSS issues: rows the upload could not insert. */
  dataLoss: number;
}

/**
 * The fields of an issue the report reads. Rendered issues (`Issue`, built
 * by the handler, design §5.8) and stored upload issues both have them; the
 * domain cannot name `Issue`, which is in the application layer.
 */
export interface ReportableIssue {
  /** Effective severity after preferences; counted in `bySeverity`. */
  readonly severity: IssueSeverity;
  /** BLOCKING sets `blockedSave`; DATA_LOSS is counted apart from the rest. */
  readonly category?: IssueCategory;
}

export class ValidationReport<I extends ReportableIssue = ReportableIssue> {
  readonly issues: ReadonlyArray<I>;
  readonly blockedSave: boolean;
  readonly summary: ValidationSummary;

  constructor(issues: readonly I[]) {
    this.issues = issues;
    this.blockedSave = issues.some(i => i.category === IssueCategory.Blocking);
    this.summary = this.buildSummary(issues);
  }

  private buildSummary(issues: readonly I[]): ValidationSummary {
    const bySeverity: Record<IssueSeverity, number> = {
      FATAL: 0,
      ERROR: 0,
      WARNING: 0,
    };
    let blocking = 0;
    let nonBlocking = 0;
    let dataLoss = 0;
    for (const issue of issues) {
      bySeverity[issue.severity]++;
      if (issue.category === IssueCategory.Blocking) blocking++;
      else if (issue.category === IssueCategory.DataLoss) dataLoss++;
      else nonBlocking++;
    }
    return {total: issues.length, bySeverity, blocking, nonBlocking, dataLoss};
  }
}

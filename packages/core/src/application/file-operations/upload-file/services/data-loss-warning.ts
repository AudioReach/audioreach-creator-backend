/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {ValidationIssue} from '../../../../domain/validation/issue.js';
import {newInsertFailureIssue} from '../../../../domain/validation/insert-failures/insert-failure.factory.js';
import type {InsertFailureType} from '../../../../domain/validation/insert-failures/insert-failure-codes.js';
import {IssueSeverity} from '../../../../shared/issues/index.js';

/**
 * A DATA_LOSS issue at WARNING severity: the file still opens, and the user
 * is told what was not imported. (The insert-failure factory uses FATAL,
 * which the UI treats as a failed open.)
 */
export function dataLossWarning(
  type: InsertFailureType,
  systemId: number,
  detail: string,
): ValidationIssue {
  return {
    ...newInsertFailureIssue(type, systemId, detail),
    severity: IssueSeverity.Warning,
    defaultSeverity: IssueSeverity.Warning,
  };
}

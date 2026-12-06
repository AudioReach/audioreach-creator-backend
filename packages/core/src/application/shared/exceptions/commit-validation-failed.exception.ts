/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {Issue} from '../../issues/issue.js';
import {DomainException} from './domain-exception.js';

/**
 * A commit cannot be applied. Commit-time validation passes the rendered
 * issues, so the client sees every problem; internal consistency checks of
 * the apply service pass only `details`.
 */
export class CommitValidationFailedException extends DomainException {
  readonly errorCode = 'COMMIT_VALIDATION_FAILED';

  constructor(message: string, details?: unknown, issues?: readonly Issue[]) {
    super(message, details, issues);
  }
}

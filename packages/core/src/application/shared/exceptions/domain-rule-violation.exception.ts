/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {LegacyIssue} from '../../../shared/issues/issue.js';
import type {Issue} from '../../issues/issue.js';
import {DomainException} from './domain-exception.js';

/**
 * Thrown by domain handlers when one or more business rules are violated.
 *
 * Maps to HTTP 422 Unprocessable Entity via AllExceptionsFilter.
 * Carries structured issues so the client knows exactly what failed
 * and which entities are affected — e.g. one issue per blocked port.
 *
 * Use this instead of NestJS's UnprocessableEntityException so handlers in
 * @arc/core remain framework-free.
 *
 * `details` is optional data the client needs to act on the violation, for
 * example what to send back to confirm it. The API returns it as the
 * response's `details`.
 *
 * @example
 * throw new DomainRuleViolationException([
 *   IssueFactory.portCountDecreaseBlocked(portId, entityType, linkIds),
 * ]);
 */
export class DomainRuleViolationException extends DomainException {
  readonly errorCode = 'DOMAIN_RULE_VIOLATION';

  constructor(
    issues: readonly (Issue | LegacyIssue)[],
    optionalMessage?: string,
    details?: unknown,
  ) {
    const message =
      optionalMessage ?? issues[0]?.message ?? 'Domain rule violation';
    super(message, details, issues);
  }
}

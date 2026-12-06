/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {
  IssueCategory,
  SEVERITY_ORDER,
  deriveCategoryFromSeverity,
} from '../../shared/issues/index.js';
import type {IssueSeverity} from '../../shared/issues/index.js';
import type {IssueFact} from '../../domain/issues/issue-fact.js';
import {buildSuppressionKey} from '../../domain/validation/validation-preferences.js';
import type {ValidationPreferences} from '../../domain/validation/validation-preferences.js';

/**
 * Applies user preferences to one issue fact found by a rule (design §5.8).
 *
 * `defaultSeverity` is the rule's `defaultSeverity`. It is passed in because
 * a fact does not carry it; an override is compared with it.
 *
 * Order of checks:
 * 1. DATA_LOSS facts are returned as they are (cannot be suppressed or disabled).
 * 2. A fact without `impactedEntity` is returned as it is: it cannot be
 *    suppressed, and today's logic skips preferences for it.
 * 3. Fast path: no override for the code and no suppression for the entity.
 * 4. A severity override is applied when it is above `defaultSeverity`.
 * 5. BLOCKING (from the start or after the override): returned; it cannot be
 *    suppressed or disabled.
 * 6. NON_BLOCKING: a suppression of `code:entityType:systemId`, then a
 *    disabled code, drops it.
 *
 * Returns null when the fact is hidden from the report.
 */
export function applyPreferences<F extends IssueFact>(
  fact: F,
  defaultSeverity: IssueSeverity,
  preferences: ValidationPreferences,
): F | null {
  // 1. DATA_LOSS: always shown, no preferences apply
  if (fact.category === IssueCategory.DataLoss) return fact;

  // 2. No impacted entity: no suppression key can be built
  const entityType = fact.impactedEntity?.entityType;
  const systemId = fact.impactedEntity?.systemId;
  if (entityType === undefined || systemId === undefined) {
    // TODO: replace console.warn with Logger port (Logger.logWarn) once injected — see logger.interface.ts
    console.warn(
      `applyPreferences: issue ${fact.code} has no impactedEntity — preferences skipped`,
    );
    return fact;
  }

  // 3. Fast path: no code override and no instance suppression for this entity
  const pref = preferences.overrides[fact.code];
  const suppressionKey = buildSuppressionKey(fact.code, entityType, systemId);
  if (!pref && !preferences.suppressions?.[suppressionKey]) return fact;

  // 4. Apply the severity override once, only when it raises the severity
  let effectiveSeverity = defaultSeverity;
  let effectiveCategory: IssueCategory | undefined = fact.category;
  if (pref?.severityOverride) {
    const defaultIdx = SEVERITY_ORDER.indexOf(defaultSeverity);
    const overrideIdx = SEVERITY_ORDER.indexOf(pref.severityOverride);
    if (overrideIdx > defaultIdx) {
      effectiveSeverity = pref.severityOverride;
      effectiveCategory = deriveCategoryFromSeverity(effectiveSeverity);
    }
  }

  // 5. BLOCKING (original or escalated): cannot suppress or disable
  if (effectiveCategory === IssueCategory.Blocking) {
    return withSeverity(
      fact,
      defaultSeverity,
      effectiveSeverity,
      effectiveCategory,
    );
  }

  // 6. NON_BLOCKING: instance suppression, then global disable
  if (preferences.suppressions?.[suppressionKey]) return null;
  if (pref?.disabled) return null;

  return withSeverity(
    fact,
    defaultSeverity,
    effectiveSeverity,
    effectiveCategory,
  );
}

/** `fact` unchanged, or a copy with the raised severity and its category. */
function withSeverity<F extends IssueFact>(
  fact: F,
  defaultSeverity: IssueSeverity,
  severity: IssueSeverity,
  category: IssueCategory | undefined,
): F {
  // The spread loses the type parameter, so the cast restores it.
  return severity === defaultSeverity
    ? fact
    : ({...fact, severity, category} as F);
}

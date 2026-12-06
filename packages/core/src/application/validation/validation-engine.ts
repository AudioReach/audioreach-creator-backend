/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {IssueFact} from '../../domain/issues/issue-fact.js';
import type {
  ValidationRule,
  ValidationRuleGroup,
} from '../../domain/validation/validation-rule.js';
import type {FileValidationContext} from '../../domain/validation/validation-context.js';
import type {EntityType} from '../../shared/entity-type.js';
import {applyPreferences} from './preference-enforcer.js';

/**
 * Runs the rules of a group against the provided context and returns what
 * they found, after user preferences are applied (design §3.2 steps 3–4).
 *
 * Rules are stored as ValidationRule<FileValidationContext> — safe because
 * FileValidationContext extends all context profiles, so any profile-typed
 * rule is assignable here.
 */
export class ValidationEngine {
  constructor(
    private readonly rules: ReadonlyArray<
      ValidationRule<FileValidationContext>
    >,
  ) {}

  /**
   * Returns the union of requiredEntityTypes across all rules in the given group.
   * Pass this to ValidationContextBuilder.fromDb() to load only the needed DB tables.
   */
  getRequiredEntityTypes(group: ValidationRuleGroup): Set<EntityType> {
    return new Set(
      this.rules
        .filter(r => r.groups.includes(group))
        .flatMap(r => [...r.requiredEntityTypes]),
    );
  }

  /**
   * Runs every rule declaring `group` and returns their facts, in rule
   * order, after `applyPreferences`. Facts hidden by preferences are left
   * out. The caller renders the facts (design §5.8).
   */
  run(context: FileValidationContext, group: ValidationRuleGroup): IssueFact[] {
    const facts: IssueFact[] = [];
    for (const rule of this.rules) {
      if (!rule.groups.includes(group)) continue;
      for (const fact of rule.validate(context)) {
        const kept = applyPreferences(
          fact,
          rule.defaultSeverity,
          context.preferences,
        );
        if (kept !== null) facts.push(kept);
      }
    }
    return facts;
  }
}

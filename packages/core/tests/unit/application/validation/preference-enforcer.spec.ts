/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {jest} from '@jest/globals';
import {applyPreferences} from '../../../../src/application/validation/preference-enforcer.js';
import type {IssueFact} from '../../../../src/domain/issues/issue-fact.js';
import {
  EMPTY_PREFERENCES,
  buildSuppressionKey,
} from '../../../../src/domain/validation/validation-preferences.js';
import type {ValidationPreferences} from '../../../../src/domain/validation/validation-preferences.js';
import {ENTITY_TYPE} from '../../../../src/shared/entity-type.js';
import {
  IssueCategory,
  IssueSeverity,
  deriveCategoryFromSeverity,
} from '../../../../src/shared/issues/index.js';
import {ISSUE_CODE} from '../../../../src/shared/issues/operational-codes.js';

const CODE = ISSUE_CODE.CONTAINER_MISSING_PROPERTY;
const CONTAINER_SYSTEM_ID = 1;

/** A fact as a rule returns it: `severity` is the rule's default. */
function makeFact(
  severity: IssueSeverity = IssueSeverity.Warning,
  category: IssueCategory = deriveCategoryFromSeverity(severity),
): IssueFact<typeof CODE> {
  return {
    code: CODE,
    severity,
    category,
    impactedEntity: {
      entityType: ENTITY_TYPE.Container,
      systemId: CONTAINER_SYSTEM_ID,
    },
    relatedEntities: {
      property: {
        entityType: ENTITY_TYPE.ContainerPropertyDefinition,
        systemId: 0x10,
      },
    },
  };
}

function prefs(p: Partial<ValidationPreferences>): ValidationPreferences {
  return {overrides: {}, suppressions: {}, ...p};
}

const SUPPRESSION_KEY = buildSuppressionKey(
  CODE,
  ENTITY_TYPE.Container,
  CONTAINER_SYSTEM_ID,
);

describe('applyPreferences', () => {
  it('returns the same fact when no preference applies', () => {
    const fact = makeFact();
    expect(
      applyPreferences(fact, IssueSeverity.Warning, EMPTY_PREFERENCES),
    ).toBe(fact);
  });

  it('returns the same fact when only another code has a preference', () => {
    const fact = makeFact();
    const result = applyPreferences(
      fact,
      IssueSeverity.Warning,
      prefs({overrides: {'OTHER-CODE': {disabled: true}}}),
    );
    expect(result).toBe(fact);
  });

  it('keeps a DATA_LOSS fact even when its code is disabled', () => {
    const fact = makeFact(IssueSeverity.Warning, IssueCategory.DataLoss);
    const result = applyPreferences(
      fact,
      IssueSeverity.Warning,
      prefs({overrides: {[CODE]: {disabled: true}}}),
    );
    expect(result).toBe(fact);
  });

  it('drops a NON_BLOCKING fact whose code is disabled', () => {
    const result = applyPreferences(
      makeFact(),
      IssueSeverity.Warning,
      prefs({overrides: {[CODE]: {disabled: true}}}),
    );
    expect(result).toBeNull();
  });

  it('keeps a BLOCKING fact whose code is disabled', () => {
    const fact = makeFact(IssueSeverity.Error);
    const result = applyPreferences(
      fact,
      IssueSeverity.Error,
      prefs({overrides: {[CODE]: {disabled: true}}}),
    );
    expect(result).toBe(fact);
  });

  it('raises the severity when the override is above the rule default', () => {
    const result = applyPreferences(
      makeFact(),
      IssueSeverity.Warning,
      prefs({overrides: {[CODE]: {severityOverride: IssueSeverity.Error}}}),
    );
    expect(result?.severity).toBe(IssueSeverity.Error);
    expect(result?.category).toBe(IssueCategory.Blocking);
  });

  it('ignores an override below the rule default severity', () => {
    const fact = makeFact(IssueSeverity.Error);
    const result = applyPreferences(
      fact,
      IssueSeverity.Error,
      prefs({overrides: {[CODE]: {severityOverride: IssueSeverity.Warning}}}),
    );
    expect(result).toBe(fact);
  });

  it('drops a suppressed NON_BLOCKING fact (code:entityType:systemId)', () => {
    const result = applyPreferences(
      makeFact(),
      IssueSeverity.Warning,
      prefs({suppressions: {[SUPPRESSION_KEY]: {reason: 'expected'}}}),
    );
    expect(result).toBeNull();
  });

  it('keeps a suppressed BLOCKING fact', () => {
    const fact = makeFact(IssueSeverity.Error);
    const result = applyPreferences(
      fact,
      IssueSeverity.Error,
      prefs({suppressions: {[SUPPRESSION_KEY]: {}}}),
    );
    expect(result).toBe(fact);
  });

  it('ignores suppression and disable once the override makes the fact BLOCKING', () => {
    const result = applyPreferences(
      makeFact(),
      IssueSeverity.Warning,
      prefs({
        overrides: {
          [CODE]: {severityOverride: IssueSeverity.Error, disabled: true},
        },
        suppressions: {[SUPPRESSION_KEY]: {}},
      }),
    );
    expect(result?.severity).toBe(IssueSeverity.Error);
    expect(result?.category).toBe(IssueCategory.Blocking);
  });

  it('keeps a fact without an impactedEntity, which cannot be suppressed', () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const fact: IssueFact<typeof CODE> = {
      code: CODE,
      severity: IssueSeverity.Warning,
      category: IssueCategory.NonBlocking,
      relatedEntities: {
        property: {
          entityType: ENTITY_TYPE.ContainerPropertyDefinition,
          systemId: 0x10,
        },
      },
    };
    const result = applyPreferences(
      fact,
      IssueSeverity.Warning,
      prefs({overrides: {[CODE]: {disabled: true}}}),
    );
    expect(result).toBe(fact);
    warn.mockRestore();
  });
});

/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {ValidationEngine} from '../../../../src/application/validation/validation-engine.js';
import type {IssueFact} from '../../../../src/domain/issues/issue-fact.js';
import type {FileValidationContext} from '../../../../src/domain/validation/validation-context.js';
import {EMPTY_PREFERENCES} from '../../../../src/domain/validation/validation-preferences.js';
import type {ValidationPreferences} from '../../../../src/domain/validation/validation-preferences.js';
import {VALIDATION_RULE_GROUP} from '../../../../src/domain/validation/validation-rule.js';
import type {
  ValidationRule,
  ValidationRuleGroup,
} from '../../../../src/domain/validation/validation-rule.js';
import {ENTITY_TYPE} from '../../../../src/shared/entity-type.js';
import type {EntityType} from '../../../../src/shared/entity-type.js';
import {
  IssueCategory,
  IssueSeverity,
  deriveCategoryFromSeverity,
} from '../../../../src/shared/issues/index.js';
import {ISSUE_CODE} from '../../../../src/shared/issues/operational-codes.js';

const CODE = ISSUE_CODE.CONTAINER_MISSING_PROPERTY;

function makeContext(
  preferences: ValidationPreferences = EMPTY_PREFERENCES,
): FileValidationContext {
  return {fileSystemId: 1, preferences} as FileValidationContext;
}

/** A fact about container `containerSystemId`; the ID tells facts apart. */
function makeFact(
  containerSystemId: number,
  severity: IssueSeverity = IssueSeverity.Warning,
): IssueFact {
  return {
    code: CODE,
    severity,
    category: deriveCategoryFromSeverity(severity),
    impactedEntity: {
      entityType: ENTITY_TYPE.Container,
      systemId: containerSystemId,
    },
    relatedEntities: {
      property: {
        entityType: ENTITY_TYPE.ContainerPropertyDefinition,
        systemId: 0x10,
      },
    },
  };
}

function makeRule(
  groups: ValidationRuleGroup[],
  facts: IssueFact[],
  options: {
    defaultSeverity?: IssueSeverity;
    requiredEntityTypes?: EntityType[];
  } = {},
): ValidationRule<FileValidationContext> {
  return {
    code: CODE,
    defaultSeverity: options.defaultSeverity ?? IssueSeverity.Warning,
    groups,
    requiredEntityTypes: options.requiredEntityTypes ?? [],
    validate: () => facts,
  };
}

const {UploadFile, SaveFile} = VALIDATION_RULE_GROUP;

describe('ValidationEngine', () => {
  it('returns the facts of every rule in the group, in rule order', () => {
    const engine = new ValidationEngine([
      makeRule([SaveFile], [makeFact(1)]),
      makeRule([SaveFile], [makeFact(2), makeFact(3)]),
    ]);

    const facts = engine.run(makeContext(), SaveFile);

    expect(facts.map(f => f.impactedEntity?.systemId)).toEqual([1, 2, 3]);
  });

  it('runs only the rules of the requested group', () => {
    const engine = new ValidationEngine([
      makeRule([UploadFile], [makeFact(1)]),
      makeRule([SaveFile], [makeFact(2)]),
    ]);

    const facts = engine.run(makeContext(), SaveFile);

    expect(facts.map(f => f.impactedEntity?.systemId)).toEqual([2]);
  });

  it('runs a rule that belongs to more than one group in each of them', () => {
    const engine = new ValidationEngine([
      makeRule([UploadFile, SaveFile], [makeFact(1)]),
    ]);

    expect(engine.run(makeContext(), UploadFile)).toHaveLength(1);
    expect(engine.run(makeContext(), SaveFile)).toHaveLength(1);
  });

  it('drops a NON_BLOCKING fact whose code is disabled', () => {
    const engine = new ValidationEngine([makeRule([SaveFile], [makeFact(1)])]);
    const context = makeContext({
      overrides: {[CODE]: {disabled: true}},
      suppressions: {},
    });

    expect(engine.run(context, SaveFile)).toEqual([]);
  });

  it('compares a severity override with the rule default severity', () => {
    const fact = makeFact(1, IssueSeverity.Error);
    const engine = new ValidationEngine([
      makeRule([SaveFile], [fact], {defaultSeverity: IssueSeverity.Error}),
    ]);
    const context = makeContext({
      overrides: {[CODE]: {severityOverride: IssueSeverity.Warning}},
      suppressions: {},
    });

    const [kept] = engine.run(context, SaveFile);

    expect(kept.severity).toBe(IssueSeverity.Error);
    expect(kept.category).toBe(IssueCategory.Blocking);
  });

  it('returns no facts when there are no rules', () => {
    expect(new ValidationEngine([]).run(makeContext(), SaveFile)).toEqual([]);
  });

  it('returns no facts when no rule is in the group', () => {
    const engine = new ValidationEngine([
      makeRule([UploadFile], [makeFact(1)]),
    ]);

    expect(engine.run(makeContext(), SaveFile)).toEqual([]);
  });

  it('unions the required entity types of the rules in the group', () => {
    const engine = new ValidationEngine([
      makeRule([SaveFile], [], {requiredEntityTypes: [ENTITY_TYPE.Container]}),
      makeRule([SaveFile], [], {requiredEntityTypes: [ENTITY_TYPE.SpfModule]}),
      makeRule([UploadFile], [], {requiredEntityTypes: [ENTITY_TYPE.DataLink]}),
    ]);

    expect(engine.getRequiredEntityTypes(SaveFile)).toEqual(
      new Set([ENTITY_TYPE.Container, ENTITY_TYPE.SpfModule]),
    );
  });
});

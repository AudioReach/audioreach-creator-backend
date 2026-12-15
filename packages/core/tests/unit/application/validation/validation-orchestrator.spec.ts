/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {jest} from '@jest/globals';
import {ValidationOrchestrator} from '../../../../src/application/validation/validation-orchestrator.js';
import {ValidationEngine} from '../../../../src/application/validation/validation-engine.js';
import {ValidationContextBuilder} from '../../../../src/application/validation/validation-context-builder.js';
import type {ValidationQueryRepository} from '../../../../src/application/ports/persistence/repositories/validation/validation-query.repository.js';
import type {IssueFact} from '../../../../src/domain/issues/issue-fact.js';
import type {Issue} from '../../../../src/application/issues/issue.js';
import type {FileValidationContext} from '../../../../src/domain/validation/validation-context.js';
import {EMPTY_PREFERENCES} from '../../../../src/domain/validation/validation-preferences.js';
import {VALIDATION_RULE_GROUP} from '../../../../src/domain/validation/validation-rule.js';
import type {ValidationRule} from '../../../../src/domain/validation/validation-rule.js';
import {ENTITY_TYPE} from '../../../../src/shared/entity-type.js';
import {
  IssueCategory,
  IssueSeverity,
} from '../../../../src/shared/issues/index.js';
import {ISSUE_CODE} from '../../../../src/shared/issues/operational-codes.js';

const FACT: IssueFact = {
  code: ISSUE_CODE.CONTAINER_MISSING_PROPERTY,
  severity: IssueSeverity.Error,
  category: IssueCategory.Blocking,
  impactedEntity: {entityType: ENTITY_TYPE.Container, systemId: 1},
  relatedEntities: {
    property: {
      entityType: ENTITY_TYPE.ContainerPropertyDefinition,
      systemId: 0x10,
    },
  },
};

const STORED_ISSUE = {
  code: ISSUE_CODE.INSERT_FAILURE_SPF_MODULE,
  name: ISSUE_CODE.INSERT_FAILURE_SPF_MODULE,
  message: 'Module row was not inserted.',
  defaultSeverity: IssueSeverity.Warning,
  severity: IssueSeverity.Warning,
  category: IssueCategory.DataLoss,
  fixOptions: [],
  impactedEntity: {entityType: ENTITY_TYPE.SpfModule, systemId: 1},
  impactedUsecases: [],
} as unknown as Issue;

const RULE: ValidationRule<FileValidationContext> = {
  code: ISSUE_CODE.CONTAINER_MISSING_PROPERTY,
  defaultSeverity: IssueSeverity.Error,
  groups: [VALIDATION_RULE_GROUP.SaveFile],
  requiredEntityTypes: [],
  validate: () => [FACT],
};

function makeMockQueryRepo(
  storedIssues: Issue[] = [],
): ValidationQueryRepository {
  return {
    findModulesByFile: jest.fn().mockResolvedValue([]),
    findUsecasesByFile: jest.fn().mockResolvedValue([]),
    findSubgraphsByFile: jest.fn().mockResolvedValue([]),
    findDataLinksByFile: jest.fn().mockResolvedValue([]),
    findControlLinksByFile: jest.fn().mockResolvedValue([]),
    findDefinitionsByFile: jest.fn().mockResolvedValue([]),
    findContainersByFile: jest.fn().mockResolvedValue([]),
    findContainerPropertyDefinitionsByFile: jest.fn().mockResolvedValue([]),
    getPreferences: jest.fn().mockResolvedValue(EMPTY_PREFERENCES),
    findStoredUploadIssues: jest.fn().mockResolvedValue(storedIssues),
  } as unknown as ValidationQueryRepository;
}

describe('ValidationOrchestrator', () => {
  it('returns the rule facts and the stored data-loss issues apart', async () => {
    const orchestrator = new ValidationOrchestrator(
      new ValidationEngine([RULE]),
      new ValidationContextBuilder(makeMockQueryRepo([STORED_ISSUE])),
    );

    const run = await orchestrator.validate(1, VALIDATION_RULE_GROUP.SaveFile);

    expect(run.facts).toEqual([FACT]);
    expect(run.storedIssues).toEqual([STORED_ISSUE]);
  });

  it('returns no facts and no stored issues for a clean file', async () => {
    const orchestrator = new ValidationOrchestrator(
      new ValidationEngine([]),
      new ValidationContextBuilder(makeMockQueryRepo([])),
    );

    const run = await orchestrator.validate(
      1,
      VALIDATION_RULE_GROUP.UploadFile,
    );

    expect(run.facts).toEqual([]);
    expect(run.storedIssues).toEqual([]);
  });

  it('UPLOAD_FILE runs no rules and returns only the stored upload issues (FR-REST-001)', async () => {
    const validate = jest.fn(() => [FACT]);
    const uploadRule: ValidationRule<FileValidationContext> = {
      code: ISSUE_CODE.CONTAINER_MISSING_PROPERTY,
      defaultSeverity: IssueSeverity.Error,
      groups: [VALIDATION_RULE_GROUP.UploadFile],
      requiredEntityTypes: [ENTITY_TYPE.Container],
      validate,
    };
    const queryRepo = makeMockQueryRepo([STORED_ISSUE]);
    const orchestrator = new ValidationOrchestrator(
      new ValidationEngine([uploadRule]),
      new ValidationContextBuilder(queryRepo),
    );

    const run = await orchestrator.validate(
      7,
      VALIDATION_RULE_GROUP.UploadFile,
    );

    expect(run.facts).toEqual([]);
    expect(run.storedIssues).toEqual([STORED_ISSUE]);
    expect(queryRepo.findStoredUploadIssues).toHaveBeenCalledWith(7);
    expect(validate).not.toHaveBeenCalled();
    expect(queryRepo.findContainersByFile).not.toHaveBeenCalled();
  });

  it('SAVE_FILE still runs the rules and returns the stored upload issues apart', async () => {
    const queryRepo = makeMockQueryRepo([STORED_ISSUE]);
    const orchestrator = new ValidationOrchestrator(
      new ValidationEngine([RULE]),
      new ValidationContextBuilder(queryRepo),
    );

    const run = await orchestrator.validate(7, VALIDATION_RULE_GROUP.SaveFile);

    expect(run.facts).toEqual([FACT]);
    expect(run.storedIssues).toEqual([STORED_ISSUE]);
  });
});

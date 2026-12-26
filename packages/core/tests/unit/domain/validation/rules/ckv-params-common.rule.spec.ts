/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {describe, it, expect} from '@jest/globals';
import {
  CkvParamsCommonRule,
  buildCkvParamsNotCommonFact,
} from '../../../../../src/domain/validation/rules/module/ckv-params-common.rule.js';
import {IssueSeverity} from '../../../../../src/shared/issues/index.js';
import {ISSUE_CODE} from '../../../../../src/shared/issues/operational-codes.js';
import {ENTITY_TYPE} from '../../../../../src/shared/entity-type.js';
import {FIX_COMMAND_TYPE} from '../../../../../src/domain/validation/fix-command-types.js';
import {VALIDATION_RULE_GROUP} from '../../../../../src/domain/validation/validation-rule.js';
import {EMPTY_PREFERENCES} from '../../../../../src/domain/validation/validation-preferences.js';
import type {ModuleValidationContext} from '../../../../../src/domain/validation/validation-context.js';
import type {SpfModule} from '../../../../../src/domain/entities/usecase-data/module/spf-module.js';

const MODULE_ID = 0x50;

function makeModule(
  policy: number[],
  ckvSystemIds: number[],
  systemId = MODULE_ID,
): SpfModule {
  return {
    systemId,
    ckvSupportedParameterSystemIds: policy,
    ckvs: ckvSystemIds.map(id => ({systemId: id})),
  } as unknown as SpfModule;
}

function makeContext(
  modules: SpfModule[],
  ckvParams: [number, number[]][],
): ModuleValidationContext {
  return {
    fileSystemId: 1,
    preferences: EMPTY_PREFERENCES,
    modules,
    definitions: new Map(),
    modulesBySystemId: new Map(modules.map(m => [m.systemId, m])),
    usecasesByModuleSystemId: new Map(),
    ckvParameterSystemIds: new Map(ckvParams),
  };
}

const paramRef = (systemId: number) => ({
  entityType: ENTITY_TYPE.SpfModuleParameterDefinition,
  systemId,
});

describe('CkvParamsCommonRule (REQ-POL-VAL-02)', () => {
  const rule = new CkvParamsCommonRule();

  it('runs in the SAVE_FILE group on SpfModules', () => {
    expect(rule.groups).toEqual([VALIDATION_RULE_GROUP.SaveFile]);
    expect(rule.requiredEntityTypes).toEqual([ENTITY_TYPE.SpfModule]);
    expect(rule.code).toBe(ISSUE_CODE.MODULE_CKV_PARAMS_NOT_COMMON);
  });

  it('is clean when every CKV carries exactly the policy', () => {
    const context = makeContext(
      [makeModule([1, 2], [10, 11])],
      [
        [10, [2, 1]],
        [11, [1, 2]],
      ],
    );
    expect(rule.validate(context)).toEqual([]);
  });

  it('reports a CKV missing policy parameters, with the add fix (REQ-POL-VAL-03)', () => {
    const context = makeContext(
      [makeModule([1, 2, 3], [10, 11])],
      [
        [10, [1, 2, 3]],
        [11, [2]],
      ],
    );
    const moduleRef = {entityType: ENTITY_TYPE.SpfModule, systemId: MODULE_ID};
    expect(rule.validate(context)).toEqual([
      {
        code: ISSUE_CODE.MODULE_CKV_PARAMS_NOT_COMMON,
        severity: IssueSeverity.Warning,
        category: expect.any(String),
        impactedEntity: moduleRef,
        impactedUsecases: [],
        relatedEntities: {
          ckv: {entityType: ENTITY_TYPE.Ckv, systemId: 11},
          missingParameters: [paramRef(1), paramRef(3)],
        },
        fixOptions: [
          {
            id: 'add-missing-parameters',
            kind: 'ADD_MISSING_PARAMETERS',
            commandType: FIX_COMMAND_TYPE.AddCkvParameters,
            commandPayload: {
              spfModuleSystemId: String(MODULE_ID),
              parameterSystemIds: ['1', '3'],
            },
            requiredClientInputs: [],
            relatedEntities: {module: moduleRef},
          },
        ],
      },
    ]);
  });

  it('reports a zero CKV with no payload rows as missing the whole policy', () => {
    const context = makeContext([makeModule([1, 2], [10])], []);
    const [fact] = rule.validate(context);
    expect(fact.relatedEntities.ckv.systemId).toBe(10);
    expect(fact.relatedEntities.missingParameters).toEqual([
      paramRef(1),
      paramRef(2),
    ]);
  });

  it('reports extra parameters without a fix option (REQ-POL-VAL-04)', () => {
    const context = makeContext([makeModule([1], [10])], [[10, [1, 5]]]);
    const [fact] = rule.validate(context);
    expect(fact.relatedEntities).toEqual({
      ckv: {entityType: ENTITY_TYPE.Ckv, systemId: 10},
      missingParameters: [],
      extraParameters: [paramRef(5)],
    });
    expect(fact.fixOptions).toEqual([]);
  });

  it('skips a module whose policy is empty', () => {
    const context = makeContext([makeModule([], [10])], [[10, [1]]]);
    expect(rule.validate(context)).toEqual([]);
  });

  it('emits one fact per mismatching CKV across modules', () => {
    const context = makeContext(
      [makeModule([1], [10, 11]), makeModule([2], [20], 0x51)],
      [
        [10, []],
        [11, []],
        [20, []],
      ],
    );
    const facts = rule.validate(context);
    expect(facts.map(f => f.relatedEntities.ckv.systemId)).toEqual([
      10, 11, 20,
    ]);
    expect(facts.map(f => f.impactedEntity?.systemId)).toEqual([
      MODULE_ID,
      MODULE_ID,
      0x51,
    ]);
  });
});

describe('buildCkvParamsNotCommonFact', () => {
  it('omits extraParameters when empty', () => {
    const fact = buildCkvParamsNotCommonFact({
      module: {entityType: ENTITY_TYPE.SpfModule, systemId: 1},
      ckv: {entityType: ENTITY_TYPE.Ckv, systemId: 2},
      missingParameters: [paramRef(3)],
      extraParameters: [],
    });
    expect('extraParameters' in fact.relatedEntities).toBe(false);
  });
});

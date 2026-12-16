/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {ZeroCkvMixRule} from '../../../../../src/domain/validation/rules/module/zero-ckv-mix.rule.js';
import {
  IssueSeverity,
  IssueCategory,
} from '../../../../../src/shared/issues/index.js';
import {ISSUE_CODE} from '../../../../../src/shared/issues/operational-codes.js';
import {ENTITY_TYPE} from '../../../../../src/shared/entity-type.js';
import {VALIDATION_RULE_GROUP} from '../../../../../src/domain/validation/validation-rule.js';
import {EMPTY_PREFERENCES} from '../../../../../src/domain/validation/validation-preferences.js';
import type {ModuleValidationContext} from '../../../../../src/domain/validation/validation-context.js';
import type {SpfModule} from '../../../../../src/domain/entities/usecase-data/module/spf-module.js';
import {KvData} from '../../../../../src/domain/entities/common/entities/kv-data.js';

function makeKv(systemId: number, valueDefinitionSystemIds: number[]): KvData {
  return new KvData({systemId, valueDefinitionSystemIds, uiPersistence: null});
}

function makeModule(systemId: number, ckvs: KvData[]): SpfModule {
  return {systemId, ckvs} as unknown as SpfModule;
}

function makeContext(modules: SpfModule[]): ModuleValidationContext {
  return {
    fileSystemId: 1,
    preferences: EMPTY_PREFERENCES,
    modules,
    definitions: new Map(),
    modulesBySystemId: new Map(modules.map(m => [m.systemId, m])),
    usecasesByModuleSystemId: new Map(),
    ckvParameterSystemIds: new Map(),
  };
}

/** The fact the rule returns for `moduleSystemId` with zero-key CKV `ckvSystemId`. */
function expectedFact(
  moduleSystemId: number,
  ckvSystemId: number,
  nonZeroCount: number,
) {
  const moduleRef = {
    entityType: ENTITY_TYPE.SpfModule,
    systemId: moduleSystemId,
  };
  return {
    code: ISSUE_CODE.MODULE_ZERO_CKV_MIX,
    severity: IssueSeverity.Error,
    category: IssueCategory.Blocking,
    impactedEntity: moduleRef,
    impactedUsecases: [],
    relatedEntities: {
      zeroKeyCkv: {entityType: ENTITY_TYPE.Ckv, systemId: ckvSystemId},
    },
    params: {nonZeroCount},
    fixOptions: [
      {
        id: 'remove-zero-ckv',
        kind: 'REMOVE_ZERO_CKV',
        commandType: 'RemoveCkvsCommand',
        commandPayload: {
          spfModuleSystemId: String(moduleSystemId),
          ckvSystemIds: [String(ckvSystemId)],
        },
        requiredClientInputs: [],
        relatedEntities: {module: moduleRef},
      },
    ],
  };
}

describe('ZeroCkvMixRule', () => {
  const rule = new ZeroCkvMixRule();

  it('should be in SAVE_FILE group only', () => {
    expect(rule.groups).toEqual([VALIDATION_RULE_GROUP.SaveFile]);
  });

  it('should require SpfModule entity type only', () => {
    expect(rule.requiredEntityTypes).toEqual([ENTITY_TYPE.SpfModule]);
  });

  it('should return no fact when module has no CKVs', () => {
    expect(rule.validate(makeContext([makeModule(1, [])]))).toEqual([]);
  });

  it('should return no fact when module has only a zero-key CKV', () => {
    const context = makeContext([makeModule(1, [makeKv(10, [])])]);
    expect(rule.validate(context)).toEqual([]);
  });

  it('should return no fact when module has only non-zero CKV entries', () => {
    const context = makeContext([
      makeModule(1, [makeKv(10, [100]), makeKv(11, [101])]),
    ]);
    expect(rule.validate(context)).toEqual([]);
  });

  it('should return an ARC-MOD-005 fact with the remove fix option, without message text', () => {
    const context = makeContext([
      makeModule(1, [makeKv(10, []), makeKv(11, [100]), makeKv(12, [101])]),
    ]);

    expect(rule.validate(context)).toEqual([expectedFact(1, 10, 2)]);
  });

  it('should return one fact per mixed module', () => {
    const context = makeContext([
      makeModule(1, [makeKv(10, []), makeKv(11, [100])]),
      makeModule(2, [makeKv(20, [100])]),
      makeModule(3, [makeKv(30, [101]), makeKv(31, [])]),
    ]);

    expect(rule.validate(context)).toEqual([
      expectedFact(1, 10, 1),
      expectedFact(3, 31, 1),
    ]);
  });
});

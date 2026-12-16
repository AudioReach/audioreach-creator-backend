/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {describe, it, expect} from '@jest/globals';
import {buildCkvPolicyUploadIssues} from '../../../../../../src/application/file-operations/upload-file/services/ckv-policy-upload-issues.js';
import {applyDerivedCkvPolicy} from '../../../../../../src/application/file-operations/upload-file/services/entity-builders/spf-module-builder.js';
import {SpfModule} from '../../../../../../src/domain/entities/usecase-data/module/spf-module.js';
import {KvData} from '../../../../../../src/domain/entities/common/entities/kv-data.js';
import {ModuleParameterData} from '../../../../../../src/domain/entities/common/value-objects/module-parameter-data.js';
import type {SpfModuleDefinition} from '../../../../../../src/domain/entities/definitions/spf-module/spf-module-definition.js';
import type {KeyDefinition} from '../../../../../../src/domain/entities/definitions/key-value/key-definition.js';
import {asSystemId} from '../../../../../../src/shared/types/branded-ids.js';
import {ISSUE_CODE} from '../../../../../../src/shared/issues/operational-codes.js';
import {IssueSeverity} from '../../../../../../src/shared/issues/index.js';
import {FIX_COMMAND_TYPE} from '../../../../../../src/domain/validation/fix-command-types.js';
import {ENTITY_TYPE} from '../../../../../../src/shared/entity-type.js';

const DEF_ID = 1;
const P_GAIN = 101;
const P_MUTE = 102;
const SR_48K = 501;

function makeCkv(
  systemId: number,
  valueIds: number[],
  paramIds: number[],
): KvData {
  const ckv = new KvData({
    systemId,
    valueDefinitionSystemIds: valueIds,
    uiPersistence: null,
  });
  for (const id of paramIds) {
    ckv.addParameterPayload(
      new ModuleParameterData(asSystemId(id), new Uint8Array([0])),
    );
  }
  return ckv;
}

function makeModule(ckvs: KvData[], alias = 'mic-proc'): SpfModule {
  const module = new SpfModule({
    systemId: 0x50,
    naturalId: 0x4001,
    alias,
    definitionSystemId: DEF_ID,
    containerSystemId: 2,
    subgraphSystemId: 3,
    fileSystemId: 9,
    dataPorts: [],
    controlPorts: [],
  });
  for (const ckv of ckvs) module.addModuleCkv(ckv);
  return module;
}

const definitions = [
  {
    systemId: DEF_ID,
    name: 'MFC',
    parameters: [
      {systemId: P_GAIN, name: 'GAIN', naturalId: 0x10},
      {systemId: P_MUTE, name: 'MUTE', naturalId: 0x11},
    ],
  },
] as unknown as SpfModuleDefinition[];

const keys = [
  {
    name: 'SampleRate',
    naturalId: 0xa,
    values: [{systemId: SR_48K, name: '48k', naturalId: 0x1}],
  },
] as unknown as KeyDefinition[];

describe('applyDerivedCkvPolicy (REQ-POL-UP-01, REQ-POL-UP-03)', () => {
  it('sets the policy to the union of the CKV parameters', () => {
    const module = makeModule([
      makeCkv(10, [SR_48K], [P_MUTE]),
      makeCkv(11, [], [P_GAIN]),
    ]);
    applyDerivedCkvPolicy(module);
    expect(module.ckvSupportedParameterSystemIds).toEqual([P_GAIN, P_MUTE]);
  });

  it('sets an empty policy on a module with no CKVs', () => {
    const module = makeModule([]);
    applyDerivedCkvPolicy(module);
    expect(module.ckvSupportedParameterSystemIds).toEqual([]);
  });

  it('leaves the payloads untouched (D1)', () => {
    const ckv = makeCkv(10, [SR_48K], [P_MUTE]);
    const module = makeModule([ckv, makeCkv(11, [], [P_GAIN])]);
    applyDerivedCkvPolicy(module);
    expect(ckv.parameterPayloads.map(p => p.paramDefintionSystemId)).toEqual([
      P_MUTE,
    ]);
  });
});

describe('buildCkvPolicyUploadIssues (REQ-POL-VAL-01)', () => {
  it('returns no issues when every CKV carries the policy', () => {
    const module = makeModule([
      makeCkv(10, [SR_48K], [P_GAIN, P_MUTE]),
      makeCkv(11, [], [P_MUTE, P_GAIN]),
    ]);
    applyDerivedCkvPolicy(module);
    expect(buildCkvPolicyUploadIssues([module], definitions, keys)).toEqual([]);
  });

  it('warns per CKV missing parameters, named from the parsed definitions', () => {
    const module = makeModule([
      makeCkv(10, [SR_48K], [P_GAIN]),
      makeCkv(11, [], [P_GAIN, P_MUTE]),
    ]);
    applyDerivedCkvPolicy(module);

    const issues = buildCkvPolicyUploadIssues([module], definitions, keys);

    expect(issues).toHaveLength(1);
    const [issue] = issues;
    expect(issue.code).toBe(ISSUE_CODE.MODULE_CKV_PARAMS_NOT_COMMON);
    expect(issue.severity).toBe(IssueSeverity.Warning);
    expect(issue.message).toBe(
      "CKV [SampleRate:48k] of Module 'mic-proc' (0x00004001) is missing " +
        "1 parameter(s) of the module's CKV parameter list. " +
        'Every CKV of a module must carry the same parameters.',
    );
    expect(issue.impactedEntity).toEqual({
      entityType: ENTITY_TYPE.SpfModule,
      systemId: 0x50,
      displayName: "Module 'mic-proc' (0x00004001)",
    });
    expect(issue.impactedUsecases).toEqual([]);
    expect(issue.fixOptions).toEqual([
      expect.objectContaining({
        systemId: 'add-missing-parameters',
        commandType: FIX_COMMAND_TYPE.AddCkvParameters,
        commandPayload: {
          spfModuleSystemId: String(0x50),
          parameterSystemIds: [String(P_MUTE)],
        },
      }),
    ]);
  });

  it('names a zero CKV with empty brackets', () => {
    const module = makeModule([
      makeCkv(10, [SR_48K], [P_GAIN]),
      makeCkv(11, [], []),
    ]);
    applyDerivedCkvPolicy(module);
    const [issue] = buildCkvPolicyUploadIssues([module], definitions, keys);
    expect(issue.message).toMatch(/^CKV \[\] of Module 'mic-proc'/);
  });

  it('falls back to systemIds when a value or definition is unknown', () => {
    const module = makeModule([
      makeCkv(10, [999], [P_GAIN]),
      makeCkv(11, [], [P_GAIN, P_MUTE]),
    ]);
    applyDerivedCkvPolicy(module);
    const [issue] = buildCkvPolicyUploadIssues([module], [], keys);
    expect(issue.message).toMatch(/^CKV with systemId: 0x0000000A /);
  });

  it('skips modules with an empty policy', () => {
    const module = makeModule([makeCkv(11, [], [])]);
    applyDerivedCkvPolicy(module);
    expect(buildCkvPolicyUploadIssues([module], definitions, keys)).toEqual([]);
  });
});

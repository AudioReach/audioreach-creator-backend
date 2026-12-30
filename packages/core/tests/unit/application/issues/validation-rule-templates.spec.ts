/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {describe, it, expect} from '@jest/globals';
import {IssueRenderer} from '../../../../src/application/issues/issue-renderer.js';
import type {EntityRef} from '../../../../src/domain/identity/entity-identity.js';
import type {IssueFact} from '../../../../src/domain/issues/issue-fact.js';
import {FIX_COMMAND_TYPE} from '../../../../src/domain/validation/fix-command-types.js';
import {ISSUE_CODE} from '../../../../src/shared/issues/operational-codes.js';
import {
  IssueCategory,
  IssueSeverity,
} from '../../../../src/shared/issues/severity.js';

// Template tests for the validation rule codes (design §5.8, §14). Every
// reference that should show a name carries its identity, so the facts are
// rendered without reads.

const MODULE: EntityRef<'SpfModule'> = {
  entityType: 'SpfModule',
  systemId: 0x50,
  identity: {alias: 'mic-proc', definitionName: 'MFC', naturalId: 0x4001},
};
const ZERO_KEY_CKV: EntityRef<'Ckv'> = {entityType: 'Ckv', systemId: 0x10};
const CONTAINER: EntityRef<'Container'> = {
  entityType: 'Container',
  systemId: 1,
  identity: {naturalId: 0x3e8},
};
const PROPERTY: EntityRef<'ContainerPropertyDefinition'> = {
  entityType: 'ContainerPropertyDefinition',
  systemId: 10,
  identity: {name: 'prop-10', naturalId: 0x64},
};

describe('validation rule templates', () => {
  describe('ARC-MOD-005', () => {
    const fact: IssueFact = {
      code: ISSUE_CODE.MODULE_ZERO_CKV_MIX,
      severity: IssueSeverity.Error,
      category: IssueCategory.Blocking,
      impactedEntity: MODULE,
      relatedEntities: {zeroKeyCkv: ZERO_KEY_CKV},
      params: {nonZeroCount: 2},
      fixOptions: [
        {
          id: 'remove-zero-ckv',
          kind: 'REMOVE_ZERO_CKV',
          commandType: FIX_COMMAND_TYPE.RemoveCkvs,
          commandPayload: {spfModuleSystemId: '80', ckvSystemIds: ['16']},
          requiredClientInputs: [],
          relatedEntities: {module: MODULE},
        },
      ],
    };

    it('names the module and counts its non-zero CKV entries', () => {
      const [issue] = IssueRenderer.renderWithoutReads([fact]);
      expect(issue.message).toBe(
        "Module 'mic-proc' (0x00004001) has a zero-key CKV entry " +
          'alongside 2 non-zero CKV entries.',
      );
    });

    it('names the module in the remove fix option', () => {
      const [issue] = IssueRenderer.renderWithoutReads([fact]);
      expect(issue.fixOptions?.map(option => option.description)).toEqual([
        "Remove the zero-key CKV entry from Module 'mic-proc' (0x00004001).",
      ]);
    });
  });

  describe('ARC-MOD-006', () => {
    const CKV: EntityRef<'Ckv'> = {
      entityType: 'Ckv',
      systemId: 0x11,
      identity: {
        module: MODULE,
        values: [
          {
            key: {name: 'SampleRate', naturalId: 0xa},
            value: {name: '48k', naturalId: 0x1},
          },
        ],
      },
    };
    const ZERO_CKV: EntityRef<'Ckv'> = {
      entityType: 'Ckv',
      systemId: 0x12,
      identity: {module: MODULE, values: []},
    };
    const param = (
      systemId: number,
    ): EntityRef<'SpfModuleParameterDefinition'> => ({
      entityType: 'SpfModuleParameterDefinition',
      systemId,
      identity: {name: `p${systemId}`, naturalId: systemId},
    });
    const fact = (
      ckv: EntityRef<'Ckv'>,
      missing: number[],
      extra?: number[],
    ): IssueFact => ({
      code: ISSUE_CODE.MODULE_CKV_PARAMS_NOT_COMMON,
      severity: IssueSeverity.Warning,
      category: IssueCategory.NonBlocking,
      impactedEntity: MODULE,
      relatedEntities: {
        ckv,
        missingParameters: missing.map(param),
        ...(extra ? {extraParameters: extra.map(param)} : {}),
      },
      fixOptions:
        missing.length > 0
          ? [
              {
                id: 'add-missing-parameters',
                kind: 'ADD_MISSING_PARAMETERS',
                commandType: FIX_COMMAND_TYPE.AddCkvParameters,
                commandPayload: {
                  spfModuleSystemId: String(MODULE.systemId),
                  parameterSystemIds: missing.map(String),
                },
                requiredClientInputs: [],
                relatedEntities: {module: MODULE},
              },
            ]
          : [],
    });

    it('names the CKV by key:value pairs and counts the missing parameters', () => {
      const [issue] = IssueRenderer.renderWithoutReads([fact(CKV, [1, 2])]);
      expect(issue.message).toBe(
        "CKV [SampleRate:48k] of Module 'mic-proc' (0x00004001) is missing " +
          "2 parameter(s) of the module's CKV parameter list. " +
          'Every CKV of a module must carry the same parameters.',
      );
    });

    it('names a zero CKV with empty brackets', () => {
      const [issue] = IssueRenderer.renderWithoutReads([fact(ZERO_CKV, [1])]);
      expect(issue.message).toMatch(
        /^CKV \[\] of Module 'mic-proc' \(0x00004001\) is missing 1 parameter\(s\)/,
      );
    });

    it('reports extra parameters alone', () => {
      const [issue] = IssueRenderer.renderWithoutReads([fact(CKV, [], [3])]);
      expect(issue.message).toBe(
        "CKV [SampleRate:48k] of Module 'mic-proc' (0x00004001) carries " +
          "1 parameter(s) outside the module's CKV parameter list. " +
          'Every CKV of a module must carry the same parameters.',
      );
      expect(issue.fixOptions ?? []).toEqual([]);
    });

    it('reports missing and extra parameters together', () => {
      const [issue] = IssueRenderer.renderWithoutReads([
        fact(CKV, [1], [3, 4]),
      ]);
      expect(issue.message).toBe(
        "CKV [SampleRate:48k] of Module 'mic-proc' (0x00004001) is missing " +
          "1 parameter(s) of the module's CKV parameter list and carries " +
          '2 parameter(s) outside that list. ' +
          'Every CKV of a module must carry the same parameters.',
      );
    });

    it('names the module in the add fix option', () => {
      const [issue] = IssueRenderer.renderWithoutReads([fact(CKV, [1])]);
      expect(issue.fixOptions?.map(option => option.description)).toEqual([
        "Add the missing parameters to every CKV of Module 'mic-proc' (0x00004001).",
      ]);
    });
  });

  describe('ARC-CON-001', () => {
    it('names the container and the missing property', () => {
      const [issue] = IssueRenderer.renderWithoutReads([
        {
          code: ISSUE_CODE.CONTAINER_MISSING_PROPERTY,
          severity: IssueSeverity.Error,
          category: IssueCategory.Blocking,
          impactedEntity: CONTAINER,
          impactedUsecases: [],
          relatedEntities: {property: PROPERTY},
        },
      ]);
      expect(issue.message).toBe(
        'Container 0x000003E8 is missing the required ' +
          "Container property 'prop-10' (0x00000064).",
      );
      expect(issue.fixOptions).toBeUndefined();
    });
  });

  describe('ARC-CON-002', () => {
    it('names the container and the property that fails to parse', () => {
      const [issue] = IssueRenderer.renderWithoutReads([
        {
          code: ISSUE_CODE.CONTAINER_PROPERTY_PARSE_FAILURE,
          severity: IssueSeverity.Error,
          category: IssueCategory.Blocking,
          impactedEntity: CONTAINER,
          impactedUsecases: [],
          relatedEntities: {property: PROPERTY},
        },
      ]);
      expect(issue.message).toBe(
        "The payload of Container property 'prop-10' (0x00000064) on " +
          'Container 0x000003E8 does not parse.',
      );
      expect(issue.fixOptions).toBeUndefined();
    });
  });
});

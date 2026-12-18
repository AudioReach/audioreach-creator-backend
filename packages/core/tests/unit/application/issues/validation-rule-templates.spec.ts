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
const SOURCE_MODULE: EntityRef<'SpfModule'> = {
  entityType: 'SpfModule',
  systemId: 0x51,
  identity: {alias: 'src', definitionName: 'MFC', naturalId: 0x4001},
};
const DEST_MODULE: EntityRef<'SpfModule'> = {
  entityType: 'SpfModule',
  systemId: 0x52,
  identity: {alias: 'dst', definitionName: 'MFC', naturalId: 0x4002},
};
const DANGLING_DATA_LINK: EntityRef<'DataLink'> = {
  entityType: 'DataLink',
  systemId: 0x70,
  identity: {
    source: {node: SOURCE_MODULE, port: {name: 'out', naturalId: 1}},
    destination: {node: DEST_MODULE, port: {name: 'in', naturalId: 2}},
  },
};
const SPEAKER_USECASE: EntityRef<'UseCase'> = {
  entityType: 'UseCase',
  systemId: 0x500,
  identity: {
    alias: 'uc-1',
    gkv: [
      {
        key: {name: 'Device', naturalId: 1},
        value: {name: 'Speaker', naturalId: 2},
      },
    ],
  },
};
const HEADSET_USECASE: EntityRef<'UseCase'> = {
  entityType: 'UseCase',
  systemId: 0x501,
  identity: {
    alias: 'uc-2',
    gkv: [
      {
        key: {name: 'Device', naturalId: 1},
        value: {name: 'Headset', naturalId: 3},
      },
    ],
  },
};

describe('validation rule templates', () => {
  describe(ISSUE_CODE.MODULE_ZERO_CKV_MIX, () => {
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

  describe(ISSUE_CODE.CONTAINER_MISSING_PROPERTY, () => {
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

  describe(ISSUE_CODE.CONTAINER_PROPERTY_PARSE_FAILURE, () => {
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

  describe(ISSUE_CODE.LINK_DANGLING_SAME_USECASE, () => {
    const DATA_LINK_NAME =
      "DataLink Module 'src' (0x00004001) / port 'out' (1) → " +
      "Module 'dst' (0x00004002) / port 'in' (2)";

    it('names the link and the one use case both subgraphs are in', () => {
      const [issue] = IssueRenderer.renderWithoutReads([
        {
          code: ISSUE_CODE.LINK_DANGLING_SAME_USECASE,
          severity: IssueSeverity.Error,
          category: IssueCategory.Blocking,
          impactedEntity: DANGLING_DATA_LINK,
          impactedUsecases: [SPEAKER_USECASE],
          relatedEntities: {sharedUsecases: [SPEAKER_USECASE]},
        },
      ]);
      expect(issue.message).toBe(
        `${DATA_LINK_NAME} is a dangling link, but both of its subgraphs ` +
          "are in UseCase 'uc-1' [Device:Speaker]. It should be an " +
          'SG-pair link.',
      );
      expect(issue.fixOptions).toBeUndefined();
    });

    it('counts the use cases when both subgraphs share more than one', () => {
      const [issue] = IssueRenderer.renderWithoutReads([
        {
          code: ISSUE_CODE.LINK_DANGLING_SAME_USECASE,
          severity: IssueSeverity.Error,
          category: IssueCategory.Blocking,
          impactedEntity: DANGLING_DATA_LINK,
          impactedUsecases: [SPEAKER_USECASE, HEADSET_USECASE],
          relatedEntities: {
            sharedUsecases: [SPEAKER_USECASE, HEADSET_USECASE],
          },
        },
      ]);
      expect(issue.message).toBe(
        `${DATA_LINK_NAME} is a dangling link, but both of its subgraphs ` +
          'are in 2 use cases. It should be an SG-pair link.',
      );
      expect(
        issue.relatedEntities.sharedUsecases.map(uc => uc.displayName),
      ).toEqual([
        "UseCase 'uc-1' [Device:Speaker]",
        "UseCase 'uc-2' [Device:Headset]",
      ]);
    });
  });
});

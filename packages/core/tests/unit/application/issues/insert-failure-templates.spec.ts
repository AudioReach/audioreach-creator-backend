/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {describe, it, expect} from '@jest/globals';
import {IssueRenderer} from '../../../../src/application/issues/issue-renderer.js';
import type {EntityRef} from '../../../../src/domain/identity/entity-identity.js';
import type {IssueFactCode} from '../../../../src/domain/issues/issue-context-map.js';
import type {IssueFact} from '../../../../src/domain/issues/issue-fact.js';
import {FIX_COMMAND_TYPE} from '../../../../src/domain/validation/fix-command-types.js';
import {ISSUE_CODE} from '../../../../src/shared/issues/operational-codes.js';
import {
  IssueCategory,
  IssueSeverity,
} from '../../../../src/shared/issues/severity.js';
import {
  INSERT_FAILURE_PART,
  INSERT_FAILURE_REASON,
  type InsertFailurePart,
  type InsertFailureReason,
} from '../../../../src/application/ports/persistence/repositories/bulk-import/bulk-insert-result-types.js';

// Template tests for the ARC-INSERT-* codes (design §5.8, §5.9.6): one case
// per code, plus reason-phrase and part-subject variations. Rows of a type
// with an identity type are named by a reference with its identity; the others
// through the `name` / `naturalId` params.

const MODULE: EntityRef<'SpfModule'> = {
  entityType: 'SpfModule',
  systemId: 0x50,
  identity: {alias: 'Decoder', definitionName: 'DEC', naturalId: 0x4001},
};
const SUBSYSTEM: EntityRef<'Subsystem'> = {
  entityType: 'Subsystem',
  systemId: 0x60,
  identity: {name: 'ADSP', naturalId: 2},
};

interface Naming {
  impactedEntity?: EntityRef;
  name?: string;
  naturalId?: number;
}

/** An ARC-INSERT-* fact as insertFailureFact() (Task 43) builds it. */
function refusedRow(
  code: IssueFactCode,
  naming: Naming,
  reason: InsertFailureReason = INSERT_FAILURE_REASON.DUPLICATE,
  part?: InsertFailurePart,
): IssueFact {
  const {impactedEntity, ...names} = naming;
  const uploadIssueKey = `${code}:0x00000100`;
  return {
    code,
    severity: IssueSeverity.Fatal,
    category: IssueCategory.DataLoss,
    ...(impactedEntity && {impactedEntity}),
    impactedUsecases: [],
    params: {
      reason,
      ...(part !== undefined && {part}),
      uploadIssueKey,
      ...names,
    },
    fixOptions: [
      {
        id: 'resolve-upload-issue',
        kind: 'RESOLVE',
        commandType: FIX_COMMAND_TYPE.ResolveUploadIssue,
        commandPayload: {uploadIssueKey},
        requiredClientInputs: [],
      },
    ],
  } as IssueFact;
}

// One case per code. All use reason=DUPLICATE and no part; the subject is
// "it" and the reason phrase is "has a duplicate entry." (§5.9.6).
const CASES: ReadonlyArray<[IssueFactCode, Naming, string, string]> = [
  [
    ISSUE_CODE.INSERT_FAILURE_KEY_DEFINITION,
    {
      impactedEntity: {
        entityType: 'KeyDefinition',
        systemId: 1,
        identity: {name: 'Direction', naturalId: 0xa},
      },
    },
    "Key 'Direction' (0x0000000A)",
    'key',
  ],
  [
    ISSUE_CODE.INSERT_FAILURE_TAG_DEFINITION,
    {
      impactedEntity: {
        entityType: 'TagDefinition',
        systemId: 2,
        identity: {name: 'Mute', naturalId: 0xb},
      },
    },
    "Tag 'Mute' (0x0000000B)",
    'tag',
  ],
  [
    ISSUE_CODE.INSERT_FAILURE_PROCESSOR_DEFINITION,
    {name: 'ADSP', naturalId: 2},
    "Processor 'ADSP' (0x00000002)",
    'processor',
  ],
  [
    ISSUE_CODE.INSERT_FAILURE_CONTAINER_TYPE,
    {name: 'GEN_CNTR'},
    "Container type 'GEN_CNTR'",
    'container type',
  ],
  [
    ISSUE_CODE.INSERT_FAILURE_SPF_MODULE_DEFINITION,
    {
      impactedEntity: {
        entityType: 'SpfModuleDefinition',
        systemId: 0x70,
        identity: {name: 'DEC', naturalId: 0x7001},
      },
    },
    "Module definition 'DEC' (0x00007001)",
    'module definition',
  ],
  [
    ISSUE_CODE.INSERT_FAILURE_DRIVER_MODULE_DEFINITION,
    {name: 'I2S', naturalId: 0x10},
    "Driver module definition 'I2S' (0x00000010)",
    'driver module definition',
  ],
  [
    ISSUE_CODE.INSERT_FAILURE_VCPM_MODULE_DEFINITION,
    {name: 'VCPM_RX', naturalId: 0x11},
    "VCPM module definition 'VCPM_RX' (0x00000011)",
    'VCPM module definition',
  ],
  [
    ISSUE_CODE.INSERT_FAILURE_SUBGRAPH_PROPERTY_DEFINITION,
    {name: 'perf_mode', naturalId: 0x12},
    "Subgraph property 'perf_mode' (0x00000012)",
    'subgraph property',
  ],
  [
    ISSUE_CODE.INSERT_FAILURE_CONTAINER_PROPERTY_DEFINITION,
    {name: 'stack_size', naturalId: 0x13},
    "Container property 'stack_size' (0x00000013)",
    'container property',
  ],
  [
    ISSUE_CODE.INSERT_FAILURE_DRIVER_PROPERTY_DEFINITION,
    {name: 'sample_rate', naturalId: 0x14},
    "Driver property 'sample_rate' (0x00000014)",
    'driver property',
  ],
  [
    ISSUE_CODE.INSERT_FAILURE_MODULE_MANAGER_DATA,
    {name: 'mm.bin'},
    "Module manager file 'mm.bin'",
    'module manager file',
  ],
  [
    ISSUE_CODE.INSERT_FAILURE_SUBGRAPH,
    {
      impactedEntity: {
        entityType: 'Subgraph',
        systemId: 3,
        identity: {name: 'Playback', naturalId: 1},
      },
    },
    "Subgraph 'Playback' (0x00000001)",
    'subgraph',
  ],
  [
    ISSUE_CODE.INSERT_FAILURE_CONTAINER,
    {
      impactedEntity: {
        entityType: 'Container',
        systemId: 4,
        identity: {naturalId: 0x3e8},
      },
    },
    'Container 0x000003E8',
    'container',
  ],
  [
    ISSUE_CODE.INSERT_FAILURE_SPF_MODULE,
    {impactedEntity: MODULE},
    "Module 'Decoder' (0x00004001)",
    'module',
  ],
  [
    ISSUE_CODE.INSERT_FAILURE_SUBSYSTEM,
    {impactedEntity: SUBSYSTEM},
    "Subsystem 'ADSP' (0x00000002)",
    'subsystem',
  ],
  [
    ISSUE_CODE.INSERT_FAILURE_DRIVER_MODULE,
    {name: 'I2S', naturalId: 0x10},
    "Driver module 'I2S' (0x00000010)",
    'driver module',
  ],
  [
    ISSUE_CODE.INSERT_FAILURE_DATA_LINK,
    {
      impactedEntity: {
        entityType: 'DataLink',
        systemId: 0x90,
        identity: {
          source: {node: MODULE, port: {name: 'out', naturalId: 1}},
          destination: {node: SUBSYSTEM, port: {name: null, naturalId: 2}},
        },
      },
    },
    "DataLink Module 'Decoder' (0x00004001) / port 'out' (1) → " +
      "Subsystem 'ADSP' (0x00000002) / port 2",
    'data link',
  ],
  [
    ISSUE_CODE.INSERT_FAILURE_CONTROL_LINK,
    {
      impactedEntity: {
        entityType: 'ControlLink',
        systemId: 0x91,
        identity: {
          endpoints: [
            {node: MODULE, port: {name: null, naturalId: 0x20}},
            {node: SUBSYSTEM, port: {name: 'ctl', naturalId: 0x10}},
          ],
        },
      },
    },
    "ControlLink Subsystem 'ADSP' (0x00000002) / port 'ctl' (0x00000010) ↔ " +
      "Module 'Decoder' (0x00004001) / port 0x00000020",
    'control link',
  ],
  [
    ISSUE_CODE.INSERT_FAILURE_USE_CASE,
    {
      impactedEntity: {
        entityType: 'UseCase',
        systemId: 0xb0,
        identity: {
          alias: 'Playback',
          gkv: [
            {
              key: {name: 'Direction', naturalId: 0xa},
              value: {name: 'Rx', naturalId: 0},
            },
          ],
        },
      },
    },
    "UseCase 'Playback' [Direction:Rx]",
    'use case',
  ],
];

describe('ARC-INSERT-* templates', () => {
  it.each(CASES)(
    '%s names the refused row and offers RESOLVE',
    (code, naming, subject, noun) => {
      const [issue] = IssueRenderer.renderWithoutReads([
        refusedRow(code, naming),
      ]);
      expect(issue.message).toBe(
        `${subject} was not loaded: it has a duplicate entry.`,
      );
      expect(issue.fixOptions?.map(option => option.description)).toEqual([
        `Accept that this ${noun} is not loaded and remove the issue.`,
      ]);
    },
  );

  it('uses "its CKV data" as subject when part is CKV_DATA', () => {
    const [issue] = IssueRenderer.renderWithoutReads([
      refusedRow(
        ISSUE_CODE.INSERT_FAILURE_SPF_MODULE,
        {impactedEntity: MODULE},
        INSERT_FAILURE_REASON.DUPLICATE,
        INSERT_FAILURE_PART.CKV_DATA,
      ),
    ]);
    expect(issue.message).toBe(
      "Module 'Decoder' (0x00004001) was not loaded: its CKV data has a duplicate entry.",
    );
  });

  it('uses "its data port" as subject when part is DATA_PORT', () => {
    const [issue] = IssueRenderer.renderWithoutReads([
      refusedRow(
        ISSUE_CODE.INSERT_FAILURE_SPF_MODULE,
        {impactedEntity: MODULE},
        INSERT_FAILURE_REASON.MISSING_REFERENCE,
        INSERT_FAILURE_PART.DATA_PORT,
      ),
    ]);
    expect(issue.message).toBe(
      "Module 'Decoder' (0x00004001) was not loaded: its data port refers to something that was not loaded.",
    );
  });

  it('uses "its control port" as subject when part is CONTROL_PORT', () => {
    const [issue] = IssueRenderer.renderWithoutReads([
      refusedRow(
        ISSUE_CODE.INSERT_FAILURE_SPF_MODULE,
        {impactedEntity: MODULE},
        INSERT_FAILURE_REASON.INVALID_VALUE,
        INSERT_FAILURE_PART.CONTROL_PORT,
      ),
    ]);
    expect(issue.message).toBe(
      "Module 'Decoder' (0x00004001) was not loaded: its control port has a value that is not allowed.",
    );
  });

  // One case per INSERT_FAILURE_PART value; the list must name every value.
  const PART_CASES: ReadonlyArray<[InsertFailurePart, string]> = [
    [INSERT_FAILURE_PART.DATA_PORT, 'its data port'],
    [INSERT_FAILURE_PART.CONTROL_PORT, 'its control port'],
    [INSERT_FAILURE_PART.INTENT, 'its intent'],
    [INSERT_FAILURE_PART.MODULE_TAG, 'its tag'],
    [INSERT_FAILURE_PART.CKV, 'its CKV'],
    [INSERT_FAILURE_PART.CKV_DATA, 'its CKV data'],
    [INSERT_FAILURE_PART.TKV, 'its TKV'],
    [INSERT_FAILURE_PART.TKV_DATA, 'its TKV data'],
    [INSERT_FAILURE_PART.FILTERED_KEY, 'its filtered key'],
    [INSERT_FAILURE_PART.DKV, 'its DKV'],
    [INSERT_FAILURE_PART.DKV_DATA, 'its DKV data'],
    [INSERT_FAILURE_PART.PROPERTY_DATA, 'its property data'],
    [INSERT_FAILURE_PART.VCPM_INSTANCE, 'its VCPM module'],
    [INSERT_FAILURE_PART.VCPM_CKV, 'its VCPM CKV'],
    [INSERT_FAILURE_PART.VCPM_CKV_DATA, 'its VCPM CKV data'],
    [INSERT_FAILURE_PART.SGKV, 'its SGKV'],
    [INSERT_FAILURE_PART.KEY_VALUE, 'its value'],
    [INSERT_FAILURE_PART.TAG_KEY, 'its key'],
    [INSERT_FAILURE_PART.PARAMETER_DEFINITION, 'its parameter definition'],
    [INSERT_FAILURE_PART.MODULE_ATTRIBUTE, 'its attribute'],
    [INSERT_FAILURE_PART.DATA_PORT_GROUP, 'its data port group'],
    [INSERT_FAILURE_PART.DATA_PORT_DEFINITION, 'its data port definition'],
    [
      INSERT_FAILURE_PART.CONTROL_PORT_DEFINITION,
      'its control port definition',
    ],
    [INSERT_FAILURE_PART.STATIC_INTENT_DEFINITION, 'its static intent'],
    [INSERT_FAILURE_PART.DYNAMIC_INTENT_DEFINITION, 'its dynamic intent'],
    [
      INSERT_FAILURE_PART.SUPPORTED_CONTAINER_TYPE,
      'its supported container type',
    ],
    [INSERT_FAILURE_PART.GKV, 'its GKV'],
    [INSERT_FAILURE_PART.SUBGRAPH, 'its subgraph list'],
    [INSERT_FAILURE_PART.SUBGRAPH_CONNECTION, 'its subgraph connection'],
    [INSERT_FAILURE_PART.CATEGORY, 'its category'],
  ];

  it('has a case for every INSERT_FAILURE_PART value', () => {
    expect(PART_CASES.map(([part]) => part).sort()).toEqual(
      Object.values(INSERT_FAILURE_PART).sort(),
    );
  });

  it.each(PART_CASES)('uses the subject phrase of part %s', (part, phrase) => {
    const [issue] = IssueRenderer.renderWithoutReads([
      refusedRow(
        ISSUE_CODE.INSERT_FAILURE_DRIVER_MODULE,
        {},
        INSERT_FAILURE_REASON.DUPLICATE,
        part,
      ),
    ]);
    expect(issue.message).toBe(
      `A driver module was not loaded: ${phrase} has a duplicate entry.`,
    );
  });

  it('uses the MISSING_REFERENCE reason phrase', () => {
    const [issue] = IssueRenderer.renderWithoutReads([
      refusedRow(
        ISSUE_CODE.INSERT_FAILURE_SPF_MODULE,
        {impactedEntity: MODULE},
        INSERT_FAILURE_REASON.MISSING_REFERENCE,
      ),
    ]);
    expect(issue.message).toBe(
      "Module 'Decoder' (0x00004001) was not loaded: it refers to something that was not loaded.",
    );
  });

  it('uses the INVALID_VALUE reason phrase', () => {
    const [issue] = IssueRenderer.renderWithoutReads([
      refusedRow(
        ISSUE_CODE.INSERT_FAILURE_SPF_MODULE,
        {impactedEntity: MODULE},
        INSERT_FAILURE_REASON.INVALID_VALUE,
      ),
    ]);
    expect(issue.message).toBe(
      "Module 'Decoder' (0x00004001) was not loaded: it has a value that is not allowed.",
    );
  });

  it('uses the UNKNOWN reason phrase', () => {
    const [issue] = IssueRenderer.renderWithoutReads([
      refusedRow(
        ISSUE_CODE.INSERT_FAILURE_SPF_MODULE,
        {impactedEntity: MODULE},
        INSERT_FAILURE_REASON.UNKNOWN,
      ),
    ]);
    expect(issue.message).toBe(
      "Module 'Decoder' (0x00004001) was not loaded: it could not be stored.",
    );
  });

  it('names the row by its type when nothing names it', () => {
    const [issue] = IssueRenderer.renderWithoutReads([
      refusedRow(ISSUE_CODE.INSERT_FAILURE_DRIVER_MODULE, {}),
    ]);
    expect(issue.message).toBe(
      'A driver module was not loaded: it has a duplicate entry.',
    );
  });
});

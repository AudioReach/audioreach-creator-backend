/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {describe, expect, it} from '@jest/globals';
import {ISSUE_CODE} from '../../../../../src/shared/issues/operational-codes.js';
import {insertFailureFact} from '../../../../../src/domain/validation/insert-failures/insert-failure-fact.js';
import {
  INSERT_FAILURE_PART,
  INSERT_FAILURE_REASON,
} from '../../../../../src/application/ports/persistence/repositories/bulk-import/bulk-insert-result-types.js';
import {ENTITY_TYPE} from '../../../../../src/shared/entity-type.js';
import {
  IssueCategory,
  IssueSeverity,
} from '../../../../../src/shared/issues/severity.js';

describe('insertFailureFact', () => {
  it('gives the entity type its code, FATAL / DATA_LOSS, the key and a RESOLVE fix', () => {
    const module = {
      entityType: ENTITY_TYPE.SpfModule,
      systemId: 0x4001,
      identity: {alias: 'Decoder', definitionName: 'DEC', naturalId: 0x10},
    } as const;

    const fact = insertFailureFact(
      ENTITY_TYPE.SpfModule,
      0x4001,
      INSERT_FAILURE_REASON.DUPLICATE,
      undefined,
      {impactedEntity: module},
    );

    expect(fact).toEqual({
      code: ISSUE_CODE.INSERT_FAILURE_SPF_MODULE,
      severity: IssueSeverity.Fatal,
      category: IssueCategory.DataLoss,
      impactedEntity: module,
      impactedUsecases: [],
      params: {
        reason: INSERT_FAILURE_REASON.DUPLICATE,
        uploadIssueKey: `${ISSUE_CODE.INSERT_FAILURE_SPF_MODULE}:0x00004001`,
      },
      fixOptions: [
        {
          id: 'resolve-upload-issue',
          kind: 'RESOLVE',
          commandType: 'ResolveUploadIssueCommand',
          commandPayload: {
            uploadIssueKey: `${ISSUE_CODE.INSERT_FAILURE_SPF_MODULE}:0x00004001`,
          },
          requiredClientInputs: [],
        },
      ],
    });
  });

  it('includes part in params when a child row was refused', () => {
    const module = {
      entityType: ENTITY_TYPE.SpfModule,
      systemId: 0x4001,
      identity: {alias: 'Decoder', definitionName: 'DEC', naturalId: 0x10},
    } as const;

    const fact = insertFailureFact(
      ENTITY_TYPE.SpfModule,
      0x4001,
      INSERT_FAILURE_REASON.DUPLICATE,
      INSERT_FAILURE_PART.CKV_DATA,
      {impactedEntity: module},
    );

    expect(fact.params).toMatchObject({
      reason: INSERT_FAILURE_REASON.DUPLICATE,
      part: INSERT_FAILURE_PART.CKV_DATA,
      uploadIssueKey: `${ISSUE_CODE.INSERT_FAILURE_SPF_MODULE}:0x00004001`,
    });
  });

  it('names a row without an identity type through params', () => {
    const fact = insertFailureFact(
      ENTITY_TYPE.ProcessorDefinition,
      0x20,
      INSERT_FAILURE_REASON.MISSING_REFERENCE,
      undefined,
      {name: 'ADSP', naturalId: 2},
    );

    expect(fact).not.toHaveProperty('impactedEntity');
    expect(fact.params).toEqual({
      reason: INSERT_FAILURE_REASON.MISSING_REFERENCE,
      uploadIssueKey: `${ISSUE_CODE.INSERT_FAILURE_PROCESSOR_DEFINITION}:0x00000020`,
      name: 'ADSP',
      naturalId: 2,
    });
  });

  it('has only reason and key when nothing names the row', () => {
    const fact = insertFailureFact(
      ENTITY_TYPE.DriverModule,
      0x30,
      INSERT_FAILURE_REASON.UNKNOWN,
      undefined,
      {},
    );

    expect(fact).not.toHaveProperty('impactedEntity');
    expect(fact.params).toEqual({
      reason: INSERT_FAILURE_REASON.UNKNOWN,
      uploadIssueKey: `${ISSUE_CODE.INSERT_FAILURE_DRIVER_MODULE}:0x00000030`,
    });
  });
});

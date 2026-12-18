/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {describe, expect, it} from '@jest/globals';
import {ISSUE_CODE} from '../../../../../src/shared/issues/operational-codes.js';
import {
  controlLinkInsertFailureFact,
  dataLinkInsertFailureFact,
  insertFailureFact,
  type InsertFailure,
} from '../../../../../src/domain/validation/insert-failures/insert-failure-fact.js';
import {INSERT_FAILURE_OUTCOME} from '../../../../../src/domain/validation/insert-failures/insert-failure-reason.js';
import {
  INSERT_FAILURE_PART,
  INSERT_FAILURE_REASON,
} from '../../../../../src/application/ports/persistence/repositories/bulk-import/bulk-insert-result-types.js';
import {ENTITY_TYPE} from '../../../../../src/shared/entity-type.js';
import {
  IssueCategory,
  IssueSeverity,
} from '../../../../../src/shared/issues/severity.js';

const MODULE = {
  entityType: ENTITY_TYPE.SpfModule,
  systemId: 0x4001,
  identity: {alias: 'Decoder', definitionName: 'DEC', naturalId: 0x10},
} as const;
const MODULE_NAMING = {reference: MODULE, name: 'Decoder', naturalId: 0x10};

const NOT_LOADED: InsertFailure = {
  systemId: 0x4001,
  reason: INSERT_FAILURE_REASON.DUPLICATE,
  outcome: INSERT_FAILURE_OUTCOME.NOT_LOADED,
};
const MISSING_DATA: InsertFailure = {
  systemId: 0x4001,
  reason: INSERT_FAILURE_REASON.DUPLICATE,
  part: INSERT_FAILURE_PART.CKV_DATA,
  outcome: INSERT_FAILURE_OUTCOME.MISSING_DATA,
};

const MODULE_KEY = `${ISSUE_CODE.INSERT_FAILURE_SPF_MODULE}:0x00004001`;

describe('insertFailureFact', () => {
  it('names an entity that is not in the DB by its file values, never by a reference', () => {
    const fact = insertFailureFact(
      ENTITY_TYPE.SpfModule,
      NOT_LOADED,
      MODULE_NAMING,
    );

    expect(fact).toEqual({
      code: ISSUE_CODE.INSERT_FAILURE_SPF_MODULE,
      severity: IssueSeverity.Fatal,
      category: IssueCategory.DataLoss,
      impactedUsecases: [],
      params: {
        reason: INSERT_FAILURE_REASON.DUPLICATE,
        outcome: INSERT_FAILURE_OUTCOME.NOT_LOADED,
        uploadIssueKey: MODULE_KEY,
        name: 'Decoder',
        naturalId: 0x10,
      },
      fixOptions: [
        {
          id: 'resolve-upload-issue',
          kind: 'RESOLVE',
          commandType: 'ResolveUploadIssueCommand',
          commandPayload: {uploadIssueKey: MODULE_KEY},
          requiredClientInputs: [],
          params: {outcome: INSERT_FAILURE_OUTCOME.NOT_LOADED},
        },
      ],
    });
  });

  it('names an entity that is in the DB by its reference, with the refused part', () => {
    const fact = insertFailureFact(
      ENTITY_TYPE.SpfModule,
      MISSING_DATA,
      MODULE_NAMING,
    );

    expect(fact.impactedEntity).toEqual(MODULE);
    expect(fact.params).toEqual({
      reason: INSERT_FAILURE_REASON.DUPLICATE,
      part: INSERT_FAILURE_PART.CKV_DATA,
      outcome: INSERT_FAILURE_OUTCOME.MISSING_DATA,
      uploadIssueKey: MODULE_KEY,
    });
    expect(fact.fixOptions?.[0].params).toEqual({
      outcome: INSERT_FAILURE_OUTCOME.MISSING_DATA,
    });
  });

  it('names a type without an identity type through params in both outcomes', () => {
    for (const outcome of Object.values(INSERT_FAILURE_OUTCOME)) {
      const fact = insertFailureFact(
        ENTITY_TYPE.ProcessorDefinition,
        {systemId: 0x20, reason: INSERT_FAILURE_REASON.UNKNOWN, outcome},
        {name: 'ADSP', naturalId: 2},
      );

      expect(fact).not.toHaveProperty('impactedEntity');
      expect(fact.params).toEqual({
        reason: INSERT_FAILURE_REASON.UNKNOWN,
        outcome,
        uploadIssueKey: `${ISSUE_CODE.INSERT_FAILURE_PROCESSOR_DEFINITION}:0x00000020`,
        name: 'ADSP',
        naturalId: 2,
      });
    }
  });

  it('has only reason, outcome and key when nothing names the entity', () => {
    const fact = insertFailureFact(
      ENTITY_TYPE.DriverModule,
      {...NOT_LOADED, systemId: 0x30},
      {},
    );

    expect(fact).not.toHaveProperty('impactedEntity');
    expect(fact.params).toEqual({
      reason: INSERT_FAILURE_REASON.DUPLICATE,
      outcome: INSERT_FAILURE_OUTCOME.NOT_LOADED,
      uploadIssueKey: `${ISSUE_CODE.INSERT_FAILURE_DRIVER_MODULE}:0x00000030`,
    });
  });

  it('never puts DB error text in params', () => {
    const fact = insertFailureFact(
      ENTITY_TYPE.SpfModule,
      MISSING_DATA,
      MODULE_NAMING,
    );
    expect(Object.keys(fact.params)).not.toContain('dbText');
  });
});

describe('link insert failure facts', () => {
  const sourcePort = {
    entityType: ENTITY_TYPE.DataPort,
    systemId: 0x51,
    identity: {node: MODULE, port: {name: 'out', naturalId: 1}},
  } as const;
  const dataLink = {entityType: ENTITY_TYPE.DataLink, systemId: 0x90} as const;
  const linkFailure: InsertFailure = {
    systemId: 0x90,
    reason: INSERT_FAILURE_REASON.MISSING_REFERENCE,
    outcome: INSERT_FAILURE_OUTCOME.NOT_LOADED,
  };

  it('names a refused data link by a stored end and the file IDs of the other, with no link reference', () => {
    const fact = dataLinkInsertFailureFact(linkFailure, {
      reference: dataLink,
      source: {port: sourcePort},
      destination: {instanceId: 2, portId: 3},
    });

    expect(fact).not.toHaveProperty('impactedEntity');
    expect(fact.relatedEntities).toEqual({sourcePort});
    expect(fact.params).toEqual({
      reason: INSERT_FAILURE_REASON.MISSING_REFERENCE,
      outcome: INSERT_FAILURE_OUTCOME.NOT_LOADED,
      uploadIssueKey: `${ISSUE_CODE.INSERT_FAILURE_DATA_LINK}:0x00000090`,
      destinationInstanceId: 2,
      destinationPortId: 3,
    });
  });

  it('gives a stored data link its reference', () => {
    const fact = dataLinkInsertFailureFact(
      {
        ...linkFailure,
        part: INSERT_FAILURE_PART.SUBSYSTEM_DATA_LINK,
        outcome: INSERT_FAILURE_OUTCOME.MISSING_DATA,
      },
      {reference: dataLink, source: {port: sourcePort}, destination: {}},
    );

    expect(fact.impactedEntity).toEqual(dataLink);
    expect(fact.params.part).toBe(INSERT_FAILURE_PART.SUBSYSTEM_DATA_LINK);
  });

  it('names a refused control link by the file IDs of its peers', () => {
    const fact = controlLinkInsertFailureFact(
      {...linkFailure, systemId: 0x91},
      {
        reference: {entityType: ENTITY_TYPE.ControlLink, systemId: 0x91},
        peer1: {instanceId: 1, portId: 0x20},
        peer2: {},
      },
    );

    expect(fact).not.toHaveProperty('impactedEntity');
    expect(fact.relatedEntities).toEqual({});
    expect(fact.params).toEqual({
      reason: INSERT_FAILURE_REASON.MISSING_REFERENCE,
      outcome: INSERT_FAILURE_OUTCOME.NOT_LOADED,
      uploadIssueKey: `${ISSUE_CODE.INSERT_FAILURE_CONTROL_LINK}:0x00000091`,
      peer1InstanceId: 1,
      peer1PortId: 0x20,
    });
  });
});

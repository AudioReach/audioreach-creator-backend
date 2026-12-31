/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {describe, it, expect} from '@jest/globals';
import {
  buildUsecaseTypeNotInUiMetadataFact,
  buildUsecaseUploadIssues,
} from '../../../../../../src/application/file-operations/upload-file/services/usecase-upload-issues.js';
import {UseCase} from '../../../../../../src/domain/entities/usecase-data/usecase/usecase.js';
import {USECASE_TYPE} from '../../../../../../src/domain/entities/usecase-data/usecase/usecase-type.js';
import type {KeyDefinition} from '../../../../../../src/domain/entities/definitions/key-value/key-definition.js';
import {ISSUE_CODE} from '../../../../../../src/shared/issues/operational-codes.js';
import {IssueSeverity} from '../../../../../../src/shared/issues/index.js';
import {ENTITY_TYPE} from '../../../../../../src/shared/entity-type.js';

const PLAYBACK = 501;
const SPEAKER = 601;

const keys = [
  {
    name: 'Stream',
    naturalId: 0xa,
    values: [{systemId: PLAYBACK, name: 'Playback', naturalId: 0x1}],
  },
  {
    name: 'Device',
    naturalId: 0xb,
    values: [{systemId: SPEAKER, name: 'Speaker', naturalId: 0x2}],
  },
] as unknown as KeyDefinition[];

function makeUsecase(valueSystemIds: number[], alias?: string): UseCase {
  return new UseCase({
    systemId: 0x70,
    fileSystemId: 9,
    keyVector: {valueSystemIds},
    subgraphSystemIds: [],
    subgraphPairs: [],
    alias,
    type: USECASE_TYPE.Island,
  });
}

describe('buildUsecaseTypeNotInUiMetadataFact', () => {
  it('builds an Error about the use case with the assigned type', () => {
    const ref = {entityType: ENTITY_TYPE.UseCase, systemId: 0x70};

    const fact = buildUsecaseTypeNotInUiMetadataFact(ref, USECASE_TYPE.Ec);

    expect(fact).toMatchObject({
      code: ISSUE_CODE.USECASE_TYPE_NOT_IN_UI_METADATA,
      severity: IssueSeverity.Error,
      impactedEntity: ref,
      impactedUsecases: [ref],
      params: {assignedType: 'EC'},
    });
  });
});

describe('buildUsecaseUploadIssues (ARC-UC-001)', () => {
  it('returns no issues when every type came from ui-metadata', () => {
    expect(buildUsecaseUploadIssues([], keys)).toEqual([]);
  });

  it('names the use case by alias and GKV and states the derived type', () => {
    const [issue] = buildUsecaseUploadIssues(
      [makeUsecase([PLAYBACK, SPEAKER], 'Music')],
      keys,
    );

    expect(issue).toMatchObject({
      code: 'ARC-UC-001',
      severity: IssueSeverity.Error,
      impactedEntity: {entityType: ENTITY_TYPE.UseCase, systemId: 0x70},
      impactedUsecases: [0x70],
    });
    expect(issue!.message).toBe(
      "UseCase 'Music' [Stream:Playback, Device:Speaker] has no entry in " +
        'ui-metadata.json, so its type was set to ISLAND from its data ' +
        'links. Check the type and correct it in the use-case designer.',
    );
  });

  it('names a use case without alias by its GKV', () => {
    const [issue] = buildUsecaseUploadIssues([makeUsecase([PLAYBACK])], keys);

    expect(issue!.message).toMatch(/^UseCase \[Stream:Playback\] has no entry/);
  });

  it('falls back to the systemId when a value is not in the definitions', () => {
    const [issue] = buildUsecaseUploadIssues([makeUsecase([999])], keys);

    expect(issue!.message).toMatch(/^UseCase with systemId: 0x0*70 has no/);
  });
});

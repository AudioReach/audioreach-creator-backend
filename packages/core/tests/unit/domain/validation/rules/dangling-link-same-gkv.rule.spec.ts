/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {describe, it, expect} from '@jest/globals';
import {DanglingLinkSameGkvRule} from '../../../../../src/domain/validation/rules/link/dangling-link-same-gkv.rule.js';
import {DataLink} from '../../../../../src/domain/entities/usecase-data/links/data-link.js';
import {
  DATA_LINK_TYPE,
  type DataLinkType,
} from '../../../../../src/domain/entities/usecase-data/links/data-link-type.js';
import {ControlLink} from '../../../../../src/domain/entities/usecase-data/links/control-link.js';
import {
  CONTROL_LINK_TYPE,
  type ControlLinkType,
} from '../../../../../src/domain/entities/usecase-data/links/control-link-type.js';
import {UseCase} from '../../../../../src/domain/entities/usecase-data/usecase/usecase.js';
import {USECASE_TYPE} from '../../../../../src/domain/entities/usecase-data/usecase/usecase-type.js';
import {EMPTY_PREFERENCES} from '../../../../../src/domain/validation/validation-preferences.js';
import type {FileValidationContext} from '../../../../../src/domain/validation/validation-context.js';
import {ENTITY_TYPE} from '../../../../../src/shared/entity-type.js';
import {ISSUE_CODE} from '../../../../../src/shared/issues/operational-codes.js';
import {
  IssueCategory,
  IssueSeverity,
} from '../../../../../src/shared/issues/severity.js';

const SG_A = 400;
const SG_B = 401;
const SG_C = 402;

function makeDataLink(
  systemId: number,
  linkType: DataLinkType,
  sourceSubgraph: number,
  destSubgraph: number,
): DataLink {
  return new DataLink({
    systemId,
    sourceNodeSystemId: 50,
    destinationNodeSystemId: 51,
    sourcePortSystemId: 60,
    destinationPortSystemId: 61,
    linkType,
    sourceSubgraphSystemId: sourceSubgraph,
    destSubgraphSystemId: destSubgraph,
    fileSystemId: 1,
  });
}

function makeControlLink(
  systemId: number,
  linkType: ControlLinkType,
  sourceSubgraph: number,
  destSubgraph: number,
): ControlLink {
  return new ControlLink(
    systemId,
    1,
    50,
    51,
    70,
    71,
    0,
    linkType,
    sourceSubgraph,
    destSubgraph,
  );
}

function makeUsecase(systemId: number, subgraphSystemIds: number[]): UseCase {
  return new UseCase({
    systemId,
    fileSystemId: 1,
    keyVector: {valueSystemIds: []},
    subgraphSystemIds,
    subgraphPairs: [],
    type: USECASE_TYPE.Linked,
  });
}

function makeContext(
  parts: {
    dataLinks?: DataLink[];
    controlLinks?: ControlLink[];
    usecases?: UseCase[];
  } = {},
): FileValidationContext {
  return {
    fileSystemId: 1,
    preferences: EMPTY_PREFERENCES,
    dataLinks: parts.dataLinks ?? [],
    controlLinks: parts.controlLinks ?? [],
    modules: [],
    definitions: new Map(),
    modulesBySystemId: new Map(),
    usecasesByModuleSystemId: new Map(),
    containers: [],
    containersBySystemId: new Map(),
    propDefBySystemId: new Map(),
    subgraphs: [],
    subgraphsBySystemId: new Map(),
    modulesBySubgraphSystemId: new Map(),
    usecases: parts.usecases ?? [],
  };
}

function usecaseRef(systemId: number) {
  return {entityType: ENTITY_TYPE.UseCase, systemId};
}

describe('DanglingLinkSameGkvRule', () => {
  const rule = new DanglingLinkSameGkvRule();

  it('loads data links, control links and use cases', () => {
    expect([...rule.requiredEntityTypes].sort()).toEqual(
      [
        ENTITY_TYPE.ControlLink,
        ENTITY_TYPE.DataLink,
        ENTITY_TYPE.UseCase,
      ].sort(),
    );
  });

  it('returns no fact for an empty file', () => {
    expect(rule.validate(makeContext())).toEqual([]);
  });

  it('returns no fact for a NORMAL cross-subgraph data link whose subgraphs share a use case', () => {
    const context = makeContext({
      dataLinks: [makeDataLink(10, DATA_LINK_TYPE.Normal, SG_A, SG_B)],
      usecases: [makeUsecase(500, [SG_A, SG_B])],
    });

    expect(rule.validate(context)).toEqual([]);
  });

  it('returns no fact for an INTER_USECASE link whose subgraphs are in different use cases', () => {
    const context = makeContext({
      dataLinks: [makeDataLink(10, DATA_LINK_TYPE.InterUsecase, SG_A, SG_B)],
      usecases: [makeUsecase(500, [SG_A]), makeUsecase(501, [SG_B])],
    });

    expect(rule.validate(context)).toEqual([]);
  });

  it('returns no fact for an INTER_USECASE link whose subgraph is in no use case', () => {
    const context = makeContext({
      dataLinks: [makeDataLink(10, DATA_LINK_TYPE.InterUsecase, SG_A, SG_C)],
      usecases: [makeUsecase(500, [SG_A, SG_B])],
    });

    expect(rule.validate(context)).toEqual([]);
  });

  it('returns one fact, without text or fix options, for an INTER_USECASE data link whose subgraphs share one use case', () => {
    const context = makeContext({
      dataLinks: [makeDataLink(10, DATA_LINK_TYPE.InterUsecase, SG_A, SG_B)],
      usecases: [makeUsecase(500, [SG_A, SG_B]), makeUsecase(501, [SG_B])],
    });

    const facts = rule.validate(context);

    expect(facts).toEqual([
      {
        code: ISSUE_CODE.LINK_DANGLING_SAME_USECASE,
        severity: IssueSeverity.Error,
        category: IssueCategory.Blocking,
        impactedEntity: {entityType: ENTITY_TYPE.DataLink, systemId: 10},
        impactedUsecases: [usecaseRef(500)],
        relatedEntities: {sharedUsecases: [usecaseRef(500)]},
      },
    ]);
    expect(facts[0]).not.toHaveProperty('message');
    expect(facts[0]).not.toHaveProperty('fixOptions');
  });

  it('returns one fact on the control link for an INTER_USECASE control link whose subgraphs share one use case', () => {
    const context = makeContext({
      controlLinks: [
        makeControlLink(20, CONTROL_LINK_TYPE.InterUsecase, SG_A, SG_B),
      ],
      usecases: [makeUsecase(500, [SG_A, SG_B])],
    });

    const facts = rule.validate(context);

    expect(facts).toHaveLength(1);
    expect(facts[0].impactedEntity).toEqual({
      entityType: ENTITY_TYPE.ControlLink,
      systemId: 20,
    });
    expect(facts[0].impactedUsecases).toEqual([usecaseRef(500)]);
  });

  it('returns no fact for a NORMAL cross-subgraph control link whose subgraphs share a use case', () => {
    const context = makeContext({
      controlLinks: [makeControlLink(20, CONTROL_LINK_TYPE.Normal, SG_A, SG_B)],
      usecases: [makeUsecase(500, [SG_A, SG_B])],
    });

    expect(rule.validate(context)).toEqual([]);
  });

  it('returns no fact for a subgraph-internal link', () => {
    const context = makeContext({
      dataLinks: [makeDataLink(10, DATA_LINK_TYPE.Normal, SG_A, SG_A)],
      controlLinks: [makeControlLink(20, CONTROL_LINK_TYPE.Normal, SG_A, SG_A)],
      usecases: [makeUsecase(500, [SG_A])],
    });

    expect(rule.validate(context)).toEqual([]);
  });

  it('lists every shared use case in context order, data links before control links', () => {
    const context = makeContext({
      dataLinks: [makeDataLink(10, DATA_LINK_TYPE.InterUsecase, SG_A, SG_B)],
      controlLinks: [
        makeControlLink(20, CONTROL_LINK_TYPE.InterUsecase, SG_B, SG_A),
      ],
      usecases: [
        makeUsecase(502, [SG_A, SG_B]),
        makeUsecase(501, [SG_B]),
        makeUsecase(500, [SG_B, SG_A]),
      ],
    });

    const facts = rule.validate(context);

    expect(facts.map(f => f.impactedEntity?.systemId)).toEqual([10, 20]);
    expect(facts[0].relatedEntities.sharedUsecases).toEqual([
      usecaseRef(502),
      usecaseRef(500),
    ]);
    expect(facts[1].relatedEntities.sharedUsecases).toEqual([
      usecaseRef(502),
      usecaseRef(500),
    ]);
  });
});

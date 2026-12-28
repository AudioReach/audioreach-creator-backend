/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {describe, expect, it} from '@jest/globals';
import type {DeleteControlLinkResult} from '../../../../../../src/application/usecase-designer/control-links/dto/delete-control-link.dto.js';
import type {DeleteDataLinkResult} from '../../../../../../src/application/usecase-designer/data-links/dto/delete-data-link.dto.js';
import type {DeleteSpfModuleResult} from '../../../../../../src/application/usecase-designer/spf-module/dto/delete-spf-module-result.schema.js';
import {
  buildUsecaseDeletionSummary,
  type UsecaseDeletionSummaryInput,
} from '../../../../../../src/application/usecase-designer/usecase/delete/usecase-deletion-summary.js';

const ids = (...systemIds: number[]) =>
  systemIds.map(systemId => ({systemId: String(systemId)}));

/** The Delete Module result of one module; the buckets not given are empty. */
function moduleDelete(
  moduleSystemId: number,
  result: {
    deleted?: Partial<Omit<DeleteSpfModuleResult['deleted'], 'spfModules'>>;
    updated?: Partial<DeleteSpfModuleResult['updated']>;
  } = {},
): DeleteSpfModuleResult {
  return {
    deleted: {
      spfModules: ids(moduleSystemId),
      subgraphs: [],
      containers: [],
      dataLinks: [],
      controlLinks: [],
      ...result.deleted,
    },
    updated: {containers: [], usecases: [], ...result.updated},
  };
}

/** The result of deleting a data link, or a lone segment when `link` is null. */
const dataLinkDelete = (
  link: number | null,
  segments: number[],
): DeleteDataLinkResult => ({
  deleted: {
    dataLinks: link === null ? [] : ids(link),
    subsystemDataLinks: ids(...segments),
  },
});

/** `dataLinkDelete` for control links, with the intents it cleared. */
const controlLinkDelete = (
  link: number | null,
  segments: number[],
  clearedPorts: Array<[number, number[]]> = [],
): DeleteControlLinkResult => ({
  deleted: {
    controlLinks: link === null ? [] : ids(link),
    subsystemControlLinks: ids(...segments),
  },
  updated: {
    subsystems: clearedPorts.map(([subsystem, ports]) => ({
      systemId: String(subsystem),
      intentsClearedControlPorts: ids(...ports),
    })),
  },
});

const moduleDeletes = (...moduleResults: DeleteSpfModuleResult[]) => ({
  moduleResults,
  emptySubgraphSystemIds: [],
});

function summarize(input: Partial<UsecaseDeletionSummaryInput>) {
  return buildUsecaseDeletionSummary({
    usecaseSystemIds: [10],
    hasSubsystems: false,
    subgraphs: moduleDeletes(),
    dataLinks: [],
    controlLinks: [],
    subsystems: {subsystems: [], dataLinks: [], controlLinks: []},
    ...input,
  });
}

describe('buildUsecaseDeletionSummary', () => {
  it('lists every deleted use case, module and subgraph once, including subgraphs deleted without modules', () => {
    const summary = summarize({
      usecaseSystemIds: [10, 11, 10],
      subgraphs: {
        moduleResults: [
          moduleDelete(21),
          moduleDelete(22, {deleted: {subgraphs: ids(1)}}),
          moduleDelete(23, {deleted: {subgraphs: ids(2)}}),
        ],
        emptySubgraphSystemIds: [3],
      },
    });

    expect(summary.deleted.usecases).toEqual(ids(10, 11));
    expect(summary.deleted.spfModules).toEqual(ids(21, 22, 23));
    expect(summary.deleted.subgraphs).toEqual(ids(1, 2, 3));
  });

  it('reports a container as deleted when a delete deleted it, otherwise once with the stack size of the last delete in it', () => {
    const summary = summarize({
      subgraphs: moduleDeletes(
        moduleDelete(21, {
          updated: {containers: [{systemId: '200', stackSize: 16}]},
        }),
        moduleDelete(22, {
          updated: {containers: [{systemId: '201', stackSize: 4}]},
        }),
        moduleDelete(23, {
          updated: {containers: [{systemId: '200', stackSize: 8}]},
        }),
        moduleDelete(24, {deleted: {containers: ids(201)}}),
      ),
    });

    expect(summary.deleted.containers).toEqual(ids(201));
    expect(summary.updated.containers).toEqual([
      {systemId: '200', stackSize: 8},
    ]);
  });

  it('lists every deleted link once, with all its segments', () => {
    const summary = summarize({
      hasSubsystems: true,
      subgraphs: moduleDeletes(
        moduleDelete(21, {
          deleted: {
            dataLinks: [
              {systemId: '40', subsystemLinks: ids(400)},
              {systemId: '41', subsystemLinks: []},
            ],
            controlLinks: [{systemId: '50', subsystemLinks: []}],
          },
        }),
        moduleDelete(22, {
          deleted: {
            dataLinks: [{systemId: '40', subsystemLinks: ids(400, 401)}],
          },
        }),
      ),
      dataLinks: [dataLinkDelete(42, [])],
    });

    expect(summary.deleted.dataLinks).toEqual([
      {systemId: '40', subsystemLinks: ids(400, 401)},
      {systemId: '41', subsystemLinks: []},
      {systemId: '42', subsystemLinks: []},
    ]);
    expect(summary.deleted.controlLinks).toEqual([
      {systemId: '50', subsystemLinks: []},
    ]);
  });

  it('lists a segment deleted with its link under that link, and a segment deleted on its own as unresolved', () => {
    const summary = summarize({
      hasSubsystems: true,
      subgraphs: moduleDeletes(
        moduleDelete(21, {
          deleted: {
            unresolvedSubsystemDataLinks: ids(500),
            unresolvedSubsystemControlLinks: ids(700),
          },
        }),
      ),
      dataLinks: [dataLinkDelete(42, [420, 421])],
      controlLinks: [controlLinkDelete(60, [600])],
      subsystems: {
        subsystems: [],
        dataLinks: [dataLinkDelete(null, [501]), dataLinkDelete(43, [430])],
        controlLinks: [controlLinkDelete(null, [701])],
      },
    });

    expect(summary.deleted.dataLinks).toEqual([
      {systemId: '42', subsystemLinks: ids(420, 421)},
      {systemId: '43', subsystemLinks: ids(430)},
    ]);
    expect(summary.deleted.unresolvedSubsystemDataLinks).toEqual(ids(500, 501));
    expect(summary.deleted.controlLinks).toEqual([
      {systemId: '60', subsystemLinks: ids(600)},
    ]);
    expect(summary.deleted.unresolvedSubsystemControlLinks).toEqual(
      ids(700, 701),
    );
  });

  it('merges the intents each subsystem lost and leaves out the deleted subsystems', () => {
    const summary = summarize({
      hasSubsystems: true,
      subgraphs: moduleDeletes(
        moduleDelete(21, {
          updated: {
            subsystems: [
              {systemId: '80', intentsClearedControlPorts: ids(800)},
              {systemId: '81', intentsClearedControlPorts: ids(810)},
            ],
          },
        }),
      ),
      controlLinks: [controlLinkDelete(60, [], [[80, [800, 801]]])],
      subsystems: {
        subsystems: [
          {systemId: 81, naturalId: 1, name: 'Voice', parentSystemId: null},
        ],
        dataLinks: [],
        controlLinks: [controlLinkDelete(null, [701], [[81, [811]]])],
      },
    });

    expect(summary.deleted.subsystems).toEqual(ids(81));
    expect(summary.updated.subsystems).toEqual([
      {systemId: '80', intentsClearedControlPorts: ids(800, 801)},
    ]);
  });

  it('leaves out every subsystem field for a file without subsystems', () => {
    const summary = summarize({
      hasSubsystems: false,
      subgraphs: moduleDeletes(
        moduleDelete(21, {deleted: {dataLinks: ids(40)}}),
      ),
    });

    expect(summary).toStrictEqual({
      deleted: {
        usecases: ids(10),
        spfModules: ids(21),
        subgraphs: [],
        containers: [],
        dataLinks: ids(40),
        controlLinks: [],
      },
      updated: {containers: []},
    });
  });

  it('includes every subsystem field, empty when nothing changed, for a file with subsystems', () => {
    const summary = summarize({
      hasSubsystems: true,
      subgraphs: moduleDeletes(
        moduleDelete(21, {
          deleted: {dataLinks: [{systemId: '40', subsystemLinks: []}]},
        }),
      ),
    });

    expect(summary).toStrictEqual({
      deleted: {
        usecases: ids(10),
        spfModules: ids(21),
        subgraphs: [],
        containers: [],
        dataLinks: [{systemId: '40', subsystemLinks: []}],
        controlLinks: [],
        subsystems: [],
        unresolvedSubsystemDataLinks: [],
        unresolvedSubsystemControlLinks: [],
      },
      updated: {containers: [], subsystems: []},
    });
  });
});

/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {jest} from '@jest/globals';
import {RESULT_KIND} from '../../../../../../../src/application/shared/result/result.js';
import {
  createAutoRoutingInput,
  createManualRoutingInput,
  emptyGraphEdits,
} from '../../../../../../../src/application/usecase-designer/use-case-creator/contracts/routing-input.js';
import {RoutingContext} from '../../../../../../../src/application/usecase-designer/use-case-creator/contracts/routing-context.js';
import {
  DELETED_COMPONENT_TYPE,
  MDF_TOPOLOGY_REWRITE_KIND,
  type MdfTopologyRewrite,
  PATH_TERMINATION,
  USECASE_TOPOLOGY_DECISION_KIND,
} from '../../../../../../../src/application/usecase-designer/use-case-creator/contracts/routing-state.js';
import {TopologyChangeAnalysisPhase} from '../../../../../../../src/application/usecase-designer/use-case-creator/phases/topology-change-analysis/topology-change-analysis.phase.js';
import {buildTopologyImpactInventory} from '../../../../../../../src/application/usecase-designer/use-case-creator/phases/topology-change-analysis/topology-impact-inventory.js';
import type {MdfExpansionAnalyzer} from '../../../../../../../src/application/usecase-designer/use-case-creator/phases/topology-change-analysis/mdf-expansion-analyzer.js';
import {UseCase} from '../../../../../../../src/domain/entities/usecase-data/usecase/usecase.js';
import type {ControlLink} from '../../../../../../../src/domain/entities/usecase-data/links/control-link.js';
import type {DataLink} from '../../../../../../../src/domain/entities/usecase-data/links/data-link.js';
import {DATA_LINK_TYPE} from '../../../../../../../src/domain/entities/usecase-data/links/data-link-type.js';
import type {
  SgkvEntry,
  SubgraphRepository,
} from '../../../../../../../src/application/ports/persistence/repositories/subgraph/subgraph.repository.js';
import {CONFIGURATION_INCLUDES} from '../../../../../../../src/application/ports/persistence/query-services/configuration-includes.js';
import {findSubgraphsWithSgkvs} from '../../helpers/routing-reads.js';
import type {ActiveManualUsecaseEdit} from '../../../../../../../src/application/ports/persistence/repositories/usecase/usecase.repository.js';

type UsecaseType = 'EC' | 'ISLAND' | 'LINKED';

interface FixtureOptions {
  readonly mode?: 'AUTO' | 'MANUAL';
  readonly usecases?: readonly UseCase[];
  readonly selectedUsecases?: readonly UseCase[];
  readonly subgraphIds?: readonly number[];
  readonly mdfSubgraphIds?: readonly number[];
  readonly deletedMdfSubgraphIds?: readonly number[];
  readonly committedDataLinks?: readonly DataLink[];
  readonly addedDataLinks?: readonly DataLink[];
  readonly overlayDataLinks?: readonly DataLink[];
  readonly routableDataLinks?: readonly DataLink[];
  readonly overlayControlLinks?: readonly ControlLink[];
  readonly routableControlLinks?: readonly ControlLink[];
  readonly deletedSgs?: readonly number[];
  readonly deletedDataLinks?: readonly DataLink[];
  readonly deletedControlLinks?: readonly ControlLink[];
  readonly requestedSubgraphSystemIds?: readonly number[];
  readonly includedDataLinkSystemIds?: readonly number[];
  readonly includedControlLinkSystemIds?: readonly number[];
  readonly requestedSgkvsBySubgraph?: Readonly<
    Record<number, readonly (readonly number[])[]>
  >;
  readonly sgkvs?: readonly SgkvEntry[];
  readonly activeManualUsecaseEdits?: readonly ActiveManualUsecaseEdit[];
}

function usecase(
  systemId: number,
  subgraphSystemIds: readonly number[],
  subgraphPairs: readonly {
    sourceSubgraphSystemId: number;
    destSubgraphSystemId: number;
  }[],
  type: UsecaseType = 'LINKED',
  valueSystemIds: readonly number[] = [],
): UseCase {
  return new UseCase({
    systemId,
    fileSystemId: 1,
    keyVector: {valueSystemIds: [...valueSystemIds]},
    subgraphSystemIds: [...subgraphSystemIds],
    subgraphPairs: subgraphPairs.map(pair => ({...pair})),
    type,
  });
}

function dataLink(
  systemId: number,
  sourceSubgraphSystemId: number,
  destSubgraphSystemId: number,
  isEc = false,
): DataLink {
  return {
    systemId,
    sourceSubgraphSystemId,
    destSubgraphSystemId,
    linkType: isEc ? DATA_LINK_TYPE.Ec : DATA_LINK_TYPE.Normal,
    isEc,
  } as DataLink;
}

function controlLink(
  systemId: number,
  sourceSubgraphSystemId: number,
  destSubgraphSystemId: number,
): ControlLink {
  return {
    systemId,
    sourceSubgraphSystemId,
    destSubgraphSystemId,
  } as ControlLink;
}

function createFixture(options: FixtureOptions = {}) {
  const committedUsecases = [...(options.usecases ?? [])];
  const selectedUsecases = [...(options.selectedUsecases ?? committedUsecases)];
  const overlayDataLinks = [...(options.overlayDataLinks ?? [])];
  const committedDataLinks = [...(options.committedDataLinks ?? [])];
  const addedDataLinks = [...(options.addedDataLinks ?? [])];
  const routableDataLinks = [
    ...(options.routableDataLinks ?? overlayDataLinks),
  ];
  const overlayControlLinks = [...(options.overlayControlLinks ?? [])];
  const routableControlLinks = [
    ...(options.routableControlLinks ?? overlayControlLinks),
  ];
  const sessionEdits = {
    ...emptyGraphEdits(),
    addedDataLinks,
    deletedSgs: (options.deletedSgs ?? []).map(
      systemId => ({systemId}) as never,
    ),
    deletedDataLinks: [...(options.deletedDataLinks ?? [])],
    deletedControlLinks: [...(options.deletedControlLinks ?? [])],
  };
  const inferredSubgraphIds = new Set<number>(options.subgraphIds ?? []);
  for (const currentUsecase of committedUsecases) {
    for (const systemId of currentUsecase.subgraphSystemIds)
      inferredSubgraphIds.add(systemId);
  }
  for (const link of [
    ...overlayDataLinks,
    ...routableDataLinks,
    ...overlayControlLinks,
    ...routableControlLinks,
  ]) {
    inferredSubgraphIds.add(link.sourceSubgraphSystemId);
    inferredSubgraphIds.add(link.destSubgraphSystemId);
  }
  const subgraphIds = [...inferredSubgraphIds];
  const mdfSubgraphIds = new Set(options.mdfSubgraphIds ?? [3, 5]);
  const requestedSubgraphSystemIds =
    options.requestedSubgraphSystemIds ?? subgraphIds;
  const includedDataLinkSystemIds =
    options.includedDataLinkSystemIds ??
    overlayDataLinks.map(link => link.systemId);
  const includedControlLinkSystemIds =
    options.includedControlLinkSystemIds ??
    overlayControlLinks.map(link => link.systemId);
  const inputInit = {
    fileSystemId: 1,
    selection: {
      selectedUsecaseSystemIds: selectedUsecases.map(
        usecase => usecase.systemId,
      ),
      activeSubgraphs: requestedSubgraphSystemIds.map(systemId => ({
        systemId,
        sgkvs: options.requestedSgkvsBySubgraph?.[systemId] ?? [],
      })),
      includedDataLinkSystemIds,
      includedControlLinkSystemIds,
    },
    selectedUsecases,
    graphSnapshot: {
      subgraphs: subgraphIds.map(systemId => ({
        subgraph: {systemId} as never,
        requestedSgkvs: options.requestedSgkvsBySubgraph?.[systemId] ?? [],
      })),
      mdf: {
        effective: mdfSubgraphIds,
        deleted: new Set(options.deletedMdfSubgraphIds ?? []),
      },
      routableDataLinks,
      routableControlLinks,
      overlayDataLinks,
      overlayControlLinks,
      committedUsecases,
      committedDataLinks,
      sessionEdits,
    },
    activeManualUsecaseEdits: [...(options.activeManualUsecaseEdits ?? [])],
  };
  const input =
    options.mode === 'MANUAL'
      ? createManualRoutingInput({
          ...inputInit,
          manualTopology: {pairs: [], isolatedSubgraphSystemIds: []},
        })
      : createAutoRoutingInput(inputInit);
  const context = new RoutingContext(input);
  const findAllUseCases = jest.fn(() => {
    throw new Error('Phase 2 must not read the usecase repository');
  });
  const findSubgraphs = jest.fn(findSubgraphsWithSgkvs(options.sgkvs));
  const subgraphRepository = {findSubgraphs} as unknown as SubgraphRepository;
  return {context, subgraphRepository, findAllUseCases, findSubgraphs};
}

function runAnalysis(
  service: TopologyChangeAnalysisPhase,
  fixture: ReturnType<typeof createFixture>,
) {
  return service.run(fixture.context, fixture.subgraphRepository);
}

describe('TopologyChangeAnalysisPhase', () => {
  const service = new TopologyChangeAnalysisPhase();

  it('does not apply old deletion impacts to a manual replacement topology', async () => {
    const committed = usecase(
      1,
      [10, 20],
      [{sourceSubgraphSystemId: 10, destSubgraphSystemId: 20}],
    );
    const replacement = usecase(
      1,
      [30, 40],
      [{sourceSubgraphSystemId: 30, destSubgraphSystemId: 40}],
    );
    const oldLink = dataLink(101, 10, 20);
    const selectedLink = dataLink(102, 30, 40);
    const fixture = createFixture({
      usecases: [committed],
      selectedUsecases: [replacement],
      mdfSubgraphIds: [],
      deletedSgs: [10],
      deletedDataLinks: [oldLink],
      committedDataLinks: [oldLink, selectedLink],
      overlayDataLinks: [selectedLink],
      requestedSubgraphSystemIds: [30, 40],
      activeManualUsecaseEdits: [
        {
          changeId: 7,
          operation: 'UPDATE',
          usecase: replacement,
          referencedComponents: {
            sgSystemIds: [30, 40],
            dataLinkSystemIds: [102],
            controlLinkSystemIds: [],
          },
        },
      ],
    });
    expect((await runAnalysis(service, fixture)).kind).toBe(RESULT_KIND.Ok);
    expect(fixture.context.topologyChangeAnalysis).toEqual({
      affectedUsecaseSystemIds: new Set(),
      decisions: [],
    });
  });

  it('does not normalize an obsolete committed pair through MDF after manual replacement', async () => {
    const committed = usecase(
      1,
      [10, 20],
      [{sourceSubgraphSystemId: 10, destSubgraphSystemId: 20}],
    );
    const replacement = usecase(
      1,
      [30, 40],
      [{sourceSubgraphSystemId: 30, destSubgraphSystemId: 40}],
    );
    const oldLink = dataLink(101, 10, 20);
    const links = [
      dataLink(102, 30, 40),
      dataLink(103, 10, 15),
      dataLink(104, 15, 20),
    ];
    const fixture = createFixture({
      usecases: [committed],
      selectedUsecases: [],
      mdfSubgraphIds: [15],
      deletedDataLinks: [oldLink],
      committedDataLinks: [oldLink],
      overlayDataLinks: links,
      requestedSubgraphSystemIds: [30, 40],
      activeManualUsecaseEdits: [
        {
          changeId: 7,
          operation: 'UPDATE',
          usecase: replacement,
          referencedComponents: {
            sgSystemIds: [30, 40],
            dataLinkSystemIds: [102],
            controlLinkSystemIds: [],
          },
        },
      ],
    });
    expect((await runAnalysis(service, fixture)).kind).toBe(RESULT_KIND.Ok);
    expect(fixture.context.topologyChangeAnalysis).toEqual({
      affectedUsecaseSystemIds: new Set(),
      decisions: [],
    });
  });

  it('builds committed impact with SG > data-link > control-link precedence', async () => {
    const currentUsecase = usecase(
      1,
      [10, 20],
      [{sourceSubgraphSystemId: 10, destSubgraphSystemId: 20}],
    );
    const fixture = createFixture({
      usecases: [currentUsecase],
      deletedSgs: [10],
      deletedDataLinks: [dataLink(101, 10, 20)],
      deletedControlLinks: [controlLink(201, 10, 20)],
    });

    const result = await runAnalysis(service, fixture);

    expect(result.kind).toBe(RESULT_KIND.Ok);
    expect(fixture.findAllUseCases).not.toHaveBeenCalled();
    expect(fixture.context.topologyChangeAnalysis).toEqual({
      affectedUsecaseSystemIds: new Set([1]),
      decisions: [
        {
          kind: USECASE_TOPOLOGY_DECISION_KIND.DeleteOrReconstruct,
          usecase: currentUsecase,
          deletedComponent: {
            type: DELETED_COMPONENT_TYPE.Subgraph,
            systemId: 10,
          },
          reconstructionPaths: [],
        },
      ],
    });
  });

  it('removes a sole unsupported control pair without deleting the usecase', async () => {
    const currentUsecase = usecase(
      1,
      [10, 20],
      [{sourceSubgraphSystemId: 10, destSubgraphSystemId: 20}],
    );
    const fixture = createFixture({
      usecases: [currentUsecase],
      deletedControlLinks: [controlLink(201, 10, 20)],
    });

    const result = await runAnalysis(service, fixture);

    expect(result.kind).toBe(RESULT_KIND.Ok);
    expect(fixture.context.topologyChangeAnalysis?.decisions).toEqual([
      {
        kind: USECASE_TOPOLOGY_DECISION_KIND.ControlPairRemoval,
        usecase: currentUsecase,
        removedPairs: [{sourceSubgraphSystemId: 10, destSubgraphSystemId: 20}],
      },
    ]);
    expect(fixture.context.warnings).toEqual([]);
  });

  it('records one analyzer result as an aggregate MDF decision for a pure deleted pair', async () => {
    const currentUsecase = usecase(
      101,
      [10, 20],
      [{sourceSubgraphSystemId: 10, destSubgraphSystemId: 20}],
    );
    const deletedLink = dataLink(501, 10, 20);
    const rewrite: MdfTopologyRewrite = {
      kind: MDF_TOPOLOGY_REWRITE_KIND.DirectToMdf,
      directPair: {
        sourceSubgraphSystemId: 10,
        destSubgraphSystemId: 20,
      },
      mdfSubgraphSystemIds: [30],
      committedPairs: [{sourceSubgraphSystemId: 10, destSubgraphSystemId: 20}],
      normalizedPairs: [
        {sourceSubgraphSystemId: 10, destSubgraphSystemId: 30},
        {sourceSubgraphSystemId: 30, destSubgraphSystemId: 20},
      ],
    };
    const analyze = jest.fn(() => rewrite);
    const analyzer = {analyze} as unknown as MdfExpansionAnalyzer;
    const phase = new TopologyChangeAnalysisPhase(
      undefined,
      undefined,
      analyzer,
    );
    const fixture = createFixture({
      usecases: [currentUsecase],
      subgraphIds: [10, 20, 30],
      deletedDataLinks: [deletedLink],
      routableDataLinks: [dataLink(502, 10, 30), dataLink(503, 30, 20)],
    });

    const result = await runAnalysis(phase, fixture);

    expect(result.kind).toBe(RESULT_KIND.Ok);
    expect(analyze).toHaveBeenCalledTimes(1);
    expect(analyze).toHaveBeenCalledWith(
      deletedLink,
      expect.objectContaining({
        committedUsecasesByDirectedPair: expect.any(Map),
      }),
    );
    expect(fixture.context.topologyChangeAnalysis).toEqual({
      affectedUsecaseSystemIds: new Set(),
      decisions: [
        {
          kind: USECASE_TOPOLOGY_DECISION_KIND.MdfNormalization,
          usecase: currentUsecase,
          rewrites: [rewrite],
          structuralChange: {
            addedSubgraphSystemIds: [30],
            removedSubgraphSystemIds: [],
            addedPairs: rewrite.normalizedPairs,
            removedPairs: [rewrite.directPair],
            resultingSubgraphSystemIds: [10, 20, 30],
            resultingPairs: rewrite.normalizedPairs,
            resultingType: currentUsecase.type,
            sgkvAssignments: [
              {subgraphSystemId: 30, valueDefinitionSystemIds: []},
            ],
          },
        },
      ],
    });
  });

  it('does not require selection for an unselected pure MDF usecase', async () => {
    const currentUsecase = usecase(
      104,
      [1, 5],
      [{sourceSubgraphSystemId: 1, destSubgraphSystemId: 5}],
    );
    const fixture = createFixture({
      usecases: [currentUsecase],
      selectedUsecases: [],
      deletedDataLinks: [dataLink(801, 1, 5)],
      overlayDataLinks: [dataLink(802, 1, 3), dataLink(803, 3, 5)],
      routableDataLinks: [dataLink(802, 1, 3), dataLink(803, 3, 5)],
    });

    const result = await runAnalysis(service, fixture);

    expect(result.kind).toBe(RESULT_KIND.Ok);
    expect(fixture.context.topologyChangeAnalysis).toEqual(
      expect.objectContaining({
        affectedUsecaseSystemIds: new Set(),
        decisions: [
          expect.objectContaining({
            kind: USECASE_TOPOLOGY_DECISION_KIND.MdfNormalization,
            usecase: currentUsecase,
          }),
        ],
      }),
    );
  });

  it.each(['AUTO', 'MANUAL'] as const)(
    'retains automatic MDF analysis but publishes no manual analysis in %s mode',
    async mode => {
      const currentUsecase = usecase(
        105,
        [1, 5],
        [{sourceSubgraphSystemId: 1, destSubgraphSystemId: 5}],
      );
      const fixture = createFixture({
        mode,
        usecases: [currentUsecase],
        selectedUsecases: [],
        deletedDataLinks: [dataLink(811, 1, 5)],
        overlayDataLinks: [dataLink(812, 1, 3), dataLink(813, 3, 5)],
        routableDataLinks: [dataLink(812, 1, 3), dataLink(813, 3, 5)],
      });

      const result = await runAnalysis(service, fixture);

      expect(result.kind).toBe(RESULT_KIND.Ok);
      if (mode === 'MANUAL') {
        expect(fixture.context.topologyChangeAnalysis).toEqual({
          affectedUsecaseSystemIds: new Set<number>(),
          decisions: [],
        });
      } else {
        expect(
          fixture.context.topologyChangeAnalysis?.affectedUsecaseSystemIds,
        ).toEqual(new Set());
        expect(fixture.context.topologyChangeAnalysis?.decisions).toEqual([
          expect.objectContaining({
            kind: USECASE_TOPOLOGY_DECISION_KIND.MdfNormalization,
            usecase: currentUsecase,
          }),
        ]);
      }
      expect(fixture.context.warnings).toEqual([]);
    },
  );

  it('derives DEL-02 from every finalized ordinary decision', async () => {
    const preservedUsecase = usecase(
      102,
      [1, 2, 3],
      [{sourceSubgraphSystemId: 1, destSubgraphSystemId: 2}],
    );
    const islandUsecase = usecase(
      103,
      [10, 20],
      [{sourceSubgraphSystemId: 10, destSubgraphSystemId: 20}],
    );
    const deletedUsecase = usecase(
      104,
      [30, 40],
      [{sourceSubgraphSystemId: 30, destSubgraphSystemId: 40}],
    );
    const fixture = createFixture({
      usecases: [preservedUsecase, islandUsecase, deletedUsecase],
      selectedUsecases: [],
      deletedSgs: [3],
      deletedDataLinks: [dataLink(821, 10, 20), dataLink(822, 30, 40)],
      overlayControlLinks: [controlLink(823, 10, 20)],
    });

    const result = await runAnalysis(service, fixture);

    expect(result).toEqual({
      kind: RESULT_KIND.Fail,
      issues: [
        expect.objectContaining({
          code: 'ARC-ROUTING-DEL-02',
          relatedEntities: {
            unselectedUsecases: [
              {entityType: 'UseCase', systemId: 102},
              {entityType: 'UseCase', systemId: 103},
              {entityType: 'UseCase', systemId: 104},
            ],
          },
        }),
      ],
    });
    expect(fixture.context.topologyChangeAnalysis).toBeNull();
  });

  it('merges compatible analyzer results into one structural MDF change', async () => {
    const currentUsecase = usecase(
      102,
      [10, 20, 40],
      [
        {sourceSubgraphSystemId: 10, destSubgraphSystemId: 20},
        {sourceSubgraphSystemId: 20, destSubgraphSystemId: 40},
      ],
    );
    const firstDeletedLink = dataLink(601, 10, 20);
    const secondDeletedLink = dataLink(602, 20, 40);
    const rewrites = new Map<number, MdfTopologyRewrite>([
      [
        601,
        {
          kind: MDF_TOPOLOGY_REWRITE_KIND.DirectToMdf,
          directPair: {
            sourceSubgraphSystemId: 10,
            destSubgraphSystemId: 20,
          },
          mdfSubgraphSystemIds: [15],
          committedPairs: [
            {sourceSubgraphSystemId: 10, destSubgraphSystemId: 20},
          ],
          normalizedPairs: [
            {sourceSubgraphSystemId: 10, destSubgraphSystemId: 15},
            {sourceSubgraphSystemId: 15, destSubgraphSystemId: 20},
          ],
        },
      ],
      [
        602,
        {
          kind: MDF_TOPOLOGY_REWRITE_KIND.DirectToMdf,
          directPair: {
            sourceSubgraphSystemId: 20,
            destSubgraphSystemId: 40,
          },
          mdfSubgraphSystemIds: [30],
          committedPairs: [
            {sourceSubgraphSystemId: 20, destSubgraphSystemId: 40},
          ],
          normalizedPairs: [
            {sourceSubgraphSystemId: 20, destSubgraphSystemId: 30},
            {sourceSubgraphSystemId: 30, destSubgraphSystemId: 40},
          ],
        },
      ],
    ]);
    const analyze = jest.fn(
      (link: DataLink) => rewrites.get(link.systemId) ?? null,
    );
    const phase = new TopologyChangeAnalysisPhase(undefined, undefined, {
      analyze,
    } as unknown as MdfExpansionAnalyzer);
    const fixture = createFixture({
      usecases: [currentUsecase],
      subgraphIds: [10, 15, 20, 30, 40],
      deletedDataLinks: [firstDeletedLink, secondDeletedLink],
      routableDataLinks: [
        dataLink(603, 10, 15),
        dataLink(604, 15, 20),
        dataLink(605, 20, 30),
        dataLink(606, 30, 40),
      ],
    });

    await runAnalysis(phase, fixture);

    expect(analyze).toHaveBeenCalledTimes(2);
    expect(fixture.context.topologyChangeAnalysis?.decisions).toEqual([
      expect.objectContaining({
        kind: USECASE_TOPOLOGY_DECISION_KIND.MdfNormalization,
        usecase: currentUsecase,
        structuralChange: expect.objectContaining({
          addedSubgraphSystemIds: [15, 30],
          removedPairs: [
            {sourceSubgraphSystemId: 10, destSubgraphSystemId: 20},
            {sourceSubgraphSystemId: 20, destSubgraphSystemId: 40},
          ],
          addedPairs: [
            {sourceSubgraphSystemId: 10, destSubgraphSystemId: 15},
            {sourceSubgraphSystemId: 15, destSubgraphSystemId: 20},
            {sourceSubgraphSystemId: 20, destSubgraphSystemId: 30},
            {sourceSubgraphSystemId: 30, destSubgraphSystemId: 40},
          ],
          resultingSubgraphSystemIds: [10, 15, 20, 30, 40],
        }),
      }),
    ]);
  });

  it('falls back to ordinary deletion when one removed pair has conflicting chains', async () => {
    const currentUsecase = usecase(
      103,
      [10, 20],
      [{sourceSubgraphSystemId: 10, destSubgraphSystemId: 20}],
    );
    const firstDeletedLink = dataLink(701, 10, 20);
    const secondDeletedLink = dataLink(702, 10, 20);
    const analyze = jest.fn(
      (link: DataLink): MdfTopologyRewrite => ({
        kind: MDF_TOPOLOGY_REWRITE_KIND.DirectToMdf,
        directPair: {
          sourceSubgraphSystemId: 10,
          destSubgraphSystemId: 20,
        },
        mdfSubgraphSystemIds: [link.systemId === 701 ? 15 : 16],
        committedPairs: [
          {sourceSubgraphSystemId: 10, destSubgraphSystemId: 20},
        ],
        normalizedPairs: [
          {
            sourceSubgraphSystemId: 10,
            destSubgraphSystemId: link.systemId === 701 ? 15 : 16,
          },
          {
            sourceSubgraphSystemId: link.systemId === 701 ? 15 : 16,
            destSubgraphSystemId: 20,
          },
        ],
      }),
    );
    const phase = new TopologyChangeAnalysisPhase(undefined, undefined, {
      analyze,
    } as unknown as MdfExpansionAnalyzer);
    const fixture = createFixture({
      usecases: [currentUsecase],
      subgraphIds: [10, 15, 16, 20],
      deletedDataLinks: [firstDeletedLink, secondDeletedLink],
    });

    await runAnalysis(phase, fixture);

    expect(fixture.context.topologyChangeAnalysis?.decisions).toEqual([
      expect.objectContaining({
        kind: USECASE_TOPOLOGY_DECISION_KIND.DeleteOrReconstruct,
        usecase: currentUsecase,
        deletedComponent: {
          type: DELETED_COMPONENT_TYPE.DataLink,
          systemId: 701,
        },
      }),
    ]);
  });

  it('treats alternate overlay data support as benign', async () => {
    const currentUsecase = usecase(
      1,
      [10, 20],
      [{sourceSubgraphSystemId: 10, destSubgraphSystemId: 20}],
    );
    const fixture = createFixture({
      usecases: [currentUsecase],
      deletedDataLinks: [dataLink(101, 10, 20)],
      overlayDataLinks: [dataLink(102, 10, 20)],
    });

    await runAnalysis(service, fixture);

    expect(fixture.context.topologyChangeAnalysis).toEqual({
      affectedUsecaseSystemIds: new Set(),
      decisions: [],
    });
  });

  it('creates one automatic island candidate and warning for control-only support', async () => {
    const currentUsecase = usecase(
      1,
      [10, 20],
      [{sourceSubgraphSystemId: 10, destSubgraphSystemId: 20}],
    );
    const fixture = createFixture({
      usecases: [currentUsecase],
      deletedDataLinks: [dataLink(101, 10, 20)],
      overlayControlLinks: [controlLink(201, 10, 20)],
    });

    const result = await runAnalysis(service, fixture);

    expect(result.kind).toBe(RESULT_KIND.Ok);
    expect(fixture.context.topologyChangeAnalysis).toEqual({
      affectedUsecaseSystemIds: new Set([1]),
      decisions: [
        {
          kind: USECASE_TOPOLOGY_DECISION_KIND.TransitionToIsland,
          usecase: currentUsecase,
          dataLinkLossPairs: [
            {
              sourceSubgraphSystemId: 10,
              destSubgraphSystemId: 20,
              deletedDataLinkSystemId: 101,
            },
          ],
          droppedSubgraphSystemIds: [],
        },
      ],
    });
    expect(fixture.context.warnings).toEqual([
      expect.objectContaining({
        code: 'ARC-ROUTING-UC-AUTO-ISLAND',
        impactedEntity: expect.objectContaining({systemId: 1}),
      }),
    ]);
  });

  it('does not transition an ISLAND usecase for control-only survival', async () => {
    const currentUsecase = usecase(
      1,
      [10, 20],
      [{sourceSubgraphSystemId: 10, destSubgraphSystemId: 20}],
      'ISLAND',
    );
    const fixture = createFixture({
      usecases: [currentUsecase],
      deletedDataLinks: [dataLink(101, 10, 20)],
      overlayControlLinks: [controlLink(201, 10, 20)],
    });

    await runAnalysis(service, fixture);

    expect(
      fixture.context.topologyChangeAnalysis?.affectedUsecaseSystemIds,
    ).toEqual(new Set());
    expect(fixture.context.topologyChangeAnalysis?.decisions).toEqual([]);
    expect(fixture.context.warnings).toEqual([]);
  });

  it('merges isolated-member preservation into one degradation decision', async () => {
    const currentUsecase = usecase(
      100,
      [1, 2, 3, 4],
      [
        {sourceSubgraphSystemId: 1, destSubgraphSystemId: 2},
        {sourceSubgraphSystemId: 1, destSubgraphSystemId: 3},
      ],
    );
    const fixture = createFixture({
      usecases: [currentUsecase],
      subgraphIds: [1, 2, 3, 4],
      deletedSgs: [4],
      deletedDataLinks: [dataLink(10, 1, 2)],
      overlayControlLinks: [controlLink(20, 1, 2)],
      overlayDataLinks: [dataLink(30, 1, 3)],
    });

    const result = await runAnalysis(service, fixture);

    expect(result.kind).toBe(RESULT_KIND.Ok);
    expect(fixture.context.topologyChangeAnalysis?.decisions).toHaveLength(1);
    expect(fixture.context.topologyChangeAnalysis?.decisions[0]).toMatchObject({
      kind: 'TRANSITION_TO_ISLAND',
      usecase: {systemId: 100},
      droppedSubgraphSystemIds: [4],
      dataLinkLossPairs: [
        {
          sourceSubgraphSystemId: 1,
          destSubgraphSystemId: 2,
          deletedDataLinkSystemId: 10,
        },
      ],
    });
    expect(
      fixture.context.topologyChangeAnalysis?.affectedUsecaseSystemIds,
    ).toEqual(new Set([100]));
  });

  it('keeps ordinary control-only degradation separate from MDF analysis', async () => {
    const currentUsecase = usecase(
      1,
      [1, 2],
      [{sourceSubgraphSystemId: 1, destSubgraphSystemId: 2}],
    );
    const fixture = createFixture({
      usecases: [currentUsecase],
      subgraphIds: [1, 2, 3],
      deletedDataLinks: [dataLink(101, 1, 2)],
      overlayDataLinks: [dataLink(102, 1, 3), dataLink(103, 3, 2)],
      overlayControlLinks: [controlLink(201, 1, 2)],
      routableDataLinks: [dataLink(102, 1, 3), dataLink(103, 3, 2)],
    });

    await runAnalysis(service, fixture);

    expect(
      fixture.context.topologyChangeAnalysis?.affectedUsecaseSystemIds,
    ).toEqual(new Set([1]));
    expect(fixture.context.topologyChangeAnalysis?.decisions[0]).toEqual(
      expect.objectContaining({
        kind: USECASE_TOPOLOGY_DECISION_KIND.TransitionToIsland,
        dataLinkLossPairs: [
          {
            sourceSubgraphSystemId: 1,
            destSubgraphSystemId: 2,
            deletedDataLinkSystemId: 101,
          },
        ],
      }),
    );
  });

  it.each([
    {
      name: 'normal physical link has the lower system ID',
      normalLinkSystemId: 20,
      ecLinkSystemId: 30,
    },
    {
      name: 'EC physical link has the lower system ID',
      normalLinkSystemId: 30,
      ecLinkSystemId: 20,
    },
  ])(
    'rejects mixed-semantic replacement regardless of physical link ordering: $name',
    async ({normalLinkSystemId, ecLinkSystemId}) => {
      const currentUsecase = usecase(
        100,
        [1, 2],
        [{sourceSubgraphSystemId: 1, destSubgraphSystemId: 2}],
      );
      const fixture = createFixture({
        usecases: [currentUsecase],
        subgraphIds: [1, 2, 3],
        mdfSubgraphIds: [3],
        deletedDataLinks: [dataLink(10, 1, 2)],
        routableDataLinks: [
          dataLink(normalLinkSystemId, 1, 3),
          dataLink(ecLinkSystemId, 1, 3, true),
          dataLink(40, 3, 2),
        ],
      });

      const result = await runAnalysis(service, fixture);

      expect(result.kind).toBe(RESULT_KIND.Ok);
      expect(
        fixture.context.topologyChangeAnalysis?.decisions.filter(
          decision => decision.kind === 'MDF_SUBSTITUTION',
        ),
      ).toHaveLength(0);
      expect(
        fixture.context.topologyChangeAnalysis?.decisions.filter(
          decision => decision.kind === 'DELETE_OR_RECONSTRUCT',
        ),
      ).toHaveLength(1);
      expect(
        fixture.context.topologyChangeAnalysis?.affectedUsecaseSystemIds,
      ).toEqual(new Set([100]));
    },
  );

  it.each([
    {
      name: 'LINKED UC whose deleted EC pair would project to EC',
      storedType: 'LINKED' as const,
      deletedLinkIsEc: true,
      replacementIsEc: true,
    },
    {
      name: 'ISLAND UC whose normal replacement would project to LINKED',
      storedType: 'ISLAND' as const,
      deletedLinkIsEc: false,
      replacementIsEc: false,
    },
  ])(
    'falls back when MDF changes the committed type: $name',
    async scenario => {
      const currentUsecase = usecase(
        110,
        [1, 2],
        [{sourceSubgraphSystemId: 1, destSubgraphSystemId: 2}],
        scenario.storedType,
      );
      const fixture = createFixture({
        usecases: [currentUsecase],
        subgraphIds: [1, 2, 3],
        mdfSubgraphIds: [3],
        deletedDataLinks: [dataLink(10, 1, 2, scenario.deletedLinkIsEc)],
        routableDataLinks: [
          dataLink(20, 1, 3, scenario.replacementIsEc),
          dataLink(30, 3, 2, scenario.replacementIsEc),
        ],
      });

      const result = await runAnalysis(service, fixture);

      expect(result.kind).toBe(RESULT_KIND.Ok);
      expect(
        fixture.context.topologyChangeAnalysis?.decisions.filter(
          decision => decision.kind === 'MDF_SUBSTITUTION',
        ),
      ).toHaveLength(0);
      expect(fixture.context.topologyChangeAnalysis?.decisions).toEqual([
        expect.objectContaining({
          kind: USECASE_TOPOLOGY_DECISION_KIND.DeleteOrReconstruct,
          usecase: currentUsecase,
        }),
      ]);
      expect(
        fixture.context.topologyChangeAnalysis?.affectedUsecaseSystemIds,
      ).toEqual(new Set([110]));
    },
  );

  it('falls back when an EC replacement would leave a second logical EC crossing', async () => {
    const currentUsecase = usecase(
      111,
      [1, 2, 3, 4, 5],
      [
        {sourceSubgraphSystemId: 1, destSubgraphSystemId: 2},
        {sourceSubgraphSystemId: 4, destSubgraphSystemId: 5},
      ],
      'EC',
    );
    const fixture = createFixture({
      usecases: [currentUsecase],
      subgraphIds: [1, 2, 3, 4, 5],
      mdfSubgraphIds: [3],
      deletedDataLinks: [dataLink(10, 1, 2, true)],
      routableDataLinks: [
        dataLink(20, 1, 3, true),
        dataLink(30, 3, 2, true),
        dataLink(40, 4, 5, true),
      ],
    });

    const result = await runAnalysis(service, fixture);

    expect(result.kind).toBe(RESULT_KIND.Ok);
    expect(fixture.context.topologyChangeAnalysis?.decisions).toEqual([
      expect.objectContaining({
        kind: USECASE_TOPOLOGY_DECISION_KIND.DeleteOrReconstruct,
        usecase: currentUsecase,
      }),
    ]);
    expect(
      fixture.context.topologyChangeAnalysis?.affectedUsecaseSystemIds,
    ).toEqual(new Set([111]));
  });

  it('counts one multi-hop EC replacement chain as one logical crossing', async () => {
    const currentUsecase = usecase(
      112,
      [1, 2],
      [{sourceSubgraphSystemId: 1, destSubgraphSystemId: 2}],
      'EC',
    );
    const fixture = createFixture({
      usecases: [currentUsecase],
      subgraphIds: [1, 2, 3, 4],
      mdfSubgraphIds: [3, 4],
      deletedDataLinks: [dataLink(10, 1, 2, true)],
      routableDataLinks: [
        dataLink(20, 1, 3, true),
        dataLink(30, 3, 4, true),
        dataLink(40, 4, 2, true),
      ],
    });

    const result = await runAnalysis(service, fixture);

    expect(result.kind).toBe(RESULT_KIND.Ok);
    expect(fixture.context.topologyChangeAnalysis?.decisions).toEqual([
      expect.objectContaining({
        kind: USECASE_TOPOLOGY_DECISION_KIND.MdfNormalization,
        usecase: currentUsecase,
      }),
    ]);
    expect(
      fixture.context.topologyChangeAnalysis?.affectedUsecaseSystemIds,
    ).toEqual(new Set());
  });

  it('indexes committed usecases by exact stored direction', async () => {
    const forward = usecase(
      101,
      [10, 20],
      [{sourceSubgraphSystemId: 10, destSubgraphSystemId: 20}],
    );
    const reverse = usecase(
      102,
      [20, 10],
      [{sourceSubgraphSystemId: 20, destSubgraphSystemId: 10}],
    );
    const fixture = createFixture({
      usecases: [forward, reverse],
      deletedDataLinks: [dataLink(900, 10, 20)],
    });

    await runAnalysis(service, fixture);

    expect(fixture.context.topologyChangeAnalysis?.decisions).toEqual([
      expect.objectContaining({
        kind: USECASE_TOPOLOGY_DECISION_KIND.DeleteOrReconstruct,
        usecase: forward,
      }),
    ]);
  });

  it('uses unordered support but directed routable adjacency', () => {
    const currentUsecase = usecase(
      101,
      [10, 20],
      [{sourceSubgraphSystemId: 10, destSubgraphSystemId: 20}],
    );
    const fixture = createFixture({
      usecases: [currentUsecase],
      subgraphIds: [10, 20, 30],
      overlayControlLinks: [controlLink(901, 20, 10)],
      routableDataLinks: [dataLink(902, 10, 30), dataLink(903, 30, 20)],
    });

    const topology = buildTopologyImpactInventory(
      fixture.context.input.graphSnapshot,
    );

    expect(topology.survivingControlLinkPairKeys).toEqual(new Set(['10>20']));
    expect(topology.routableAdjacency.get(10)).toEqual([
      {destSubgraphSystemId: 30, isEc: false},
    ]);
  });

  it('reports deletion selection required before scope incompleteness', async () => {
    const currentUsecase = usecase(
      1,
      [10, 20],
      [{sourceSubgraphSystemId: 10, destSubgraphSystemId: 20}],
    );
    const fixture = createFixture({
      usecases: [currentUsecase],
      selectedUsecases: [],
      deletedDataLinks: [dataLink(101, 10, 20)],
      requestedSubgraphSystemIds: [10],
      includedDataLinkSystemIds: [],
    });

    const result = await runAnalysis(service, fixture);

    expect(result).toEqual({
      kind: RESULT_KIND.Fail,
      issues: [
        expect.objectContaining({
          code: 'ARC-ROUTING-DEL-02',
        }),
      ],
    });
    expect(fixture.context.topologyChangeAnalysis).toBeNull();
  });

  it('fails when a surviving subgraph of an affected usecase is absent from scope', async () => {
    const currentUsecase = usecase(
      1,
      [10, 20],
      [{sourceSubgraphSystemId: 10, destSubgraphSystemId: 20}],
    );
    const fixture = createFixture({
      usecases: [currentUsecase],
      deletedDataLinks: [dataLink(101, 10, 20)],
      requestedSubgraphSystemIds: [10],
      includedDataLinkSystemIds: [],
    });

    const result = await runAnalysis(service, fixture);

    expect(result).toEqual({
      kind: RESULT_KIND.Fail,
      issues: [
        expect.objectContaining({
          code: 'ARC-ROUTING-DELETION-SCOPE-INCOMPLETE',
        }),
      ],
    });
  });

  it('does not expand deletion closure from deleted control-link endpoints', async () => {
    const fixture = createFixture({
      deletedControlLinks: [controlLink(201, 30, 40)],
      requestedSubgraphSystemIds: [],
    });

    const result = await runAnalysis(service, fixture);

    expect(result.kind).toBe(RESULT_KIND.Ok);
    expect(
      fixture.context.topologyChangeAnalysis?.affectedUsecaseSystemIds,
    ).toEqual(new Set());
  });

  it('does not reject deleted entities when no committed usecase is affected', async () => {
    const fixture = createFixture({
      deletedSgs: [30],
      deletedDataLinks: [dataLink(101, 10, 20)],
      deletedControlLinks: [controlLink(201, 30, 40)],
      requestedSubgraphSystemIds: [10, 20, 30, 40],
    });

    const result = await runAnalysis(service, fixture);

    expect(result.kind).toBe(RESULT_KIND.Ok);
  });

  it('publishes no topology decisions in manual mode', async () => {
    const currentUsecase = usecase(
      1,
      [1, 2, 3],
      [
        {sourceSubgraphSystemId: 1, destSubgraphSystemId: 2},
        {sourceSubgraphSystemId: 2, destSubgraphSystemId: 3},
      ],
    );
    const fixture = createFixture({
      mode: 'MANUAL',
      usecases: [currentUsecase],
      deletedDataLinks: [dataLink(101, 2, 3)],
      overlayDataLinks: [dataLink(102, 1, 2)],
      routableDataLinks: [dataLink(102, 1, 2)],
    });

    const result = await runAnalysis(service, fixture);

    expect(result.kind).toBe(RESULT_KIND.Ok);
    expect(fixture.context.topologyChangeAnalysis).toEqual({
      affectedUsecaseSystemIds: new Set<number>(),
      decisions: [],
    });
    expect(fixture.context.warnings).toEqual([]);
  });

  it('publishes an empty analysis for manual deletion-impact input', async () => {
    const currentUsecase = usecase(
      2,
      [10, 20],
      [{sourceSubgraphSystemId: 10, destSubgraphSystemId: 20}],
    );
    const fixture = createFixture({
      mode: 'MANUAL',
      usecases: [currentUsecase],
      selectedUsecases: [],
      deletedDataLinks: [dataLink(103, 10, 20)],
    });

    const result = await runAnalysis(service, fixture);

    expect(result.kind).toBe(RESULT_KIND.Ok);
    expect(fixture.context.topologyChangeAnalysis).toEqual({
      affectedUsecaseSystemIds: new Set<number>(),
      decisions: [],
    });
  });

  it('keeps the automatic deletion gate for the same input', async () => {
    const currentUsecase = usecase(
      2,
      [10, 20],
      [{sourceSubgraphSystemId: 10, destSubgraphSystemId: 20}],
    );
    const fixture = createFixture({
      usecases: [currentUsecase],
      selectedUsecases: [],
      deletedDataLinks: [dataLink(103, 10, 20)],
    });

    const result = await runAnalysis(service, fixture);

    expect(result.kind).toBe(RESULT_KIND.Fail);
    expect(result.kind === RESULT_KIND.Fail && result.issues[0]).toEqual(
      expect.objectContaining({code: 'ARC-ROUTING-DEL-02'}),
    );
    expect(fixture.context.topologyChangeAnalysis).toBeNull();
  });

  it('preserves a multi-path usecase when only an isolated SG is deleted', async () => {
    const currentUsecase = usecase(
      1,
      [1, 2, 3],
      [{sourceSubgraphSystemId: 1, destSubgraphSystemId: 2}],
    );
    const fixture = createFixture({
      usecases: [currentUsecase],
      subgraphIds: [1, 2],
      deletedSgs: [3],
      overlayDataLinks: [dataLink(101, 1, 2)],
    });

    await runAnalysis(service, fixture);

    expect(fixture.context.topologyChangeAnalysis?.decisions).toEqual([
      {
        kind: USECASE_TOPOLOGY_DECISION_KIND.Preserve,
        usecase: currentUsecase,
        droppedSubgraphSystemIds: [3],
      },
    ]);
  });

  it('keeps a broken multi-path usecase marked without reconstruction', async () => {
    const currentUsecase = usecase(
      1,
      [1, 2, 3],
      [
        {sourceSubgraphSystemId: 1, destSubgraphSystemId: 2},
        {sourceSubgraphSystemId: 1, destSubgraphSystemId: 3},
      ],
    );
    const fixture = createFixture({
      usecases: [currentUsecase],
      subgraphIds: [1, 2],
      deletedSgs: [3],
      overlayDataLinks: [dataLink(101, 1, 2)],
    });

    await runAnalysis(service, fixture);

    expect(fixture.context.topologyChangeAnalysis?.decisions).toEqual([
      {
        kind: USECASE_TOPOLOGY_DECISION_KIND.DeleteOrReconstruct,
        usecase: currentUsecase,
        deletedComponent: {
          type: DELETED_COMPONENT_TYPE.Subgraph,
          systemId: 3,
        },
        reconstructionPaths: [],
      },
    ]);
  });

  it('emits every bounded single-path reconstruction alternative', async () => {
    const currentUsecase = usecase(
      1,
      [1, 3],
      [{sourceSubgraphSystemId: 1, destSubgraphSystemId: 3}],
    );
    const fixture = createFixture({
      usecases: [currentUsecase],
      subgraphIds: [1, 2, 3, 4],
      deletedDataLinks: [dataLink(101, 1, 3)],
      overlayDataLinks: [
        dataLink(102, 1, 2),
        dataLink(103, 2, 3),
        dataLink(104, 1, 4),
        dataLink(105, 4, 3),
      ],
      routableDataLinks: [
        dataLink(102, 1, 2),
        dataLink(103, 2, 3),
        dataLink(104, 1, 4),
        dataLink(105, 4, 3),
      ],
    });

    await runAnalysis(service, fixture);

    expect(fixture.context.topologyChangeAnalysis?.decisions[0]).toEqual({
      kind: USECASE_TOPOLOGY_DECISION_KIND.DeleteOrReconstruct,
      usecase: currentUsecase,
      deletedComponent: {
        type: DELETED_COMPONENT_TYPE.DataLink,
        systemId: 101,
      },
      reconstructionPaths: [
        {
          subgraphSystemIds: [1, 2, 3],
          termination: PATH_TERMINATION.NaturalLeaf,
          ecBoundaryLinkId: null,
        },
        {
          subgraphSystemIds: [1, 4, 3],
          termination: PATH_TERMINATION.NaturalLeaf,
          ecBoundaryLinkId: null,
        },
      ],
    });
  });

  it('terminates cyclic reconstruction branches and marks an unreconstructable UC', async () => {
    const currentUsecase = usecase(
      1,
      [1, 3],
      [{sourceSubgraphSystemId: 1, destSubgraphSystemId: 3}],
    );
    const fixture = createFixture({
      usecases: [currentUsecase],
      subgraphIds: [1, 2, 3],
      deletedDataLinks: [dataLink(101, 1, 3)],
      overlayDataLinks: [dataLink(102, 1, 2), dataLink(103, 2, 1)],
      routableDataLinks: [dataLink(102, 1, 2), dataLink(103, 2, 1)],
    });

    await runAnalysis(service, fixture);

    expect(fixture.context.topologyChangeAnalysis?.decisions[0]).toEqual(
      expect.objectContaining({
        kind: USECASE_TOPOLOGY_DECISION_KIND.DeleteOrReconstruct,
        deletedComponent: {
          type: DELETED_COMPONENT_TYPE.DataLink,
          systemId: 101,
        },
      }),
    );
  });

  it('crosses an unchanged legacy EC boundary after loading endpoint baselines', async () => {
    const currentUsecase = usecase(
      1,
      [1, 2, 3, 4],
      [
        {sourceSubgraphSystemId: 1, destSubgraphSystemId: 2},
        {sourceSubgraphSystemId: 2, destSubgraphSystemId: 3},
        {sourceSubgraphSystemId: 3, destSubgraphSystemId: 4},
      ],
      'EC',
    );
    const fixture = createFixture({
      usecases: [currentUsecase],
      subgraphIds: [1, 2, 3, 4, 5],
      deletedDataLinks: [dataLink(101, 1, 2)],
      overlayDataLinks: [
        dataLink(102, 1, 5),
        dataLink(103, 5, 2),
        dataLink(104, 2, 3, true),
        dataLink(105, 3, 4),
      ],
      routableDataLinks: [
        dataLink(102, 1, 5),
        dataLink(103, 5, 2),
        dataLink(104, 2, 3, true),
        dataLink(105, 3, 4),
      ],
    });

    await runAnalysis(service, fixture);

    expect(fixture.findAllUseCases).not.toHaveBeenCalled();
    expect(fixture.findSubgraphs).toHaveBeenCalledWith(
      1,
      [2, 3],
      CONFIGURATION_INCLUDES.FullDetails,
    );
    expect(fixture.context.topologyChangeAnalysis?.decisions[0]).toEqual({
      kind: USECASE_TOPOLOGY_DECISION_KIND.DeleteOrReconstruct,
      usecase: currentUsecase,
      deletedComponent: {
        type: DELETED_COMPONENT_TYPE.DataLink,
        systemId: 101,
      },
      reconstructionPaths: [
        {
          subgraphSystemIds: [1, 5, 2, 3, 4],
          termination: PATH_TERMINATION.NaturalLeaf,
          ecBoundaryLinkId: null,
        },
      ],
    });
  });

  it('checks only logical endpoints for a legacy MDF-transparent EC boundary', async () => {
    const currentUsecase = usecase(
      1,
      [1, 2, 3, 4, 5],
      [
        {sourceSubgraphSystemId: 1, destSubgraphSystemId: 2},
        {sourceSubgraphSystemId: 2, destSubgraphSystemId: 3},
        {sourceSubgraphSystemId: 3, destSubgraphSystemId: 4},
        {sourceSubgraphSystemId: 4, destSubgraphSystemId: 5},
      ],
      'EC',
    );
    const fixture = createFixture({
      usecases: [currentUsecase],
      subgraphIds: [1, 2, 3, 4, 5, 6],
      mdfSubgraphIds: [3],
      deletedDataLinks: [dataLink(101, 1, 2)],
      overlayDataLinks: [
        dataLink(102, 1, 6),
        dataLink(103, 6, 2),
        dataLink(104, 2, 3, true),
        dataLink(105, 3, 4, true),
        dataLink(106, 4, 5),
      ],
      routableDataLinks: [
        dataLink(102, 1, 6),
        dataLink(103, 6, 2),
        dataLink(104, 2, 3, true),
        dataLink(105, 3, 4, true),
        dataLink(106, 4, 5),
      ],
    });

    await runAnalysis(service, fixture);

    expect(fixture.findSubgraphs).toHaveBeenCalledWith(
      1,
      [2, 4],
      CONFIGURATION_INCLUDES.FullDetails,
    );
    expect(fixture.context.topologyChangeAnalysis?.decisions[0]).toEqual(
      expect.objectContaining({
        reconstructionPaths: [
          {
            subgraphSystemIds: [1, 6, 2, 3, 4, 5],
            termination: PATH_TERMINATION.NaturalLeaf,
            ecBoundaryLinkId: null,
          },
        ],
      }),
    );
  });

  it('keeps a changed legacy EC boundary closed after comparing endpoint SGKVs', async () => {
    const currentUsecase = usecase(
      1,
      [1, 2, 3, 4],
      [
        {sourceSubgraphSystemId: 1, destSubgraphSystemId: 2},
        {sourceSubgraphSystemId: 2, destSubgraphSystemId: 3},
        {sourceSubgraphSystemId: 3, destSubgraphSystemId: 4},
      ],
      'EC',
    );
    const selectedUsecase = new UseCase({
      systemId: 1,
      fileSystemId: 1,
      keyVector: {valueSystemIds: [99]},
      subgraphSystemIds: [1, 2, 3, 4],
      subgraphPairs: [
        {sourceSubgraphSystemId: 1, destSubgraphSystemId: 2},
        {sourceSubgraphSystemId: 2, destSubgraphSystemId: 3},
        {sourceSubgraphSystemId: 3, destSubgraphSystemId: 4},
      ],
      type: 'EC',
    });
    const fixture = createFixture({
      usecases: [currentUsecase],
      selectedUsecases: [selectedUsecase],
      subgraphIds: [1, 2, 3, 4, 5],
      deletedDataLinks: [dataLink(101, 1, 2)],
      overlayDataLinks: [
        dataLink(102, 1, 5),
        dataLink(103, 5, 2),
        dataLink(104, 2, 3, true),
        dataLink(105, 3, 4),
      ],
      routableDataLinks: [
        dataLink(102, 1, 5),
        dataLink(103, 5, 2),
        dataLink(104, 2, 3, true),
        dataLink(105, 3, 4),
      ],
      requestedSgkvsBySubgraph: {2: [[99]]},
    });

    await runAnalysis(service, fixture);

    expect(fixture.findAllUseCases).not.toHaveBeenCalled();
    expect(fixture.findSubgraphs).toHaveBeenCalledWith(
      1,
      [2, 3],
      CONFIGURATION_INCLUDES.FullDetails,
    );
    expect(fixture.context.topologyChangeAnalysis?.decisions[0]).toEqual(
      expect.objectContaining({
        kind: USECASE_TOPOLOGY_DECISION_KIND.DeleteOrReconstruct,
        deletedComponent: {
          type: DELETED_COMPONENT_TYPE.DataLink,
          systemId: 101,
        },
      }),
    );
  });

  it('filters endpoint baselines by surviving selected UC values before crossing a legacy EC boundary', async () => {
    const legacyUsecase = usecase(
      1,
      [1, 2, 3, 4],
      [
        {sourceSubgraphSystemId: 1, destSubgraphSystemId: 2},
        {sourceSubgraphSystemId: 2, destSubgraphSystemId: 3},
        {sourceSubgraphSystemId: 3, destSubgraphSystemId: 4},
      ],
      'EC',
    );
    const survivingUsecase = usecase(
      2,
      [6, 7],
      [{sourceSubgraphSystemId: 6, destSubgraphSystemId: 7}],
      'LINKED',
      [10, 20],
    );
    const fixture = createFixture({
      usecases: [legacyUsecase, survivingUsecase],
      selectedUsecases: [legacyUsecase, survivingUsecase],
      subgraphIds: [1, 2, 3, 4, 5, 6, 7],
      deletedDataLinks: [dataLink(101, 1, 2)],
      overlayDataLinks: [
        dataLink(102, 1, 5),
        dataLink(103, 5, 2),
        dataLink(104, 2, 3, true),
        dataLink(105, 3, 4),
      ],
      routableDataLinks: [
        dataLink(102, 1, 5),
        dataLink(103, 5, 2),
        dataLink(104, 2, 3, true),
        dataLink(105, 3, 4),
      ],
      requestedSgkvsBySubgraph: {2: [[20, 10]], 3: [[20]]},
      sgkvs: [
        {
          sgSystemId: 2,
          sgkvSystemId: 200,
          keyValues: [
            {keyDefSystemId: 1, valueDefSystemId: 10},
            {keyDefSystemId: 2, valueDefSystemId: 20},
            {keyDefSystemId: 3, valueDefSystemId: 30},
          ],
        },
        {
          sgSystemId: 3,
          sgkvSystemId: 300,
          keyValues: [{keyDefSystemId: 2, valueDefSystemId: 20}],
        },
      ],
    });

    await runAnalysis(service, fixture);

    expect(fixture.findSubgraphs).toHaveBeenCalledTimes(1);
    expect(fixture.findSubgraphs).toHaveBeenCalledWith(
      1,
      [2, 3],
      CONFIGURATION_INCLUDES.FullDetails,
    );
    expect(fixture.context.topologyChangeAnalysis?.decisions[0]).toEqual({
      kind: USECASE_TOPOLOGY_DECISION_KIND.DeleteOrReconstruct,
      usecase: legacyUsecase,
      deletedComponent: {
        type: DELETED_COMPONENT_TYPE.DataLink,
        systemId: 101,
      },
      reconstructionPaths: [
        {
          subgraphSystemIds: [1, 5, 2, 3, 4],
          termination: PATH_TERMINATION.NaturalLeaf,
          ecBoundaryLinkId: null,
        },
      ],
    });
  });

  it('does not load SGKV baselines in manual mode', async () => {
    const currentUsecase = usecase(
      1,
      [1, 2, 3, 4],
      [
        {sourceSubgraphSystemId: 1, destSubgraphSystemId: 2},
        {sourceSubgraphSystemId: 2, destSubgraphSystemId: 3},
        {sourceSubgraphSystemId: 3, destSubgraphSystemId: 4},
      ],
      'EC',
    );
    const fixture = createFixture({
      mode: 'MANUAL',
      usecases: [currentUsecase],
      deletedDataLinks: [dataLink(101, 1, 2)],
      overlayDataLinks: [dataLink(102, 2, 3, true), dataLink(103, 3, 4)],
    });

    await runAnalysis(service, fixture);

    expect(fixture.findSubgraphs).not.toHaveBeenCalled();
  });

  it('publishes one stable decision per impacted committed UC across every outcome', async () => {
    const mdfOnly = usecase(
      101,
      [10, 20],
      [{sourceSubgraphSystemId: 10, destSubgraphSystemId: 20}],
    );
    const preserved = usecase(
      102,
      [40, 50, 60],
      [{sourceSubgraphSystemId: 40, destSubgraphSystemId: 50}],
    );
    const island = usecase(
      103,
      [70, 80],
      [{sourceSubgraphSystemId: 70, destSubgraphSystemId: 80}],
    );
    const reconstruct = usecase(
      104,
      [90, 100],
      [{sourceSubgraphSystemId: 90, destSubgraphSystemId: 100}],
    );
    const incompleteMdf = usecase(
      105,
      [110, 120, 130],
      [
        {sourceSubgraphSystemId: 110, destSubgraphSystemId: 120},
        {sourceSubgraphSystemId: 120, destSubgraphSystemId: 130},
      ],
    );
    const benignSupport = usecase(
      106,
      [140, 150],
      [{sourceSubgraphSystemId: 140, destSubgraphSystemId: 150}],
    );
    const originalTopology = [
      ...mdfOnly.subgraphSystemIds,
      ...preserved.subgraphSystemIds,
      ...island.subgraphSystemIds,
      ...reconstruct.subgraphSystemIds,
      ...incompleteMdf.subgraphSystemIds,
      ...benignSupport.subgraphSystemIds,
    ];
    const fixture = createFixture({
      usecases: [
        reconstruct,
        benignSupport,
        mdfOnly,
        incompleteMdf,
        island,
        preserved,
      ],
      selectedUsecases: [preserved, island, reconstruct, incompleteMdf],
      subgraphIds: [...new Set([...originalTopology, 30, 35])],
      mdfSubgraphIds: [30, 35],
      deletedSgs: [60],
      deletedDataLinks: [
        dataLink(1001, 10, 20),
        dataLink(1002, 70, 80),
        dataLink(1003, 90, 100),
        dataLink(1004, 110, 120),
        dataLink(1005, 120, 130),
        dataLink(1006, 140, 150),
      ],
      overlayDataLinks: [
        dataLink(1009, 40, 50),
        dataLink(1010, 10, 30),
        dataLink(1011, 30, 20),
        dataLink(1012, 110, 35),
        dataLink(1013, 35, 120),
        dataLink(1014, 140, 150),
      ],
      routableDataLinks: [
        dataLink(1009, 40, 50),
        dataLink(1010, 10, 30),
        dataLink(1011, 30, 20),
        dataLink(1012, 110, 35),
        dataLink(1013, 35, 120),
        dataLink(1014, 140, 150),
      ],
      overlayControlLinks: [controlLink(1020, 70, 80)],
    });

    const result = await runAnalysis(service, fixture);

    expect(result.kind).toBe(RESULT_KIND.Ok);
    expect(
      fixture.context.topologyChangeAnalysis?.decisions.map(decision => [
        decision.usecase.systemId,
        decision.kind,
      ]),
    ).toEqual([
      [101, USECASE_TOPOLOGY_DECISION_KIND.MdfNormalization],
      [102, USECASE_TOPOLOGY_DECISION_KIND.Preserve],
      [103, USECASE_TOPOLOGY_DECISION_KIND.TransitionToIsland],
      [104, USECASE_TOPOLOGY_DECISION_KIND.DeleteOrReconstruct],
      [105, USECASE_TOPOLOGY_DECISION_KIND.DeleteOrReconstruct],
    ]);
    expect(
      fixture.context.topologyChangeAnalysis?.affectedUsecaseSystemIds,
    ).toEqual(new Set([102, 103, 104, 105]));
    expect(fixture.context.topologyChangeAnalysis?.decisions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          usecase: mdfOnly,
          kind: USECASE_TOPOLOGY_DECISION_KIND.MdfNormalization,
        }),
        expect.objectContaining({
          usecase: preserved,
          kind: USECASE_TOPOLOGY_DECISION_KIND.Preserve,
          droppedSubgraphSystemIds: [60],
        }),
        expect.objectContaining({
          usecase: island,
          kind: USECASE_TOPOLOGY_DECISION_KIND.TransitionToIsland,
        }),
        expect.objectContaining({
          usecase: reconstruct,
          kind: USECASE_TOPOLOGY_DECISION_KIND.DeleteOrReconstruct,
          reconstructionPaths: [],
        }),
        expect.objectContaining({
          usecase: incompleteMdf,
          kind: USECASE_TOPOLOGY_DECISION_KIND.DeleteOrReconstruct,
          reconstructionPaths: [],
        }),
      ]),
    );
    expect(fixture.context.warnings).toHaveLength(1);
    expect(fixture.context.warnings[0]).toEqual(
      expect.objectContaining({
        code: 'ARC-ROUTING-UC-AUTO-ISLAND',
        impactedEntity: expect.objectContaining({systemId: 103}),
      }),
    );
    expect(mdfOnly.subgraphSystemIds).toEqual([10, 20]);
    expect(mdfOnly.subgraphPairs).toEqual([
      {sourceSubgraphSystemId: 10, destSubgraphSystemId: 20},
    ]);
  });

  it('uses only snapshot evidence plus the conditional legacy EC baseline read', async () => {
    const currentUsecase = usecase(
      107,
      [1, 2],
      [{sourceSubgraphSystemId: 1, destSubgraphSystemId: 2}],
    );
    const fixture = createFixture({
      usecases: [currentUsecase],
      selectedUsecases: [],
      deletedDataLinks: [dataLink(1101, 1, 2)],
      overlayDataLinks: [dataLink(1102, 1, 3), dataLink(1103, 3, 2)],
      routableDataLinks: [dataLink(1102, 1, 3), dataLink(1103, 3, 2)],
      mdfSubgraphIds: [3],
    });
    fixture.findSubgraphs.mockImplementation(() => {
      throw new Error('non-EC Phase 2 must not read SGKVs');
    });

    const result = await runAnalysis(service, fixture);

    expect(result.kind).toBe(RESULT_KIND.Ok);
    expect(fixture.findSubgraphs).not.toHaveBeenCalled();
  });
});

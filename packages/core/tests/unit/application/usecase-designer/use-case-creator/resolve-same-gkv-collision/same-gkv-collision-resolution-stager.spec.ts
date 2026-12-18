/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {describe, expect, it, jest} from '@jest/globals';
import {SOURCE} from '../../../../../../src/application/shared/change-vocabulary.js';
import type {AutoRoutingInput} from '../../../../../../src/application/usecase-designer/use-case-creator/contracts/routing-input.js';
import {
  USECASE_CANDIDATE_KIND,
  type AutoUsecaseCandidate,
} from '../../../../../../src/application/usecase-designer/use-case-creator/contracts/routing-state.js';
import type {SameGkvCollisionGroup} from '../../../../../../src/application/usecase-designer/use-case-creator/contracts/same-gkv-collision.js';
import {SameGkvCollisionService} from '../../../../../../src/application/usecase-designer/use-case-creator/phases/classification/same-gkv-collision.service.js';
import {SameGkvCollisionResolutionStager} from '../../../../../../src/application/usecase-designer/use-case-creator/resolve-same-gkv-collision/same-gkv-collision-resolution-stager.js';
import {DATA_LINK_TYPE} from '../../../../../../src/domain/entities/usecase-data/links/data-link-type.js';
import {UseCase} from '../../../../../../src/domain/entities/usecase-data/usecase/usecase.js';
import {USECASE_TYPE} from '../../../../../../src/domain/entities/usecase-data/usecase/usecase-type.js';
import type {SubgraphPair} from '../../../../../../src/application/ports/persistence/repositories/shared/links-for-pair.js';

function candidate(
  path: number[],
  assignmentValues: ReadonlyMap<number, readonly number[]> = new Map([
    [path[0], [100]],
  ]),
  controlLinkPairs: readonly SubgraphPair[] = [],
): AutoUsecaseCandidate {
  return {
    kind: USECASE_CANDIDATE_KIND.Auto,
    path: {
      subgraphSystemIds: path,
      termination: 'NATURAL_LEAF',
      ecBoundaryLinkId: null,
    },
    sgkvAssignment: new Map(
      path.map(systemId => [
        systemId,
        {
          keyValues: (assignmentValues.get(systemId) ?? []).map(value => ({
            keyDefSystemId: 1,
            valueDefSystemId: value,
          })),
        },
      ]),
    ),
    gkv: [{keyDefSystemId: 1, valueDefSystemId: 100}],
    controlLinkPairs,
  };
}

function existing(path: number[]): UseCase {
  return new UseCase({
    type: USECASE_TYPE.Linked,
    systemId: 55,
    fileSystemId: 1,
    keyVector: {valueSystemIds: [100]},
    subgraphSystemIds: path,
    subgraphPairs: path.slice(1).map((destSubgraphSystemId, index) => ({
      sourceSubgraphSystemId: path[index],
      destSubgraphSystemId,
    })),
  });
}

function input(
  routableDataLinks: readonly unknown[] = [],
  overlayControlLinks: readonly unknown[] = [],
): AutoRoutingInput {
  return {
    fileSystemId: 1,
    graphSnapshot: {
      mdf: {effective: new Set(), deleted: new Set()},
      routableDataLinks,
      overlayDataLinks: routableDataLinks,
      overlayControlLinks,
    },
  } as AutoRoutingInput;
}

function collisionGroup(
  candidates: readonly AutoUsecaseCandidate[],
  existingUsecase: UseCase | null = null,
): SameGkvCollisionGroup {
  return new SameGkvCollisionService().createGroup({
    gkvValueSystemIds: [100],
    candidates,
    existingUsecase,
    manualOverrides: [],
  });
}

function select(
  group: SameGkvCollisionGroup,
  candidateToSelect: AutoUsecaseCandidate,
) {
  const alternative = group.alternatives.find(
    item => item.kind === 'NEW' && item.candidate === candidateToSelect,
  );
  if (!alternative) throw new Error('Candidate alternative not found');
  return {
    mode: 'SELECT_CANDIDATE' as const,
    collisionId: group.collisionId,
    alternativeId: alternative.alternativeId,
  };
}

describe('SameGkvCollisionResolutionStager', () => {
  it('creates only the candidate selected by alternative ID', async () => {
    const create = jest.fn(async () => ({systemId: 900, changeId: 901}));
    const first = candidate([10, 20]);
    const selected = candidate([30, 40]);
    const third = candidate([50, 60]);
    const group = collisionGroup([first, selected, third]);

    await new SameGkvCollisionResolutionStager().stage(
      group,
      select(group, selected),
      input(),
      {getUsecaseRepository: () => ({create})} as never,
      {getNextId: jest.fn(async () => 900)} as never,
    );

    expect(create).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({subgraphSystemIds: [30, 40]}),
      {source: SOURCE.Manual},
      expect.any(Object),
      [
        {subgraphSystemId: 30, valueDefinitionSystemIds: [100]},
        {subgraphSystemId: 40, valueDefinitionSystemIds: []},
      ],
    );
  });

  it('MERGE_ALL unions four disjoint alternatives without artificial pairs', async () => {
    const create = jest.fn(async () => ({systemId: 900, changeId: 901}));
    const group = collisionGroup([
      candidate([10, 20]),
      candidate([30, 40]),
      candidate([50, 60]),
      candidate([70, 80]),
    ]);

    await new SameGkvCollisionResolutionStager().stage(
      group,
      {mode: 'MERGE_ALL', collisionId: group.collisionId},
      input(),
      {getUsecaseRepository: () => ({create})} as never,
      {getNextId: jest.fn(async () => 900)} as never,
    );

    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        subgraphSystemIds: [10, 20, 30, 40, 50, 60, 70, 80],
        subgraphPairs: [
          {sourceSubgraphSystemId: 10, destSubgraphSystemId: 20},
          {sourceSubgraphSystemId: 30, destSubgraphSystemId: 40},
          {sourceSubgraphSystemId: 50, destSubgraphSystemId: 60},
          {sourceSubgraphSystemId: 70, destSubgraphSystemId: 80},
        ],
      }),
      {source: SOURCE.Manual},
      expect.any(Object),
      expect.any(Array),
    );
  });

  it('unions SGKV values into one addition per merged subgraph', async () => {
    const create = jest.fn(async () => ({systemId: 900, changeId: 901}));
    const group = collisionGroup([
      candidate([10, 20]),
      candidate([20, 30], new Map([[20, [100]]])),
    ]);

    await new SameGkvCollisionResolutionStager().stage(
      group,
      {mode: 'MERGE_ALL', collisionId: group.collisionId},
      input(),
      {getUsecaseRepository: () => ({create})} as never,
      {getNextId: jest.fn(async () => 900)} as never,
    );

    expect(create).toHaveBeenCalledWith(
      expect.any(Object),
      {source: SOURCE.Manual},
      expect.any(Object),
      [
        {subgraphSystemId: 10, valueDefinitionSystemIds: [100]},
        {subgraphSystemId: 20, valueDefinitionSystemIds: [100]},
        {subgraphSystemId: 30, valueDefinitionSystemIds: []},
      ],
    );
  });

  it('updates existing identity and recomputes type for MERGE_ALL', async () => {
    const applyStructuralChange = jest.fn(async () => ({
      systemId: 55,
      changeId: 56,
    }));
    const committed = existing([20, 30]);
    const group = collisionGroup([candidate([10, 20])], committed);

    await new SameGkvCollisionResolutionStager().stage(
      group,
      {mode: 'MERGE_ALL', collisionId: group.collisionId},
      input([
        {
          sourceSubgraphSystemId: 10,
          destSubgraphSystemId: 20,
          linkType: DATA_LINK_TYPE.Ec,
        },
        {
          sourceSubgraphSystemId: 20,
          destSubgraphSystemId: 30,
          linkType: DATA_LINK_TYPE.Normal,
        },
      ]),
      {getUsecaseRepository: () => ({applyStructuralChange})} as never,
      {getNextId: jest.fn()} as never,
    );

    expect(applyStructuralChange).toHaveBeenCalledWith(
      55,
      expect.objectContaining({
        addedSgSystemIds: [10],
        newType: USECASE_TYPE.Ec,
      }),
      {source: SOURCE.Manual},
      expect.any(Object),
      [
        {subgraphSystemId: 10, valueDefinitionSystemIds: [100]},
        {subgraphSystemId: 20, valueDefinitionSystemIds: []},
        {subgraphSystemId: 30, valueDefinitionSystemIds: []},
      ],
    );
  });

  it('attaches the candidate control-link pair when merging into the existing UseCase', async () => {
    const merging = candidate([10, 20, 30], new Map([[10, [100]]]), [
      {sourceSubgraphSystemId: 10, destSubgraphSystemId: 30},
    ]);
    const group = collisionGroup([merging], existing([10, 20, 30]));
    const applyStructuralChange = jest
      .fn()
      .mockResolvedValue({systemId: 55, changeId: 900});

    await new SameGkvCollisionResolutionStager().stage(
      group,
      {mode: 'MERGE_ALL', collisionId: group.collisionId},
      input([
        {
          systemId: 1,
          sourceSubgraphSystemId: 10,
          destSubgraphSystemId: 20,
          linkType: DATA_LINK_TYPE.Normal,
        },
        {
          systemId: 2,
          sourceSubgraphSystemId: 20,
          destSubgraphSystemId: 30,
          linkType: DATA_LINK_TYPE.Normal,
        },
      ]),
      {getUsecaseRepository: () => ({applyStructuralChange})} as never,
      {getNextId: jest.fn()} as never,
    );

    expect(applyStructuralChange.mock.calls[0]?.[1]).toMatchObject({
      addedPairs: [{sourceSubgraphSystemId: 10, destSubgraphSystemId: 30}],
    });
  });

  it('persists the control-link pair when the user selects a candidate', async () => {
    const selected = candidate([10, 20, 30], new Map([[10, [100]]]), [
      {sourceSubgraphSystemId: 10, destSubgraphSystemId: 30},
    ]);
    const group = collisionGroup([selected]);
    const create = jest.fn().mockResolvedValue({systemId: 700, changeId: 900});

    await new SameGkvCollisionResolutionStager().stage(
      group,
      select(group, selected),
      input([
        {
          systemId: 1,
          sourceSubgraphSystemId: 10,
          destSubgraphSystemId: 20,
          linkType: DATA_LINK_TYPE.Normal,
        },
        {
          systemId: 2,
          sourceSubgraphSystemId: 20,
          destSubgraphSystemId: 30,
          linkType: DATA_LINK_TYPE.Normal,
        },
      ]),
      {getUsecaseRepository: () => ({create})} as never,
      {getNextId: jest.fn().mockResolvedValue(700)} as never,
    );

    expect(create.mock.calls[0]?.[0].subgraphPairs).toContainEqual({
      sourceSubgraphSystemId: 10,
      destSubgraphSystemId: 30,
    });
  });

  it('does not add a control pair when the existing UseCase stores its reverse', async () => {
    const merging = candidate([20, 30, 40], new Map([[20, [100]]]), [
      {sourceSubgraphSystemId: 20, destSubgraphSystemId: 40},
    ]);
    const group = collisionGroup([merging], existing([40, 20]));
    const applyStructuralChange = jest
      .fn()
      .mockResolvedValue({systemId: 55, changeId: 900});

    await new SameGkvCollisionResolutionStager().stage(
      group,
      {mode: 'MERGE_ALL', collisionId: group.collisionId},
      input([
        {
          systemId: 1,
          sourceSubgraphSystemId: 20,
          destSubgraphSystemId: 30,
          linkType: DATA_LINK_TYPE.Normal,
        },
        {
          systemId: 2,
          sourceSubgraphSystemId: 30,
          destSubgraphSystemId: 40,
          linkType: DATA_LINK_TYPE.Normal,
        },
      ]),
      {getUsecaseRepository: () => ({applyStructuralChange})} as never,
      {getNextId: jest.fn()} as never,
    );

    expect(applyStructuralChange.mock.calls[0]?.[1]).toMatchObject({
      addedPairs: [
        {sourceSubgraphSystemId: 20, destSubgraphSystemId: 30},
        {sourceSubgraphSystemId: 30, destSubgraphSystemId: 40},
      ],
    });
  });

  it('replaces an existing UC topology without replacing its identity or metadata', async () => {
    const deleteUsecase = jest.fn(async () => ({systemId: 55, changeId: 56}));
    const create = jest.fn(async () => ({systemId: 900, changeId: 901}));
    const applyStructuralChange = jest.fn(async () => ({
      systemId: 55,
      changeId: 57,
    }));
    const getNextId = jest.fn(async () => 900);
    const selected = candidate([10, 20]);
    const retained = existing([30, 40]);
    retained.alias = 'existing-owner';
    retained.aliasId = 7;
    retained.categories = ['voice'];
    const before = JSON.stringify(retained);
    const group = collisionGroup([selected], retained);

    const changes = await new SameGkvCollisionResolutionStager().stage(
      group,
      select(group, selected),
      input([
        {
          systemId: 1,
          sourceSubgraphSystemId: 10,
          destSubgraphSystemId: 20,
          linkType: DATA_LINK_TYPE.Normal,
        },
        {
          systemId: 2,
          sourceSubgraphSystemId: 30,
          destSubgraphSystemId: 40,
          linkType: DATA_LINK_TYPE.Normal,
        },
      ]),
      {
        getUsecaseRepository: () => ({
          delete: deleteUsecase,
          create,
          applyStructuralChange,
        }),
      } as never,
      {getNextId} as never,
    );

    expect(applyStructuralChange).toHaveBeenCalledWith(
      55,
      {
        removedSgSystemIds: [30, 40],
        addedSgSystemIds: [10, 20],
        removedPairs: [{sourceSubgraphSystemId: 30, destSubgraphSystemId: 40}],
        addedPairs: [{sourceSubgraphSystemId: 10, destSubgraphSystemId: 20}],
        newType: USECASE_TYPE.Linked,
      },
      {source: SOURCE.Manual},
      {
        sgSystemIds: [10, 20],
        dataLinkSystemIds: [1],
        controlLinkSystemIds: [],
      },
      [
        {subgraphSystemId: 10, valueDefinitionSystemIds: [100]},
        {subgraphSystemId: 20, valueDefinitionSystemIds: []},
      ],
    );
    expect(changes).toEqual([
      {systemId: 55, changeId: 57, operation: 'UPDATE', source: SOURCE.Manual},
    ]);
    expect(JSON.stringify(retained)).toBe(before);
    expect(deleteUsecase).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
    expect(getNextId).not.toHaveBeenCalled();
  });

  it('retains shared members and pairs while removing obsolete replacement topology', async () => {
    const selected = candidate([10, 20, 40]);
    const group = collisionGroup([selected], existing([10, 20, 30]));
    const applyStructuralChange = jest.fn(async () => ({
      systemId: 55,
      changeId: 57,
    }));
    await new SameGkvCollisionResolutionStager().stage(
      group,
      select(group, selected),
      input([
        {
          systemId: 1,
          sourceSubgraphSystemId: 10,
          destSubgraphSystemId: 20,
          linkType: DATA_LINK_TYPE.Normal,
        },
        {
          systemId: 2,
          sourceSubgraphSystemId: 20,
          destSubgraphSystemId: 40,
          linkType: DATA_LINK_TYPE.Normal,
        },
      ]),
      {getUsecaseRepository: () => ({applyStructuralChange})} as never,
      {getNextId: jest.fn()} as never,
    );
    expect(applyStructuralChange).toHaveBeenCalledWith(
      55,
      {
        removedSgSystemIds: [30],
        addedSgSystemIds: [40],
        removedPairs: [{sourceSubgraphSystemId: 20, destSubgraphSystemId: 30}],
        addedPairs: [{sourceSubgraphSystemId: 20, destSubgraphSystemId: 40}],
        newType: USECASE_TYPE.Linked,
      },
      {source: SOURCE.Manual},
      expect.objectContaining({sgSystemIds: [10, 20, 40]}),
      expect.any(Array),
    );
  });

  it('replaces a directed pair with its reverse and references only the selected direction', async () => {
    const selected = candidate([20, 10]);
    const group = collisionGroup([selected], existing([10, 20]));
    const applyStructuralChange = jest.fn(async () => ({
      systemId: 55,
      changeId: 57,
    }));
    await new SameGkvCollisionResolutionStager().stage(
      group,
      select(group, selected),
      input([
        {
          systemId: 1,
          sourceSubgraphSystemId: 10,
          destSubgraphSystemId: 20,
          linkType: DATA_LINK_TYPE.Normal,
        },
        {
          systemId: 2,
          sourceSubgraphSystemId: 20,
          destSubgraphSystemId: 10,
          linkType: DATA_LINK_TYPE.Normal,
        },
      ]),
      {getUsecaseRepository: () => ({applyStructuralChange})} as never,
      {getNextId: jest.fn()} as never,
    );
    expect(applyStructuralChange).toHaveBeenCalledWith(
      55,
      {
        removedSgSystemIds: [],
        addedSgSystemIds: [],
        removedPairs: [{sourceSubgraphSystemId: 10, destSubgraphSystemId: 20}],
        addedPairs: [{sourceSubgraphSystemId: 20, destSubgraphSystemId: 10}],
        newType: USECASE_TYPE.Linked,
      },
      {source: SOURCE.Manual},
      {
        sgSystemIds: [10, 20],
        dataLinkSystemIds: [2],
        controlLinkSystemIds: [],
      },
      expect.any(Array),
    );
  });

  it('retains selected control-link dependencies using subgraph IDs during replacement', async () => {
    const selected = candidate([10, 20, 30], new Map([[10, [100]]]), [
      {sourceSubgraphSystemId: 10, destSubgraphSystemId: 30},
    ]);
    const group = collisionGroup([selected], existing([40, 50]));
    const applyStructuralChange = jest.fn(async () => ({
      systemId: 55,
      changeId: 57,
    }));
    await new SameGkvCollisionResolutionStager().stage(
      group,
      select(group, selected),
      input(
        [
          {
            systemId: 1,
            sourceSubgraphSystemId: 10,
            destSubgraphSystemId: 20,
            linkType: DATA_LINK_TYPE.Normal,
          },
          {
            systemId: 2,
            sourceSubgraphSystemId: 20,
            destSubgraphSystemId: 30,
            linkType: DATA_LINK_TYPE.Normal,
          },
        ],
        [
          {
            systemId: 3,
            peerNodeASystemId: 3000,
            peerNodeBSystemId: 1000,
            sourceSubgraphSystemId: 30,
            destSubgraphSystemId: 10,
          },
          {
            systemId: 4,
            peerNodeASystemId: 4000,
            peerNodeBSystemId: 5000,
            sourceSubgraphSystemId: 40,
            destSubgraphSystemId: 50,
          },
        ],
      ),
      {getUsecaseRepository: () => ({applyStructuralChange})} as never,
      {getNextId: jest.fn()} as never,
    );
    expect(applyStructuralChange).toHaveBeenCalledWith(
      55,
      expect.objectContaining({newType: USECASE_TYPE.Linked}),
      {source: SOURCE.Manual},
      {
        sgSystemIds: [10, 20, 30],
        dataLinkSystemIds: [1, 2],
        controlLinkSystemIds: [3],
      },
      expect.any(Array),
    );
  });

  it('KEEP_EXISTING confirms only the existing topology without changing content', async () => {
    const retained = existing([30, 40]);
    const before = JSON.stringify(retained);
    const group = collisionGroup([candidate([10, 20])], retained);
    const applyStructuralChange = jest.fn(async () => ({
      systemId: 55,
      changeId: 56,
    }));
    const create = jest.fn();
    const deleteUsecase = jest.fn();
    const getNextId = jest.fn();
    const routingInput = input(
      [
        {systemId: 1, sourceSubgraphSystemId: 30, destSubgraphSystemId: 40},
        {systemId: 2, sourceSubgraphSystemId: 10, destSubgraphSystemId: 20},
        {systemId: 3, sourceSubgraphSystemId: 40, destSubgraphSystemId: 30},
      ],
      [
        {
          systemId: 4,
          peerNodeASystemId: 4000,
          peerNodeBSystemId: 3000,
          sourceSubgraphSystemId: 40,
          destSubgraphSystemId: 30,
        },
        {
          systemId: 5,
          peerNodeASystemId: 1000,
          peerNodeBSystemId: 2000,
          sourceSubgraphSystemId: 10,
          destSubgraphSystemId: 20,
        },
      ],
    );

    await expect(
      new SameGkvCollisionResolutionStager().stage(
        group,
        {mode: 'KEEP_EXISTING', collisionId: group.collisionId},
        routingInput,
        {
          getUsecaseRepository: () => ({
            applyStructuralChange,
            create,
            delete: deleteUsecase,
          }),
        } as never,
        {getNextId} as never,
      ),
    ).resolves.toEqual([
      {systemId: 55, changeId: 56, operation: 'UPDATE', source: SOURCE.Manual},
    ]);
    expect(applyStructuralChange).toHaveBeenCalledTimes(1);
    expect(applyStructuralChange).toHaveBeenCalledWith(
      55,
      {},
      {source: SOURCE.Manual},
      {
        sgSystemIds: [30, 40],
        dataLinkSystemIds: [1],
        controlLinkSystemIds: [4],
      },
    );
    expect(JSON.stringify(retained)).toBe(before);
    expect(create).not.toHaveBeenCalled();
    expect(deleteUsecase).not.toHaveBeenCalled();
    expect(getNextId).not.toHaveBeenCalled();
  });

  it('rejects a selected candidate whose SGKV additions do not match its GKV', async () => {
    const invalid = candidate([10], new Map([[10, [200]]]));
    const group = collisionGroup([invalid, candidate([20])]);

    await expect(
      new SameGkvCollisionResolutionStager().stage(
        group,
        select(group, invalid),
        input(),
        {getUsecaseRepository: jest.fn()} as never,
        {getNextId: jest.fn()} as never,
      ),
    ).rejects.toThrow('SGKV assignments do not match candidate GKV');
  });
});

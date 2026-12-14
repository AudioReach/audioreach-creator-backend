/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {In} from 'typeorm';
import type {EntityManager} from 'typeorm';
import {
  CHANGE_OPERATION,
  CHANGE_STATUS,
  CONTROL_LINK_TYPE,
  DATA_LINK_TYPE,
  SOURCE,
  UseCase,
  computeOrphanSubsystemSystemIds,
} from '@arc/core';
import type {
  ActiveManualUsecaseEdit,
  CommitGraphSnapshot,
  CommitProjection,
  CommitProjectionQuery,
  CommitUsecaseProjectionModel,
  UsecaseSgkvAssignment,
  WriteContext,
} from '@arc/core';
import type {EditActionRow} from '../../entity-schema/edit-session/edit-action.schema.js';
import {ENTITY_NAMES} from '../../entity-schema/entity-table-names.js';
import type {EntityName} from '../../entity-schema/entity-table-names.js';
import type {ValueDefinitionBase} from '../../entity-schema/definitions/key-value/value-definition.schema.js';
import type {ControlLinkBase} from '../../entity-schema/usecase-data/Links/control-link.js';
import type {DataLinkBase} from '../../entity-schema/usecase-data/Links/data-link.js';
import type {SpfModuleBase} from '../../entity-schema/usecase-data/module/spf-module.schema.js';
import type {NodeBase} from '../../entity-schema/usecase-data/node/node.schema.js';
import type {SubgraphBase} from '../../entity-schema/usecase-data/subgraph/subgraph.schema.js';
import type {SubsystemBase} from '../../entity-schema/usecase-data/subsystem/subsystem.js';
import type {UseCaseBase} from '../../entity-schema/usecase-data/use-case.js';
import type {UseCaseSubgraphBase} from '../../entity-schema/usecase-data/use-case-subgraph.schema.js';
import type {UseCaseSubgraphPairBase} from '../../entity-schema/usecase-data/use-case-subgraph-pair.schema.js';
import {EditActionsQueryService} from '../../queries/edit-session/edit-actions-query-service.js';
import {
  toControlLink,
  toDataLink,
} from '../../queries/link/link-entity-mappers.js';
import {
  parseReferencedComponents,
  parseSgkvAssignments,
} from '../../repositories/usecase/usecase-edit-payload.js';
import {ApplyEditActionReducer} from './apply-edit-action-reducer.js';
import type {ReducedEditAction} from './apply-changes.types.js';

/** The rows of each table the commit checks read, keyed by systemId. */
interface ProjectedTables {
  readonly subgraphs: Map<number, SubgraphBase>;
  readonly dataLinks: Map<number, DataLinkBase>;
  readonly controlLinks: Map<number, ControlLinkBase>;
  readonly usecases: Map<number, UseCaseBase>;
  readonly memberships: Map<number, UseCaseSubgraphBase>;
  readonly pairs: Map<number, UseCaseSubgraphPairBase>;
  readonly nodes: Map<number, NodeBase>;
  readonly subsystems: Map<number, SubsystemBase>;
  readonly modules: Map<number, SpfModuleBase>;
  readonly values: Map<number, ValueDefinitionBase>;
}

type TableKey = keyof ProjectedTables;

const TABLE_KEY_BY_ENTITY: Partial<Record<EntityName, TableKey>> = {
  [ENTITY_NAMES.Subgraph]: 'subgraphs',
  [ENTITY_NAMES.DataLink]: 'dataLinks',
  [ENTITY_NAMES.ControlLink]: 'controlLinks',
  [ENTITY_NAMES.UseCase]: 'usecases',
  [ENTITY_NAMES.UseCaseSubgraph]: 'memberships',
  [ENTITY_NAMES.UseCaseSubgraphPair]: 'pairs',
  [ENTITY_NAMES.Node]: 'nodes',
  [ENTITY_NAMES.Subsystem]: 'subsystems',
  [ENTITY_NAMES.SpfModule]: 'modules',
  [ENTITY_NAMES.ValueDefinition]: 'values',
};

/** Tables whose edit actions belong to a use case aggregate. */
const USECASE_TABLES: ReadonlySet<EntityName> = new Set([
  ENTITY_NAMES.UseCase,
  ENTITY_NAMES.UseCaseSubgraph,
  ENTITY_NAMES.UseCaseSubgraphPair,
  ENTITY_NAMES.UsecaseGkvValues,
]);

const ROUTED_DATA_LINK_TYPES: ReadonlySet<DataLinkBase['linkType']> = new Set([
  DATA_LINK_TYPE.Normal,
  DATA_LINK_TYPE.Ec,
]);

const ascending = (left: number, right: number): number => left - right;

function sortedIds(ids: Iterable<number>): number[] {
  return [...new Set(ids)].sort(ascending);
}

function byId<T extends {systemId: number}>(
  rows: readonly T[],
): Map<number, T> {
  return new Map(rows.map(row => [row.systemId, row]));
}

function cloneTables(tables: ProjectedTables): ProjectedTables {
  return {
    subgraphs: new Map(tables.subgraphs),
    dataLinks: new Map(tables.dataLinks),
    controlLinks: new Map(tables.controlLinks),
    usecases: new Map(tables.usecases),
    memberships: new Map(tables.memberships),
    pairs: new Map(tables.pairs),
    nodes: new Map(tables.nodes),
    subsystems: new Map(tables.subsystems),
    modules: new Map(tables.modules),
    values: new Map(tables.values),
  };
}

/**
 * Applies reduced STAGED actions to a copy of the committed rows, the way
 * the fixed-order executor applies them to the tables. Actions on tables the
 * checks do not read are ignored.
 */
function applyInMemory(
  committed: ProjectedTables,
  actions: readonly ReducedEditAction[],
): ProjectedTables {
  const projected = cloneTables(committed);
  for (const action of actions) {
    const key = TABLE_KEY_BY_ENTITY[action.tableName];
    if (key === undefined) continue;
    const rows = projected[key] as unknown as Map<
      number,
      Record<string, unknown>
    >;
    const id = action.targetSystemId;
    if (action.operation === CHANGE_OPERATION.Delete) {
      rows.delete(id);
    } else if (action.operation === CHANGE_OPERATION.Create) {
      rows.set(id, {...action.values, systemId: id});
    } else {
      const current = rows.get(id);
      // An update of a row outside this file's committed rows has no effect
      // on this file's graph.
      if (current !== undefined) rows.set(id, {...current, ...action.values});
    }
  }
  return projected;
}

function groupBy<T>(
  rows: Iterable<T>,
  keyOf: (row: T) => number,
): Map<number, T[]> {
  const groups = new Map<number, T[]>();
  for (const row of rows) {
    const key = keyOf(row);
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  return groups;
}

/**
 * Builds the use case projection models. Memberships and pairs are kept even
 * when they name a subgraph that no longer exists: that is what the checks
 * look for.
 */
function buildUsecaseProjectionModels(
  tables: ProjectedTables,
): CommitUsecaseProjectionModel[] {
  const membershipsByUsecase = groupBy(
    tables.memberships.values(),
    row => row.usecaseSystemId,
  );
  const pairsByUsecase = groupBy(
    bySystemId(tables.pairs.values()),
    row => row.usecaseSystemId,
  );
  return sortedIds(tables.usecases.keys()).map(systemId => {
    const usecase = tables.usecases.get(systemId) as UseCaseBase;
    return {
      systemId,
      type: usecase.type,
      subgraphSystemIds: sortedIds(
        (membershipsByUsecase.get(systemId) ?? []).map(
          row => row.subgraphSystemId,
        ),
      ),
      pairs: (pairsByUsecase.get(systemId) ?? []).map(row => ({
        sourceSubgraphSystemId: row.sourceSubgraphSystemId,
        destSubgraphSystemId: row.destSubgraphSystemId,
      })),
    };
  });
}

function findOrphanSubsystemSystemIds(tables: ProjectedTables): number[] {
  const parentOf = (systemId: number): number | null =>
    tables.nodes.get(systemId)?.parentSystemId ?? null;
  return [
    ...computeOrphanSubsystemSystemIds(
      [...tables.subsystems.keys()].map(systemId => ({
        systemId,
        parentSystemId: parentOf(systemId),
      })),
      [...tables.modules.keys()].map(systemId => parentOf(systemId)),
    ),
  ];
}

function bySystemId<T extends {systemId: number}>(rows: Iterable<T>): T[] {
  return [...rows].sort((left, right) =>
    ascending(left.systemId, right.systemId),
  );
}

function buildGraphSnapshot(tables: ProjectedTables): CommitGraphSnapshot {
  // The same links routing reads (findIntraUcLinks): between two different
  // subgraphs, Normal or Ec data links and Normal control links.
  const dataLinks = bySystemId(tables.dataLinks.values()).filter(
    row =>
      ROUTED_DATA_LINK_TYPES.has(row.linkType) &&
      row.sourceSubgraphSystemId !== row.destSubgraphSystemId,
  );
  const controlLinks = bySystemId(tables.controlLinks.values()).filter(
    row =>
      row.linkType === CONTROL_LINK_TYPE.Normal &&
      row.sourceSubgraphSystemId !== row.destSubgraphSystemId,
  );
  const interUsecaseDataLinks = bySystemId(tables.dataLinks.values()).filter(
    row => row.linkType === DATA_LINK_TYPE.InterUsecase,
  );
  const interUsecaseControlLinks = bySystemId(
    tables.controlLinks.values(),
  ).filter(row => row.linkType === CONTROL_LINK_TYPE.InterUsecase);
  return {
    subgraphSystemIds: sortedIds(tables.subgraphs.keys()),
    dataLinks: dataLinks.map(row => toDataLink(row)),
    controlLinks: controlLinks.map(row => toControlLink(row)),
    interUsecaseDataLinks: interUsecaseDataLinks.map(row => toDataLink(row)),
    interUsecaseControlLinks: interUsecaseControlLinks.map(row =>
      toControlLink(row),
    ),
    usecases: buildUsecaseProjectionModels(tables),
    orphanSubsystemSystemIds: findOrphanSubsystemSystemIds(tables),
  };
}

interface UsecaseChangeSets {
  readonly created: readonly number[];
  readonly updated: readonly number[];
  readonly deleted: readonly number[];
}

/**
 * Classifies the use cases the STAGED actions touch. A use case is created
 * or deleted when its UseCase row is; any other STAGED action on one of its
 * tables makes it updated. Edit actions carry the use case id as aggregateId.
 */
function classifyUsecases(
  stagedRows: readonly EditActionRow[],
  actions: readonly ReducedEditAction[],
): UsecaseChangeSets {
  const rootIds = (operation: ReducedEditAction['operation']): number[] =>
    sortedIds(
      actions
        .filter(
          action =>
            action.tableName === ENTITY_NAMES.UseCase &&
            action.operation === operation,
        )
        .map(action => action.targetSystemId),
    );
  const created = rootIds(CHANGE_OPERATION.Create);
  const deleted = rootIds(CHANGE_OPERATION.Delete);
  const createdOrDeleted = new Set([...created, ...deleted]);
  const updated = sortedIds(
    stagedRows
      .filter(row => USECASE_TABLES.has(row.targetTable))
      .map(row => row.aggregateId)
      .filter(id => !createdOrDeleted.has(id)),
  );
  return {created, updated, deleted};
}

function stagedDeletionIds(
  actions: readonly ReducedEditAction[],
  tableName: EntityName,
): number[] {
  return sortedIds(
    actions
      .filter(
        action =>
          action.tableName === tableName &&
          action.operation === CHANGE_OPERATION.Delete,
      )
      .map(action => action.targetSystemId),
  );
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/**
 * Takes the SGKV assignments of each created or updated use case from its
 * latest STAGED UseCase row that carries them. The reducer strips them, so
 * they are read from the rows; deleted use cases contribute nothing.
 */
function collectSgkvAssignments(
  stagedRows: readonly EditActionRow[],
  keptUsecaseSystemIds: readonly number[],
): UsecaseSgkvAssignment[] {
  const latestFirst = stagedRows
    .filter(row => row.targetTable === ENTITY_NAMES.UseCase)
    .sort((left, right) => right.changeId - left.changeId);
  return keptUsecaseSystemIds.flatMap(usecaseSystemId => {
    for (const row of latestFirst) {
      if (row.targetSystemId !== usecaseSystemId) continue;
      const assignments = parseSgkvAssignments(asRecord(row.newValue));
      if (assignments !== undefined) return assignments;
    }
    return [];
  });
}

/**
 * Reads what the active session's commit will change, before it is applied
 * (FR-COMMIT-01, FR-KV-COMMIT-01).
 *
 * `before` comes from the committed tables. `after` is `before` with the
 * STAGED edit actions applied in memory, reduced by the same
 * `ApplyEditActionReducer` that apply uses. UNSTAGED rows are never read.
 */
export class TypeOrmCommitProjectionQuery implements CommitProjectionQuery {
  constructor(
    private readonly manager: EntityManager,
    private readonly writeContext: WriteContext,
  ) {}

  async load(): Promise<CommitProjection> {
    const {sessionId, fileSystemId} = this.writeContext.session;
    const stagedRows = await new EditActionsQueryService(this.manager).query({
      sessionId,
      changeStatus: CHANGE_STATUS.Staged,
    });
    const reducer = new ApplyEditActionReducer(this.manager);
    // eslint-disable-next-line unicorn/no-array-reduce, unicorn/no-array-callback-reference -- ApplyEditActionReducer.reduce() is the service API.
    const actions = await reducer.reduce(stagedRows);

    const usecaseChanges = classifyUsecases(stagedRows, actions);
    const stagedSgkvAssignments = collectSgkvAssignments(
      stagedRows,
      sortedIds([...usecaseChanges.created, ...usecaseChanges.updated]),
    );
    const referencedValueIds = sortedIds(
      stagedSgkvAssignments.flatMap(
        assignment => assignment.valueDefinitionSystemIds,
      ),
    );

    const committed = await this.loadCommitted(
      fileSystemId,
      referencedValueIds,
    );
    const projected = applyInMemory(committed, actions);
    const after = buildGraphSnapshot(projected);

    const keySystemIdByValueDefinitionSystemId = new Map<number, number>();
    for (const valueSystemId of referencedValueIds) {
      const value = projected.values.get(valueSystemId);
      if (value !== undefined)
        keySystemIdByValueDefinitionSystemId.set(
          valueSystemId,
          value.keySystemId,
        );
    }

    return {
      fileSystemId,
      before: buildGraphSnapshot(committed),
      after,
      stagedUsecaseSystemIds: usecaseChanges,
      stagedDeletions: {
        subgraphSystemIds: stagedDeletionIds(actions, ENTITY_NAMES.Subgraph),
        dataLinkSystemIds: stagedDeletionIds(actions, ENTITY_NAMES.DataLink),
        controlLinkSystemIds: stagedDeletionIds(
          actions,
          ENTITY_NAMES.ControlLink,
        ),
      },
      activeManualUsecaseEdits: this.toManualEdits(
        stagedRows,
        projected,
        after,
      ),
      stagedSgkvAssignments,
      missingValueDefinitionSystemIds: referencedValueIds.filter(
        id => !keySystemIdByValueDefinitionSystemId.has(id),
      ),
      keySystemIdByValueDefinitionSystemId,
    };
  }

  /** One edit per STAGED MANUAL UseCase CREATE/UPDATE row, as routing reads them. */
  private toManualEdits(
    stagedRows: readonly EditActionRow[],
    projected: ProjectedTables,
    after: CommitGraphSnapshot,
  ): ActiveManualUsecaseEdit[] {
    const usecaseById = new Map(
      after.usecases.map(usecase => [usecase.systemId, usecase]),
    );
    return stagedRows
      .filter(
        row =>
          row.targetTable === ENTITY_NAMES.UseCase &&
          row.source === SOURCE.Manual &&
          (row.operation === CHANGE_OPERATION.Create ||
            row.operation === CHANGE_OPERATION.Update),
      )
      .sort((left, right) => left.changeId - right.changeId)
      .map(row => {
        const usecase = usecaseById.get(row.targetSystemId);
        const usecaseRow = projected.usecases.get(row.targetSystemId);
        return {
          changeId: row.changeId,
          usecase:
            usecase === undefined || usecaseRow === undefined
              ? null
              : new UseCase({
                  systemId: usecase.systemId,
                  fileSystemId: usecaseRow.fileSystemId,
                  alias: usecaseRow.alias ?? undefined,
                  aliasId: usecaseRow.aliasId ?? undefined,
                  type: usecase.type,
                  subgraphSystemIds: [...usecase.subgraphSystemIds],
                  subgraphPairs: [...usecase.pairs],
                  keyVector: {valueSystemIds: []},
                }),
          operation:
            row.operation === CHANGE_OPERATION.Create
              ? CHANGE_OPERATION.Create
              : CHANGE_OPERATION.Update,
          referencedComponents: parseReferencedComponents(
            asRecord(row.newValue),
          ),
        };
      });
  }

  private async loadCommitted(
    fileSystemId: number,
    valueSystemIds: readonly number[],
  ): Promise<ProjectedTables> {
    const byFile = <T>(name: EntityName): Promise<T[]> =>
      this.manager.getRepository(name).find({where: {fileSystemId}}) as Promise<
        T[]
      >;
    const byUsecaseFile = <T>(name: EntityName): Promise<T[]> =>
      this.manager
        .getRepository(name)
        .createQueryBuilder('row')
        .innerJoin(
          ENTITY_NAMES.UseCase,
          'usecase',
          'usecase.systemId = row.usecaseSystemId',
        )
        .where('usecase.fileSystemId = :fileSystemId', {fileSystemId})
        .getMany() as Promise<T[]>;

    const [
      subgraphs,
      dataLinks,
      controlLinks,
      usecases,
      memberships,
      pairs,
      nodes,
      subsystems,
      modules,
      values,
    ] = await Promise.all([
      byFile<SubgraphBase>(ENTITY_NAMES.Subgraph),
      byFile<DataLinkBase>(ENTITY_NAMES.DataLink),
      byFile<ControlLinkBase>(ENTITY_NAMES.ControlLink),
      byFile<UseCaseBase>(ENTITY_NAMES.UseCase),
      byUsecaseFile<UseCaseSubgraphBase>(ENTITY_NAMES.UseCaseSubgraph),
      byUsecaseFile<UseCaseSubgraphPairBase>(ENTITY_NAMES.UseCaseSubgraphPair),
      byFile<NodeBase>(ENTITY_NAMES.Node),
      this.manager
        .getRepository(ENTITY_NAMES.Subsystem)
        .createQueryBuilder('subsystem')
        .innerJoin(
          ENTITY_NAMES.Node,
          'node',
          'node.systemId = subsystem.systemId',
        )
        .where('node.fileSystemId = :fileSystemId', {fileSystemId})
        .getMany() as Promise<SubsystemBase[]>,
      byFile<SpfModuleBase>(ENTITY_NAMES.SpfModule),
      valueSystemIds.length === 0
        ? Promise.resolve([])
        : (this.manager.getRepository(ENTITY_NAMES.ValueDefinition).find({
            where: {systemId: In([...valueSystemIds])},
          }) as Promise<ValueDefinitionBase[]>),
    ]);

    return {
      subgraphs: byId(subgraphs),
      dataLinks: byId(dataLinks),
      controlLinks: byId(controlLinks),
      usecases: byId(usecases),
      memberships: byId(memberships),
      pairs: byId(pairs),
      nodes: byId(nodes),
      subsystems: byId(subsystems),
      modules: byId(modules),
      values: byId(values),
    };
  }
}

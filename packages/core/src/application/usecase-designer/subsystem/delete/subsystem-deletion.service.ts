/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {UnitOfWork} from '../../../ports/persistence/unit-of-work.js';
import {
  DomainRuleViolationException,
  ResourceNotFoundException,
} from '../../../shared/exceptions/index.js';
import {ENTITY_TYPE} from '../../../../shared/entity-type.js';
import {IssueFactory} from '../../../../shared/issues/factories.js';
import type {SubsystemHierarchy} from '../../../../domain/entities/usecase-data/subsystem/subsystem.js';
import {DataLinkDeletionService} from '../../data-links/delete/data-link-deletion.service.js';
import {ControlLinkDeletionService} from '../../control-links/delete/control-link-deletion.service.js';
import type {DeleteDataLinkResult} from '../../data-links/dto/delete-data-link.dto.js';
import type {DeleteControlLinkResult} from '../../control-links/dto/delete-control-link.dto.js';

export type DeletedSubsystemSnapshot = {
  systemId: number;
  naturalId: number;
  name: string;
  parentSystemId: number | null;
};

export type EmptiedSubsystemsDeletion = {
  /** The deleted subsystems, each child before its parent. */
  readonly subsystems: readonly DeletedSubsystemSnapshot[];
  /** One result per subsystem segment deleted from a deleted subsystem. */
  readonly dataLinks: readonly DeleteDataLinkResult[];
  readonly controlLinks: readonly DeleteControlLinkResult[];
};

/**
 * Deletes subsystems for two callers:
 * - `deleteEmptySubsystem` is the Delete Subsystem rule: it deletes one
 *   subsystem that has no modules and no child subsystems.
 * - `findAndDeleteEmptiedSubsystems` is used by Delete Use Cases: it deletes
 *   every subsystem that the request's module deletes left empty.
 */
export class SubsystemDeletionService {
  private readonly dataLinkDeletion: DataLinkDeletionService;
  private readonly controlLinkDeletion: ControlLinkDeletionService;

  constructor(private readonly uow: UnitOfWork) {
    this.dataLinkDeletion = new DataLinkDeletionService(uow);
    this.controlLinkDeletion = new ControlLinkDeletionService(uow);
  }

  /**
   * Deletes a subsystem that has no modules and no child subsystems.
   * `deleteSubsystem` deletes its ports, intents, filtered keys, subsystem row
   * and node. Moved unchanged from `DeleteSubsystemHandler`.
   *
   * @throws ResourceNotFoundException when the file has no such subsystem.
   * @throws DomainRuleViolationException when it still has modules or child
   *   subsystems.
   */
  async deleteEmptySubsystem(
    subsystemSystemId: number,
    fileSystemId: number,
  ): Promise<DeletedSubsystemSnapshot> {
    const repository = this.uow.getSubsystemRepository();
    const subsystems = await repository.getSubsystems(fileSystemId);
    const subsystem = subsystems.find(
      item => item.systemId === subsystemSystemId,
    );
    if (!subsystem) {
      throw new ResourceNotFoundException(
        `Subsystem ${subsystemSystemId} not found.`,
        [IssueFactory.notFound(ENTITY_TYPE.Subsystem, subsystemSystemId)],
      );
    }

    const hasChildren =
      subsystem.moduleSystemIds.length > 0 ||
      subsystem.subsystemSystemIds.length > 0;
    if (hasChildren) {
      throw new DomainRuleViolationException([
        IssueFactory.subsystemNotEmpty(subsystemSystemId),
      ]);
    }

    await repository.deleteSubsystem(subsystemSystemId);
    return {
      systemId: subsystem.systemId,
      naturalId: subsystem.naturalId,
      name: subsystem.name,
      parentSystemId: subsystem.parentSystemId,
    };
  }

  /**
   * Finds the subsystems that the caller's deletes left with no module in
   * their hierarchy, and deletes them.
   *
   * 1. Find: the subsystems with no module now, minus those in
   *    `orphanSubsystemSystemIdsBefore`, which the caller reads before it
   *    deletes anything. Those were already empty and stay, unless they sit
   *    inside a subsystem deleted here (see `childrenFirst`).
   * 2. Order: each child before its parent (`childrenFirst`).
   * 3. Delete each one: first the subsystem segments still attached to it,
   *    then the subsystem itself with `deleteEmptySubsystem`. Its emptiness
   *    check also guards against deleting a subsystem that still has a module.
   *
   * Returns the deleted subsystems and one result per deleted segment, for
   * the caller's delete summary.
   */
  async findAndDeleteEmptiedSubsystems(
    orphanSubsystemSystemIdsBefore: ReadonlySet<number>,
    fileSystemId: number,
  ): Promise<EmptiedSubsystemsDeletion> {
    const repository = this.uow.getSubsystemRepository();
    // A subsystem is an orphan when no module sits anywhere in its hierarchy.
    const orphansNow =
      await repository.findOrphanSubsystemSystemIds(fileSystemId);
    const emptied = orphansNow.filter(
      systemId => !orphanSubsystemSystemIdsBefore.has(systemId),
    );
    if (emptied.length === 0) {
      return {subsystems: [], dataLinks: [], controlLinks: []};
    }

    const hierarchy = await repository.getSubsystems(fileSystemId);
    const subsystems: DeletedSubsystemSnapshot[] = [];
    const dataLinks: DeleteDataLinkResult[] = [];
    const controlLinks: DeleteControlLinkResult[] = [];
    for (const systemId of childrenFirst(emptied, hierarchy)) {
      // Segments first: once the subsystem is deleted, they would point at
      // ports that no longer exist.
      dataLinks.push(
        ...(await this.deleteDataSegmentsAt(systemId, fileSystemId)),
      );
      controlLinks.push(
        ...(await this.deleteControlSegmentsAt(systemId, fileSystemId)),
      );
      subsystems.push(await this.deleteEmptySubsystem(systemId, fileSystemId));
    }
    return {subsystems, dataLinks, controlLinks};
  }

  /**
   * Deletes the data segments that still have this subsystem as an endpoint.
   *
   * Delete Module already deleted every link and unresolved chain that
   * touched a deleted module, with their segments. What can remain are
   * segments that no deleted module reached, such as a partial route drawn up
   * to this subsystem's boundary. Nothing else removes them: end session only
   * discards unstaged edits, commit rejects an incomplete chain, and a segment
   * without a link cannot be stored. Left in place, they would point at the
   * deleted subsystem's ports.
   *
   * Each segment is deleted with `DataLinkDeletionService.deleteBySystemId`,
   * exactly as the Delete Data Link API deletes one segment: an unresolved
   * segment is deleted; a resolved one also deletes its link and detaches
   * the link's other segments.
   */
  private async deleteDataSegmentsAt(
    subsystemSystemId: number,
    fileSystemId: number,
  ): Promise<DeleteDataLinkResult[]> {
    const graph = await this.uow
      .getDataLinkRepository()
      .getAllLinks(fileSystemId);
    const segmentSystemIds = [
      ...graph.unresolvedSubsystemDataLinks,
      ...graph.dataLinks.flatMap(link => link.subsystemDataLinks),
    ]
      .filter(
        segment =>
          segment.sourceNodeSystemId === subsystemSystemId ||
          segment.destinationNodeSystemId === subsystemSystemId,
      )
      .map(segment => segment.systemId);
    const results: DeleteDataLinkResult[] = [];
    for (const segmentSystemId of segmentSystemIds) {
      // Null when an earlier delete in this loop already removed it.
      const result = await this.dataLinkDeletion.deleteBySystemId(
        segmentSystemId,
        fileSystemId,
      );
      if (result) results.push(result);
    }
    return results;
  }

  /**
   * `deleteDataSegmentsAt` for control segments, where the subsystem is peer
   * node A or B. `ControlLinkDeletionService.deleteBySystemId` also clears the
   * intents on subsystem ports that no longer lead to a module.
   */
  private async deleteControlSegmentsAt(
    subsystemSystemId: number,
    fileSystemId: number,
  ): Promise<DeleteControlLinkResult[]> {
    const graph = await this.uow
      .getControlLinkRepository()
      .getAllLinks(fileSystemId);
    const segmentSystemIds = [
      ...graph.unresolvedSubsystemControlLinks,
      ...graph.controlLinks.flatMap(link => link.subsystemControlLinks),
    ]
      .filter(
        segment =>
          segment.peerNodeASystemId === subsystemSystemId ||
          segment.peerNodeBSystemId === subsystemSystemId,
      )
      .map(segment => segment.systemId);
    const results: DeleteControlLinkResult[] = [];
    for (const segmentSystemId of segmentSystemIds) {
      // Null when an earlier delete in this loop already removed it.
      const result = await this.controlLinkDeletion.deleteBySystemId(
        segmentSystemId,
        fileSystemId,
      );
      if (result) results.push(result);
    }
    return results;
  }
}

/**
 * The emptied subsystems plus every subsystem inside them, children first.
 *
 * - A subsystem inside an emptied one is deleted with it, even if it was
 *   already empty: `deleteEmptySubsystem` cannot delete a parent that still
 *   has a child, and keeping the parent would leave an orphan that commit
 *   blocks.
 * - Deepest first, so a parent is checked only after all its children are
 *   gone.
 */
function childrenFirst(
  emptiedSystemIds: readonly number[],
  hierarchy: readonly SubsystemHierarchy[],
): number[] {
  const byId = new Map(hierarchy.map(item => [item.systemId, item]));
  // Collect the emptied subsystems and, transitively, their children.
  const selected = new Set<number>();
  const pending = [...emptiedSystemIds];
  while (pending.length > 0) {
    const systemId = pending.pop();
    if (systemId === undefined || selected.has(systemId) || !byId.has(systemId))
      continue;
    selected.add(systemId);
    pending.push(...(byId.get(systemId)?.subsystemSystemIds ?? []));
  }

  // Depth is the number of ancestors; the visited set guards against cycles.
  const depthOf = (systemId: number): number => {
    let depth = 0;
    const visited = new Set<number>();
    let parent = byId.get(systemId)?.parentSystemId ?? null;
    while (parent !== null && byId.has(parent) && !visited.has(parent)) {
      visited.add(parent);
      depth += 1;
      parent = byId.get(parent)?.parentSystemId ?? null;
    }
    return depth;
  };
  return [...selected].sort((left, right) => depthOf(right) - depthOf(left));
}

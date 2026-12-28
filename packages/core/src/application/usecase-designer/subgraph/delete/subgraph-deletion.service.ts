/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {UnitOfWork} from '../../../ports/persistence/unit-of-work.js';
import type {SpfModuleBase} from '../../../../domain/entities/usecase-data/module/spf-module.js';
import {ModuleDeletionService} from '../../spf-module/delete/module-deletion.service.js';
import {LINK_DELETION_MODE} from '../../spf-module/delete/link-deletion-mode.js';
import type {DeleteSpfModuleResult} from '../../spf-module/dto/delete-spf-module-result.schema.js';
import {unique} from '../../../../shared/utilities/array-utils.js';

export type SubgraphDeletionResult = {
  /** The Delete Module result of each deleted module, in deletion order. */
  readonly moduleResults: readonly DeleteSpfModuleResult[];
  /** The subgraphs that had no modules, which were deleted directly. */
  readonly emptySubgraphSystemIds: readonly number[];
};

export class SubgraphDeletionService {
  private readonly moduleDeletion: ModuleDeletionService;

  constructor(private readonly uow: UnitOfWork) {
    this.moduleDeletion = new ModuleDeletionService(uow);
  }

  /**
   * Deletes each subgraph by deleting all its modules with Delete Module in
   * full link-deletion mode, so every Delete Module side effect applies:
   * connected links, subsystem segments, routed-control intents, emptied
   * containers and container stack sizes. Deleting a subgraph's last module
   * deletes the subgraph and its use case references. A subgraph with no
   * modules is deleted directly.
   *
   * Delete Module rejects a module of an imported subgraph unless that
   * subgraph is in `importedSubgraphSystemIdsToRemove`. Confirming the removal
   * is the caller's job.
   */
  async deleteSubgraphs(
    subgraphSystemIds: readonly number[],
    fileSystemId: number,
    importedSubgraphSystemIdsToRemove: ReadonlySet<number> = new Set(),
  ): Promise<SubgraphDeletionResult> {
    const ids = unique(subgraphSystemIds);
    if (ids.length === 0)
      return {moduleResults: [], emptySubgraphSystemIds: []};

    const modules = await this.uow
      .getModuleRepository()
      .findModulesBySubgraphIds(ids, fileSystemId);
    const modulesBySubgraph = new Map<number, SpfModuleBase[]>();
    for (const module of modules) {
      const group = modulesBySubgraph.get(module.subgraphSystemId) ?? [];
      group.push(module);
      modulesBySubgraph.set(module.subgraphSystemId, group);
    }

    const moduleResults: DeleteSpfModuleResult[] = [];
    const emptySubgraphSystemIds: number[] = [];
    for (const subgraphSystemId of ids) {
      const moduleSystemIds = (
        modulesBySubgraph.get(subgraphSystemId) ?? []
      ).map(module => module.systemId);
      if (moduleSystemIds.length === 0) {
        await this.deleteEmptySubgraph(subgraphSystemId, fileSystemId);
        emptySubgraphSystemIds.push(subgraphSystemId);
        continue;
      }

      for (const moduleSystemId of moduleSystemIds) {
        const {response} = await this.moduleDeletion.deleteModule(
          moduleSystemId,
          fileSystemId,
          LINK_DELETION_MODE.Full,
          {
            allowImportedSubgraph:
              importedSubgraphSystemIdsToRemove.has(subgraphSystemId),
          },
        );
        moduleResults.push(response);
      }
    }
    return {moduleResults, emptySubgraphSystemIds};
  }

  /**
   * A subgraph can exist without modules after upload, and Delete Module
   * cannot reach it. Delete it the way the last module's delete would.
   */
  private async deleteEmptySubgraph(
    subgraphSystemId: number,
    fileSystemId: number,
  ): Promise<void> {
    await this.uow
      .getSubgraphRepository()
      .deleteSubgraph(subgraphSystemId, fileSystemId);
    await this.uow
      .getUsecaseRepository()
      .removeSubgraphReferences(subgraphSystemId, fileSystemId);
  }
}

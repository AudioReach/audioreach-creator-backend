/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {EntityManager} from 'typeorm';
import {ENTITY_NAMES} from '../entity-schema/entity-table-names.js';
import {OverlayMergeImpl} from '../queries/edit-session/overlay-merge.js';
import type {EditActionsQueryService} from '../queries/edit-session/edit-actions-query-service.js';
import type {
  CkvSupportedParameterBase,
  CkvSupportedParameterRow,
} from '../entity-schema/usecase-data/module/spf-module-calibration-data.schema.js';

export type {CkvSupportedParameterBase} from '../entity-schema/usecase-data/module/spf-module-calibration-data.schema.js';

/**
 * Fetches the CKV policy (ckv_supported_parameter rows) of module instances
 * with the session overlay applied.
 *
 * aggregateId for all CkvSupportedParameter edit_actions is the owning
 * moduleSystemId (same convention as Ckv / CkvParameterPayload).
 */
export class CkvSupportedParameterFetcher {
  private readonly overlay = new OverlayMergeImpl();

  constructor(
    private readonly manager: EntityManager,
    private readonly editActionsSvc: EditActionsQueryService,
  ) {}

  /** Overlaid policy rows for one module instance. */
  async fetchForModule(
    moduleSystemId: number,
    sessionId: number | null,
  ): Promise<CkvSupportedParameterBase[]> {
    const result = await this.fetchForModules([moduleSystemId], sessionId);
    return result.get(moduleSystemId) ?? [];
  }

  /**
   * Overlaid policy rows for many module instances, grouped by module.
   * One base query plus one edit_actions query per call.
   */
  async fetchForModules(
    moduleSystemIds: readonly number[],
    sessionId: number | null,
  ): Promise<Map<number, CkvSupportedParameterBase[]>> {
    const result = new Map<number, CkvSupportedParameterBase[]>();
    const uniqueIds = [...new Set(moduleSystemIds)];
    for (const id of uniqueIds) result.set(id, []);
    if (uniqueIds.length === 0) return result;

    const baseRows = (await this.manager
      .getRepository(ENTITY_NAMES.CkvSupportedParameter)
      .createQueryBuilder('policy')
      .where('policy.spfModuleSystemId IN (:...moduleSystemIds)', {
        moduleSystemIds: uniqueIds,
      })
      .getMany()) as CkvSupportedParameterRow[];
    const base = baseRows.map(row => this.toBase(row));

    let effective = base;
    if (sessionId !== null) {
      const moduleIdSet = new Set(uniqueIds);
      const tableActions = await this.editActionsSvc.getByTable(
        sessionId,
        ENTITY_NAMES.CkvSupportedParameter,
      );
      const actions = tableActions.filter(action =>
        moduleIdSet.has(action.aggregateId),
      );
      if (actions.length > 0) {
        effective = this.overlay
          .applyToCollection(base, actions, {
            matchesEffective: row => moduleIdSet.has(row.spfModuleSystemId),
          })
          .map(r => r.effective);
      }
    }

    for (const row of effective) {
      const group = result.get(row.spfModuleSystemId);
      if (group) group.push(row);
      else result.set(row.spfModuleSystemId, [row]);
    }
    return result;
  }

  private toBase(row: CkvSupportedParameterRow): CkvSupportedParameterBase {
    return {
      systemId: row.systemId,
      spfModuleSystemId: row.spfModuleSystemId,
      parameterSystemId: row.parameterSystemId,
    };
  }
}

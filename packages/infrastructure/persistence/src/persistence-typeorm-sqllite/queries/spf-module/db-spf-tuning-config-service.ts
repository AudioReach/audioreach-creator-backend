/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {DataSource} from 'typeorm';
import type {
  SpfTuningConfigService,
  CkvReadModel,
  TkvReadModel,
  TagReadModel,
  CkvParamReadModel,
  ParamInfoReadModel,
  KeyValueDefQueryService,
  TagDefinitionQueryService,
  ConfigurationIncludes,
  KeyValuePairReadModel,
  Issue,
  LegacyIssue,
} from '@arc/core';
import {
  Result,
  ERROR_CODES,
  CONFIGURATION_INCLUDES,
  IssueSeverity,
  RESULT_KIND,
  failedToIssues,
} from '@arc/core';
import {ENTITY_NAMES} from '../../entity-schema/entity-table-names.js';
import {resolveActiveSessionId} from '../shared/session-resolver.js';
import type {
  CkvOverlayFetcher,
  OverlaidCkv,
} from '../../fetchers/ckv-overlay-fetcher.js';
import type {CkvParameterPayloadBase} from '../../fetchers/ckv-parameter-payload-fetcher.js';
import type {
  TkvOverlayFetcher,
  OverlaidModuleTagIdMap,
  OverlaidTkv,
} from '../../fetchers/tkv-overlay-fetcher.js';
import type {SpfModuleOverlayFetcher} from '../../fetchers/spf-module-overlay-fetcher.js';
import type {SpfModuleParameterDefinitionFetcher} from '../../fetchers/definitions/spf-module-definitions/spf-module-parameter-definition-fetcher.js';
import type {CkvSupportedParameterFetcher} from '../../fetchers/ckv-supported-parameter-fetcher.js';
import type {EditActionsQueryService} from '../edit-session/edit-actions-query-service.js';
import type {SpfModuleParameterDefinitionBase} from '../../entity-schema/definitions/module/spf/spf-module-parameter-definition.schema.js';

/**
 * Database implementation of SpfTuningConfigService.
 *
 * All overlay delegated to fetchers (FR-3):
 *   SpfModuleOverlayFetcher      — existence check for the SpfModule root
 *   CkvOverlayFetcher          — Ckv rows and CkvParameterPayload rows
 *   TkvOverlayFetcher          — ModuleTagIdMap + Tkv rows
 *   SpfModuleParameterDefinitionFetcher — parameter definitions for CkvParamReadModel
 *
 * Public methods verify the SpfModule exists (with session overlay) before
 * loading their data — a deleted or non-existent module returns ENTITY_NOT_FOUND
 * rather than an empty result (FR-8 Rule 1).
 *
 * Key-value pair resolution is cross-aggregate enrichment delegated to
 * KeyValueDefQueryService (FR-4).
 */
export class DbSpfTuningConfigService implements SpfTuningConfigService {
  private readonly ckvFetcher: CkvOverlayFetcher;
  private readonly tkvFetcher: TkvOverlayFetcher;
  private readonly spfModuleFetcher: SpfModuleOverlayFetcher;
  private readonly paramFetcher: SpfModuleParameterDefinitionFetcher;

  constructor(
    private readonly dataSource: DataSource,
    ckvFetcher: CkvOverlayFetcher,
    tkvFetcher: TkvOverlayFetcher,
    spfModuleFetcher: SpfModuleOverlayFetcher,
    paramFetcher: SpfModuleParameterDefinitionFetcher,
    private readonly keyValueDefSvc: KeyValueDefQueryService,
    private readonly tagDefinitionSvc: TagDefinitionQueryService,
    private readonly ckvPolicyFetcher: CkvSupportedParameterFetcher,
    private readonly editActionsSvc: EditActionsQueryService,
  ) {
    this.ckvFetcher = ckvFetcher;
    this.tkvFetcher = tkvFetcher;
    this.spfModuleFetcher = spfModuleFetcher;
    this.paramFetcher = paramFetcher;
  }

  // ── Public methods ───────────────────────────────────────────────────────

  async getModuleCkvs(
    spfModuleSystemId: number,
    fileSystemId: number,
  ): Promise<Result<CkvReadModel[]>> {
    try {
      const sessionId = await resolveActiveSessionId(
        this.dataSource.manager,
        fileSystemId,
      );

      // Verify the SpfModule exists with session overlay — deleted module = not found.
      const spfRowsCkv = await this.spfModuleFetcher.fetchMany(
        fileSystemId,
        sessionId,
        {systemId: spfModuleSystemId},
      );
      const module = spfRowsCkv.at(0) ?? null;
      if (module === null) {
        return Result.fail({
          code: ERROR_CODES.ENTITY_NOT_FOUND,
          message: `SpfModule not found for systemId=${spfModuleSystemId}`,
          severity: IssueSeverity.Error,
        });
      }

      // All Ckvs for the module with session overlay applied via fetcher (FR-3).
      const overlaidRows = await this.ckvFetcher.fetchMany(
        spfModuleSystemId,
        sessionId,
      );

      // Module CKV policy — the same list for every CKV (REQ-POL-GET-01).
      const supportedParameters = await this.loadCkvPolicy(
        spfModuleSystemId,
        module.definitionSystemId,
        sessionId,
      );

      // Per CKV, resolve key-value pairs via KeyValueDefQueryService (FR-4).
      // Each CKV builds independently — failures captured per-item (FR-8 Rule 3).
      const itemErrors: (Issue | LegacyIssue)[] = [];
      const results = await Promise.all(
        overlaidRows.map(async row => {
          try {
            const result = await this.buildCkvReadModel(
              row,
              fileSystemId,
              supportedParameters,
            );
            if (result.kind === RESULT_KIND.Fail) {
              itemErrors.push(...result.issues);
              return null;
            }
            itemErrors.push(...(result.issues ?? []));
            return result.data;
          } catch (error) {
            itemErrors.push({
              code: ERROR_CODES.INTERNAL_ERROR,
              message: `CKV ${row.systemId} failed to build: ${error instanceof Error ? error.message : String(error)}`,
              severity: IssueSeverity.Error,
            });
            return null;
          }
        }),
      );

      const data = results.filter((r): r is CkvReadModel => r !== null);
      return itemErrors.length > 0
        ? Result.partial(data, itemErrors)
        : Result.ok(data);
    } catch (error) {
      return Result.fail({
        code: ERROR_CODES.INTERNAL_ERROR,
        message:
          error instanceof Error
            ? error.message
            : `Failed to load CKVs for module ${spfModuleSystemId}`,
        severity: IssueSeverity.Error,
      });
    }
  }

  async getModuleCkvPolicy(
    spfModuleSystemId: number,
    fileSystemId: number,
  ): Promise<Result<ParamInfoReadModel[]>> {
    try {
      const sessionId = await resolveActiveSessionId(
        this.dataSource.manager,
        fileSystemId,
      );
      const modules = await this.spfModuleFetcher.fetchMany(
        fileSystemId,
        sessionId,
        {systemId: spfModuleSystemId},
      );
      const module = modules.at(0) ?? null;
      if (module === null) {
        return Result.fail({
          code: ERROR_CODES.ENTITY_NOT_FOUND,
          message: `SpfModule not found for systemId=${spfModuleSystemId}`,
          severity: IssueSeverity.Error,
        });
      }
      return Result.ok(
        await this.loadCkvPolicy(
          spfModuleSystemId,
          module.definitionSystemId,
          sessionId,
        ),
      );
    } catch (error) {
      return Result.fail({
        code: ERROR_CODES.INTERNAL_ERROR,
        message:
          error instanceof Error
            ? error.message
            : `Failed to load CKV policy for module ${spfModuleSystemId}`,
        severity: IssueSeverity.Error,
      });
    }
  }

  async getModuleCkvParams(
    ckvSystemId: number,
    fileSystemId: number,
    includes: ConfigurationIncludes,
  ): Promise<Result<CkvParamReadModel[]>> {
    try {
      const sessionId = await resolveActiveSessionId(
        this.dataSource.manager,
        fileSystemId,
      );

      // Resolve the owning module so we can call the fetchers (aggregateId = moduleSystemId).
      const moduleSystemId = await this.resolveCkvModuleSystemId(
        ckvSystemId,
        sessionId,
      );
      if (moduleSystemId === null) return Result.ok([]);

      // Step 1 — overlaid payload rows via fetcher (FR-3).
      const payloads = await this.ckvFetcher.fetchPayloads(
        ckvSystemId,
        moduleSystemId,
        sessionId,
      );
      if (payloads.length === 0) return Result.ok([]);

      // Step 2 — load parameter definitions for the module's definition (FR-3).
      // fetchById returns null if the module was deleted in session.
      const spfRows = await this.spfModuleFetcher.fetchMany(
        fileSystemId,
        sessionId,
        {
          systemId: moduleSystemId,
        },
      );
      const defSystemId = spfRows.at(0)?.definitionSystemId ?? null;
      if (defSystemId === null) return Result.ok([]);

      const paramDefs = await this.paramFetcher.fetchMany(
        [defSystemId],
        sessionId,
      );
      const paramDefMap = new Map(paramDefs.map(d => [d.systemId, d]));

      // Step 3 — assemble CkvParamReadModel (skip payloads with missing definitions).
      const results = payloads
        .map(payload => {
          const param = paramDefMap.get(payload.parameterSystemId);
          if (!param) return null;
          return this.buildParamReadModel(payload, param, includes);
        })
        .filter((r): r is CkvParamReadModel => r !== null);

      return Result.ok(results);
    } catch (error) {
      return Result.fail({
        code: ERROR_CODES.INTERNAL_ERROR,
        message:
          error instanceof Error
            ? error.message
            : `Failed to load params for CKV ${ckvSystemId}`,
        severity: IssueSeverity.Error,
      });
    }
  }

  async getModuleTags(
    spfModuleSystemId: number,
    fileSystemId: number,
    includes: ConfigurationIncludes,
  ): Promise<Result<TagReadModel[]>> {
    try {
      const sessionId = await resolveActiveSessionId(
        this.dataSource.manager,
        fileSystemId,
      );

      // Verify the SpfModule exists with session overlay — deleted module = not found.
      const spfRowsTkv = await this.spfModuleFetcher.fetchMany(
        fileSystemId,
        sessionId,
        {systemId: spfModuleSystemId},
      );
      const module = spfRowsTkv.at(0) ?? null;
      if (module === null) {
        return Result.fail({
          code: ERROR_CODES.ENTITY_NOT_FOUND,
          message: `SpfModule not found for systemId=${spfModuleSystemId}`,
          severity: IssueSeverity.Error,
        });
      }

      // All ModuleTagIdMap+Tkv rows with session overlay applied via fetcher (FR-3).
      const overlaidTagMaps = await this.tkvFetcher.fetchMany(
        spfModuleSystemId,
        sessionId,
        includes,
      );

      // Load tag definitions for tagId + tagName (cross-aggregate, FR-4).
      const tagDefIds = [
        ...new Set(overlaidTagMaps.map(r => r.tagDefinitionSystemId)),
      ];
      // Only each tag's name and natural ID are used, so a tag that links
      // to a missing key still supplies them through its failed entry.
      const tagDefs = await this.tagDefinitionSvc.findTagDefinitions(
        fileSystemId,
        tagDefIds,
      );
      const tagDefMap = new Map<number, {name: string; naturalId: number}>([
        ...tagDefs.items.map(tag => [tag.systemId, tag] as const),
        ...tagDefs.failed.flatMap(tag =>
          tag.identity === undefined
            ? []
            : [[tag.systemId, tag.identity] as const],
        ),
      ]);

      // Parameter definitions for the derived TKV policies (REQ-POL-GET-02).
      const paramDefMap = await this.loadParamDefMap(
        module.definitionSystemId,
        sessionId,
      );

      // Per tag map, build TKV read models.
      // Per-item failures captured without blocking the rest (FR-8 Rule 3).
      const itemErrors: (Issue | LegacyIssue)[] = [];
      const results = await Promise.all(
        overlaidTagMaps.map(async tagMap => {
          const tagDef = tagDefMap.get(tagMap.tagDefinitionSystemId);

          const tkvResult = await this.buildTagTkvReadModels(
            tagMap,
            fileSystemId,
            sessionId,
            paramDefMap,
          );
          const tkvs =
            tkvResult.kind === RESULT_KIND.Fail ? [] : tkvResult.data;
          itemErrors.push(...(tkvResult.issues ?? []));

          return {
            systemId: tagMap.systemId,
            tagDefinitionSystemId: tagMap.tagDefinitionSystemId,
            naturalId: tagDef?.naturalId ?? 0,
            tagName: tagDef?.name ?? '',
            tkvs,
          } satisfies TagReadModel;
        }),
      );

      return itemErrors.length > 0
        ? Result.partial(results, itemErrors)
        : Result.ok(results);
    } catch (error) {
      return Result.fail({
        code: ERROR_CODES.INTERNAL_ERROR,
        message:
          error instanceof Error
            ? error.message
            : `Failed to load tags for module ${spfModuleSystemId}`,
        severity: IssueSeverity.Error,
      });
    }
  }

  // ── Private helpers ───────────────────────────────────────────────────────

  // ── Private helpers ──────────────────────────────────────────────────────

  /**
   * Resolves the owning SpfModule system ID from a Ckv system ID.
   * Falls back to the session's Ckv edit actions (aggregateId =
   * moduleSystemId) so CKVs created in the session resolve too
   * (REQ-POL-GET-05). Returns null when the CKV is unknown.
   */
  private async resolveCkvModuleSystemId(
    ckvSystemId: number,
    sessionId: number | null,
  ): Promise<number | null> {
    const baseModuleId = await this.findBaseCkvModuleSystemId(ckvSystemId);
    if (baseModuleId !== null || sessionId === null) return baseModuleId;
    const actions = await this.editActionsSvc.getByTable(
      sessionId,
      ENTITY_NAMES.Ckv,
    );
    return (
      actions.find(action => action.targetSystemId === ckvSystemId)
        ?.aggregateId ?? null
    );
  }

  private async findBaseCkvModuleSystemId(
    ckvSystemId: number,
  ): Promise<number | null> {
    const row = (await this.dataSource
      .getRepository(ENTITY_NAMES.Ckv)
      .createQueryBuilder('ckv')
      .select(['ckv.systemId', 'ckv.spfModuleSystemId'])
      .where('ckv.systemId = :ckvSystemId', {ckvSystemId})
      .getOne()) as {systemId: number; spfModuleSystemId: number} | null;
    return row?.spfModuleSystemId ?? null;
  }

  /** Parameter definitions of a module definition, keyed by systemId. */
  private async loadParamDefMap(
    definitionSystemId: number,
    sessionId: number | null,
  ): Promise<Map<number, SpfModuleParameterDefinitionBase>> {
    const defs = await this.paramFetcher.fetchMany(
      [definitionSystemId],
      sessionId,
    );
    return new Map(defs.map(d => [d.systemId, d]));
  }

  /** Overlaid CKV policy joined with definitions, sorted by naturalId. */
  private async loadCkvPolicy(
    spfModuleSystemId: number,
    definitionSystemId: number,
    sessionId: number | null,
  ): Promise<ParamInfoReadModel[]> {
    const rows = await this.ckvPolicyFetcher.fetchForModule(
      spfModuleSystemId,
      sessionId,
    );
    if (rows.length === 0) return [];
    const defMap = await this.loadParamDefMap(definitionSystemId, sessionId);
    return toParamInfos(
      rows.map(r => r.parameterSystemId),
      defMap,
    );
  }

  // ── Assembly methods ─────────────────────────────────────────────────────

  private async buildCkvReadModel(
    row: OverlaidCkv,
    fileSystemId: number,
    supportedParameters: readonly ParamInfoReadModel[],
  ): Promise<Result<CkvReadModel>> {
    const valueDefIds = row.values.map(v => v.valueDefSystemId);
    const pairsResult = await this.resolveKeyValuePairs(
      valueDefIds,
      fileSystemId,
    );
    if (pairsResult.kind === RESULT_KIND.Fail)
      return Result.fail<CkvReadModel>(...pairsResult.issues);

    const model: CkvReadModel = {
      systemId: row.systemId,
      keyValuePairs: pairsResult.data,
      supportedParameters,
    };
    const issues = pairsResult.issues;
    return issues && issues.length > 0
      ? Result.partial(model, issues)
      : Result.ok(model);
  }

  private async buildTkvReadModel(
    row: OverlaidTkv,
    fileSystemId: number,
    sessionId: number | null,
    paramDefMap: ReadonlyMap<number, SpfModuleParameterDefinitionBase>,
  ): Promise<Result<TkvReadModel>> {
    const payloads = await this.tkvFetcher.fetchPayloads(
      row.systemId,
      sessionId,
    );
    const supportedParameters = toParamInfos(
      payloads.map(p => p.parameterSystemId),
      paramDefMap,
    );
    const valueDefIds = row.values.map(v => v.valueDefSystemId);
    const pairsResult = await this.resolveKeyValuePairs(
      valueDefIds,
      fileSystemId,
    );
    if (pairsResult.kind === RESULT_KIND.Fail)
      return Result.fail<TkvReadModel>(...pairsResult.issues);

    const model: TkvReadModel = {
      systemId: row.systemId,
      moduleTagIdMapSystemId: row.moduleTagIdMapSystemId,
      keyValuePairs: pairsResult.data,
      supportedParameters,
    };
    const issues = pairsResult.issues;
    return issues && issues.length > 0
      ? Result.partial(model, issues)
      : Result.ok(model);
  }

  /**
   * Builds TkvReadModel[] for all TKVs under one tag map.
   * Per-TKV failures captured without blocking the rest (FR-8 Rule 3).
   */
  private async buildTagTkvReadModels(
    tagMap: OverlaidModuleTagIdMap,
    fileSystemId: number,
    sessionId: number | null,
    paramDefMap: ReadonlyMap<number, SpfModuleParameterDefinitionBase>,
  ): Promise<Result<TkvReadModel[]>> {
    const itemErrors: (Issue | LegacyIssue)[] = [];
    const results = await Promise.all(
      tagMap.tkvs.map(async tkv => {
        try {
          const result = await this.buildTkvReadModel(
            tkv,
            fileSystemId,
            sessionId,
            paramDefMap,
          );
          if (result.kind === RESULT_KIND.Fail) {
            itemErrors.push(...result.issues);
            return null;
          }
          itemErrors.push(...(result.issues ?? []));
          return result.data;
        } catch (error) {
          itemErrors.push({
            code: ERROR_CODES.INTERNAL_ERROR,
            message: `TKV ${tkv.systemId} failed to build: ${error instanceof Error ? error.message : String(error)}`,
            severity: IssueSeverity.Error,
          });
          return null;
        }
      }),
    );

    const data = results.filter((t): t is TkvReadModel => t !== null);
    return itemErrors.length > 0
      ? Result.partial(data, itemErrors)
      : Result.ok(data);
  }

  /**
   * Resolves valueDefIds to {key, value} summary pairs.
   * Delegates to KeyValueDefQueryService (FR-4 + FR-6 — read model ownership).
   */
  private async resolveKeyValuePairs(
    valueDefIds: number[],
    fileSystemId: number,
  ): Promise<Result<KeyValuePairReadModel[]>> {
    const pairs = await this.keyValueDefSvc.findKeyValuePairs(
      fileSystemId,
      valueDefIds,
    );
    if (pairs.failed.length === 0) return Result.ok(pairs.items);

    const issues = failedToIssues(pairs);
    return pairs.items.length > 0
      ? Result.partial(pairs.items, issues)
      : Result.fail(...issues);
  }

  /**
   * Builds CkvParamReadModel from overlaid payload + overlaid parameter definition.
   * summary:     identity fields only
   * fullDetails: all fields + optional payload bytes
   */
  private buildParamReadModel(
    payload: CkvParameterPayloadBase,
    param: SpfModuleParameterDefinitionBase,
    includes: ConfigurationIncludes,
  ): CkvParamReadModel {
    const base = {
      systemId: param.systemId,
      naturalId: param.naturalId,
      name: param.name ?? '',
      description: param.description ?? undefined,
      pidType: param.pidType,
    };

    return {
      systemId: payload.systemId,
      definition:
        includes === CONFIGURATION_INCLUDES.FullDetails
          ? {
              ...base,
              elementsStructure: param.elementsStructure,
              isPersistent: param.isPersistent,
              isReadOnly: param.isReadOnly,
              maxSize: param.maxSize ?? undefined,
              toolPolicies: param.toolPolicies ?? undefined,
            }
          : base,
      ...(includes === CONFIGURATION_INCLUDES.FullDetails && payload.payload
        ? {payload: payload.payload}
        : {}),
    };
  }
}

/**
 * Joins parameter ids with their definitions (unknown ids skipped, duplicates
 * collapsed) and orders by naturalId ascending (REQ-POL-GET-06).
 */
function toParamInfos(
  parameterSystemIds: readonly number[],
  defMap: ReadonlyMap<number, SpfModuleParameterDefinitionBase>,
): ParamInfoReadModel[] {
  const result: ParamInfoReadModel[] = [];
  for (const id of new Set(parameterSystemIds)) {
    const def = defMap.get(id);
    if (!def) continue;
    result.push({
      systemId: def.systemId,
      naturalId: def.naturalId,
      name: def.name ?? '',
      description: def.description ?? undefined,
    });
  }
  return result.sort((a, b) => a.naturalId - b.naturalId);
}

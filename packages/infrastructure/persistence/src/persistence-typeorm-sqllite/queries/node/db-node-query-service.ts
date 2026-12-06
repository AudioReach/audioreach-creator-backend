/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */
import type {DataSource} from 'typeorm';
import type {
  NodeQueryService,
  DataPortReadModel,
  ControlPortReadModel,
  IntentReadModel,
  BatchRead,
  IdentifiedEntityRef,
} from '@arc/core';
import {
  Result,
  ERROR_CODES,
  NodeType,
  IssueSeverity,
  ENTITY_TYPE,
} from '@arc/core';
import {ENTITY_NAMES} from '../../entity-schema/entity-table-names.js';
import type {EditActionsQueryService} from '../edit-session/edit-actions-query-service.js';
import {OverlayMergeImpl} from '../edit-session/overlay-merge.js';
import type {EditActionRow} from '../../entity-schema/edit-session/edit-action.schema.js';
import type {NodeRow} from '../../entity-schema/usecase-data/node/node.schema.js';
import type {DataPortDefinitionRow} from '../../entity-schema/definitions/module/spf/data-port-definition.schema.js';
import type {StaticControlPortDefinitionRow} from '../../entity-schema/definitions/module/spf/static-control-port-definition.schema.js';
import {PortOverlayFetcher} from '../../fetchers/port-overlay-fetcher.js';
import {IntentFetcher} from '../../fetchers/intent-fetcher.js';
import type {IntentBase} from '../../entity-schema/usecase-data/node/control-port.js';
import {resolveActiveSessionId} from '../shared/session-resolver.js';
import {NodeIdentityReader} from '../shared/node-identity-reader.js';
import {withCommittedFallback} from '../../utils/with-committed-fallback.js';

/**
 * Centralized database implementation of NodeQueryService.
 *
 * Provides getDataPorts and getControlPorts for any node type
 * (SpfModule, Subsystem, etc.) in a single service — replaces the
 * separate DbDataPortQueryService and DbControlPortQueryService — and the
 * batched identity reads of modules, subsystems and their ports.
 *
 * Both port methods delegate overlay to PortOverlayFetcher (FR-3).
 * totalLinksAtPort is overlay-aware for both data and control ports.
 */
export class DbNodeQueryService implements NodeQueryService {
  private readonly portFetcher: PortOverlayFetcher;
  private readonly nodeIdentities: NodeIdentityReader;
  private readonly overlay = new OverlayMergeImpl();

  constructor(
    private readonly dataSource: DataSource,
    private readonly editActionsSvc: EditActionsQueryService,
  ) {
    this.portFetcher = new PortOverlayFetcher(
      dataSource.manager,
      editActionsSvc,
      new IntentFetcher(dataSource.manager, editActionsSvc),
    );
    this.nodeIdentities = new NodeIdentityReader(
      dataSource.manager,
      editActionsSvc,
    );
  }

  // ── Node and port identities ───────────────────────────────────────────────

  async findSpfModuleIdentities(
    fileSystemId: number,
    spfModuleSystemIds: readonly number[],
  ): Promise<
    BatchRead<
      IdentifiedEntityRef<typeof ENTITY_TYPE.SpfModule>,
      typeof ENTITY_TYPE.SpfModule
    >
  > {
    return withCommittedFallback(
      await resolveActiveSessionId(this.dataSource.manager, fileSystemId),
      spfModuleSystemIds,
      (sessionId, ids) =>
        this.nodeIdentities.readSpfModules(fileSystemId, sessionId, ids),
    );
  }

  async findSubsystemIdentities(
    fileSystemId: number,
    subsystemSystemIds: readonly number[],
  ): Promise<
    BatchRead<
      IdentifiedEntityRef<typeof ENTITY_TYPE.Subsystem>,
      typeof ENTITY_TYPE.Subsystem
    >
  > {
    return withCommittedFallback(
      await resolveActiveSessionId(this.dataSource.manager, fileSystemId),
      subsystemSystemIds,
      (sessionId, ids) =>
        this.nodeIdentities.readSubsystems(fileSystemId, sessionId, ids),
    );
  }

  async findDataPortIdentities(
    fileSystemId: number,
    portSystemIds: readonly number[],
  ): Promise<
    BatchRead<
      IdentifiedEntityRef<typeof ENTITY_TYPE.DataPort>,
      typeof ENTITY_TYPE.DataPort
    >
  > {
    return withCommittedFallback(
      await resolveActiveSessionId(this.dataSource.manager, fileSystemId),
      portSystemIds,
      (sessionId, ids) =>
        this.nodeIdentities.readPorts(
          fileSystemId,
          sessionId,
          ENTITY_TYPE.DataPort,
          ids,
        ),
    );
  }

  async findControlPortIdentities(
    fileSystemId: number,
    portSystemIds: readonly number[],
  ): Promise<
    BatchRead<
      IdentifiedEntityRef<typeof ENTITY_TYPE.ControlPort>,
      typeof ENTITY_TYPE.ControlPort
    >
  > {
    return withCommittedFallback(
      await resolveActiveSessionId(this.dataSource.manager, fileSystemId),
      portSystemIds,
      (sessionId, ids) =>
        this.nodeIdentities.readPorts(
          fileSystemId,
          sessionId,
          ENTITY_TYPE.ControlPort,
          ids,
        ),
    );
  }

  // ── Data ports ─────────────────────────────────────────────────────────────

  async getDataPorts(
    nodeSystemId: number,
    fileSystemId: number,
  ): Promise<Result<DataPortReadModel[]>> {
    try {
      const sessionId = await resolveActiveSessionId(
        this.dataSource.manager,
        fileSystemId,
      );

      // Step 1 — overlay via PortOverlayFetcher (FR-3)
      const overlaidPorts = await this.portFetcher.fetchDataPorts(
        nodeSystemId,
        fileSystemId,
        sessionId,
      );

      const portIds = overlaidPorts.map(p => p.systemId);
      const linkCounts = await this.countDataLinksPerPort(
        portIds,
        fileSystemId,
      );

      // Step 2 — resolve authoritative names from definition tables (module nodes only).
      // For subsystem nodes getDefinitionSystemIdForModule returns null — portNameMap stays null and
      // the mapping falls back to the overlay-applied instance name (port.name ?? '').
      const definitionSystemId =
        await this.getDefinitionSystemIdForModule(nodeSystemId);
      let portNameMap: Map<number, string> | null = null;
      if (definitionSystemId !== null) {
        const defDraftMap = new Map<string, EditActionRow>();
        if (sessionId !== null) {
          const defActions = await this.editActionsSvc.getByAggregateId(
            sessionId,
            definitionSystemId,
          );
          for (const a of defActions)
            defDraftMap.set(`${a.targetSystemId}:${a.targetTable}`, a);
        }
        portNameMap = await this.buildDataPortNameMap(
          definitionSystemId,
          defDraftMap,
        );
      }

      return Result.ok(
        overlaidPorts.map(port => ({
          systemId: port.systemId,
          naturalId: port.naturalId,
          name: portNameMap?.get(port.naturalId) ?? port.name ?? '',
          portIoType: port.portIoType,
          isStatic: port.isStatic,
          totalLinksAtPort: linkCounts.get(port.systemId) ?? 0,
        })),
      );
    } catch (error) {
      return Result.fail({
        code: ERROR_CODES.INTERNAL_ERROR,
        message:
          error instanceof Error
            ? error.message
            : `Failed to load data ports for node ${nodeSystemId}`,
        severity: IssueSeverity.Error,
      });
    }
  }

  // ── Control ports ──────────────────────────────────────────────────────────

  async getControlPorts(
    nodeSystemId: number,
    fileSystemId: number,
  ): Promise<Result<ControlPortReadModel[]>> {
    try {
      const sessionId = await resolveActiveSessionId(
        this.dataSource.manager,
        fileSystemId,
      );

      // Step 1 — overlay via PortOverlayFetcher (FR-3)
      const overlaidPorts = await this.portFetcher.fetchControlPortsWithIntents(
        nodeSystemId,
        fileSystemId,
        sessionId,
      );

      const portIds = overlaidPorts.map(p => p.systemId);
      const linkCounts = await this.countControlLinksPerPort(
        portIds,
        fileSystemId,
      );

      // Step 2 — resolve authoritative names from definition tables (module nodes only).
      // For subsystem nodes getDefinitionSystemIdForModule returns null — name maps stay null and
      // the mapping falls back to overlay-applied instance names and Intent_{intentId}.
      const definitionSystemId =
        await this.getDefinitionSystemIdForModule(nodeSystemId);
      let controlPortNameMap: Map<number, string> | null = null;
      let intentNameMap: Map<number, string> | null = null;
      if (definitionSystemId !== null) {
        const defDraftMap = new Map<string, EditActionRow>();
        if (sessionId !== null) {
          const defActions = await this.editActionsSvc.getByAggregateId(
            sessionId,
            definitionSystemId,
          );
          for (const a of defActions)
            defDraftMap.set(`${a.targetSystemId}:${a.targetTable}`, a);
        }
        ({controlPortNameMap, intentNameMap} =
          await this.buildControlPortNameMaps(definitionSystemId, defDraftMap));
      }

      return Result.ok(
        overlaidPorts.map(port => ({
          systemId: port.systemId,
          naturalId: port.naturalId,
          name: controlPortNameMap?.get(port.naturalId) ?? port.name ?? '',
          isStatic: port.isStatic,
          allocatedIntents: port.intents.map(i =>
            this.mapToIntentReadModel(i, intentNameMap ?? undefined),
          ),
          totalLinksAtPort: linkCounts.get(port.systemId) ?? 0,
        })),
      );
    } catch (error) {
      return Result.fail({
        code: ERROR_CODES.INTERNAL_ERROR,
        message:
          error instanceof Error
            ? error.message
            : `Failed to load control ports for node ${nodeSystemId}`,
        severity: IssueSeverity.Error,
      });
    }
  }

  // ── Private helpers ────────────────────────────────────────────────────────

  private async countDataLinksPerPort(
    portSystemIds: number[],
    fileSystemId: number,
  ): Promise<Map<number, number>> {
    if (portSystemIds.length === 0) return new Map();

    const rows: Array<{portSystemId: number; linkCount: string}> =
      await this.dataSource
        .getRepository(ENTITY_NAMES.DataPort)
        .createQueryBuilder('p')
        .select('p.systemId', 'portSystemId')
        .addSelect('COUNT(dl.systemId)', 'linkCount')
        .leftJoin(
          ENTITY_NAMES.DataLink,
          'dl',
          'dl.sourcePortSystemId = p.systemId OR dl.destinationPortSystemId = p.systemId',
        )
        .where('p.systemId IN (:...ids)', {ids: portSystemIds})
        .groupBy('p.systemId')
        .getRawMany();

    const countMap = new Map<number, number>(
      rows.map(r => [r.portSystemId, Number(r.linkCount)]),
    );

    const sessionId = await resolveActiveSessionId(
      this.dataSource.manager,
      fileSystemId,
    );
    if (sessionId === null) return countMap;

    const linkDrafts = await this.editActionsSvc.getByTable(
      sessionId,
      ENTITY_NAMES.DataLink,
    );

    for (const draft of linkDrafts) {
      const p = JSON.parse(draft.newValue as string) as {
        sourcePortSystemId?: number;
        destinationPortSystemId?: number;
      };
      for (const portSystemId of [
        p.sourcePortSystemId,
        p.destinationPortSystemId,
      ]) {
        if (!portSystemId || !portSystemIds.includes(portSystemId)) continue;
        const current = countMap.get(portSystemId) ?? 0;
        if (draft.operation === 'CREATE')
          countMap.set(portSystemId, current + 1);
        if (draft.operation === 'DELETE')
          countMap.set(portSystemId, Math.max(0, current - 1));
      }
    }

    return countMap;
  }

  private async countControlLinksPerPort(
    portSystemIds: number[],
    fileSystemId: number,
  ): Promise<Map<number, number>> {
    if (portSystemIds.length === 0) return new Map();

    const rows: Array<{portSystemId: number; linkCount: string}> =
      await this.dataSource
        .getRepository(ENTITY_NAMES.ControlPort)
        .createQueryBuilder('cp')
        .select('cp.systemId', 'portSystemId')
        .addSelect('COUNT(cl.systemId)', 'linkCount')
        .leftJoin(
          ENTITY_NAMES.ControlLink,
          'cl',
          'cl.nodeAPortSystemId = cp.systemId OR cl.nodeBPortSystemId = cp.systemId',
        )
        .where('cp.systemId IN (:...ids)', {ids: portSystemIds})
        .groupBy('cp.systemId')
        .getRawMany();

    const countMap = new Map<number, number>(
      rows.map(r => [r.portSystemId, Number(r.linkCount)]),
    );

    const sessionId = await resolveActiveSessionId(
      this.dataSource.manager,
      fileSystemId,
    );
    if (sessionId === null) return countMap;

    const linkDrafts = await this.editActionsSvc.getByTable(
      sessionId,
      ENTITY_NAMES.ControlLink,
    );

    for (const draft of linkDrafts) {
      const p = JSON.parse(draft.newValue as string) as {
        nodeAPortSystemId?: number;
        nodeBPortSystemId?: number;
      };
      for (const portSystemId of [p.nodeAPortSystemId, p.nodeBPortSystemId]) {
        if (!portSystemId || !portSystemIds.includes(portSystemId)) continue;
        const current = countMap.get(portSystemId) ?? 0;
        if (draft.operation === 'CREATE')
          countMap.set(portSystemId, current + 1);
        if (draft.operation === 'DELETE')
          countMap.set(portSystemId, Math.max(0, current - 1));
      }
    }

    return countMap;
  }

  /**
   * Returns the definitionSystemId for the SpfModule at the given node.
   * Returns null when the node is a Subsystem (no definition).
   */
  private async getDefinitionSystemIdForModule(
    nodeSystemId: number,
  ): Promise<number | null> {
    const nodeRow = (await this.dataSource
      .getRepository(ENTITY_NAMES.Node)
      .createQueryBuilder('node')
      .select(['node.systemId', 'node.type'])
      .leftJoinAndSelect('node.spfModule', 'spfModule')
      .where('node.systemId = :nodeSystemId', {nodeSystemId})
      .getOne()) as NodeRow | null;

    if (!nodeRow || nodeRow.type !== NodeType.Module) return null;
    const spfModule = nodeRow.spfModule;
    return spfModule?.definitionSystemId ?? null;
  }

  /**
   * Builds a map of dataPortId → name from definition tables with overlay applied.
   * Only called for module nodes — returns empty map for subsystems.
   */
  private async buildDataPortNameMap(
    definitionSystemId: number,
    draftMap: Map<string, EditActionRow>,
  ): Promise<Map<number, string>> {
    const portDefRows = (await this.dataSource
      .getRepository(ENTITY_NAMES.DataPortDefinition)
      .createQueryBuilder('pd')
      .select([
        'pd.systemId',
        'pd.naturalId',
        'pd.name',
        'pd.dataPortGroupSystemId',
      ])
      .innerJoin(
        'pd.dataPortGroup',
        'pg',
        'pg.moduleDefinitionSystemId = :definitionSystemId',
        {definitionSystemId},
      )
      .getMany()) as DataPortDefinitionRow[];

    const portDefActions = [...draftMap.values()].filter(
      a => a.targetTable === ENTITY_NAMES.DataPortDefinition,
    );
    const inScopeGroupIds = new Set(
      portDefRows.map(row => row.dataPortGroupSystemId),
    );
    for (const action of draftMap.values()) {
      if (action.targetTable !== ENTITY_NAMES.DataPortGroup) continue;
      const payload = action.newValue as Record<string, unknown>;
      if (payload.moduleDefinitionSystemId === definitionSystemId) {
        inScopeGroupIds.add(action.targetSystemId);
      }
    }
    const overlaid =
      portDefActions.length > 0
        ? this.overlay
            .applyToCollection(portDefRows, portDefActions, {
              matchesEffective: row =>
                inScopeGroupIds.has(row.dataPortGroupSystemId),
            })
            .map(r => r.effective)
        : portDefRows;

    return new Map(overlaid.map(r => [r.naturalId, r.name ?? '']));
  }

  /**
   * Builds maps of portId → portName and intentId → name from definition tables with overlay applied.
   * Only called for module nodes — returns empty maps for subsystems.
   */
  private async buildControlPortNameMaps(
    definitionSystemId: number,
    draftMap: Map<string, EditActionRow>,
  ): Promise<{
    controlPortNameMap: Map<number, string>;
    intentNameMap: Map<number, string>;
  }> {
    const staticPortDefRows = (await this.dataSource
      .getRepository(ENTITY_NAMES.StaticControlPortDefinition)
      .createQueryBuilder('scp')
      .leftJoinAndSelect('scp.staticIntents', 'si')
      .where('scp.moduleDefinitionSystemId = :definitionSystemId', {
        definitionSystemId,
      })
      .getMany()) as StaticControlPortDefinitionRow[];

    const staticPortActions = [...draftMap.values()].filter(
      a => a.targetTable === ENTITY_NAMES.StaticControlPortDefinition,
    );
    const intentDefActions = [...draftMap.values()].filter(
      a => a.targetTable === ENTITY_NAMES.StaticIntentDefinition,
    );

    const overlaidPorts =
      staticPortActions.length > 0
        ? this.overlay
            .applyToCollection(staticPortDefRows, staticPortActions, {
              matchesEffective: row =>
                row.moduleDefinitionSystemId === definitionSystemId,
            })
            .map(r => r.effective)
        : staticPortDefRows;

    const controlPortNameMap = new Map(
      overlaidPorts.map(r => [r.naturalId, r.portName ?? '']),
    );
    const intentNameMap = new Map(
      overlaidPorts.flatMap(p => {
        const intents =
          intentDefActions.length > 0
            ? this.overlay
                .applyToCollection(p.staticIntents ?? [], intentDefActions, {
                  matchesEffective: row =>
                    row.staticControlPortDefinitionSystemId === p.systemId,
                })
                .map(r => r.effective)
            : (p.staticIntents ?? []);
        return (intents ?? []).map(
          i => [i.naturalId, i.name ?? ''] as [number, string],
        );
      }),
    );

    return {controlPortNameMap, intentNameMap};
  }

  private mapToIntentReadModel(
    intent: IntentBase,
    intentNameMap?: Map<number, string>,
  ): IntentReadModel {
    return {
      systemId: intent.systemId,
      naturalId: intent.naturalId,
      // Use definition name when available; fall back to generated name
      name:
        intentNameMap?.get(intent.naturalId) ?? `Intent_${intent.naturalId}`,
    };
  }
}

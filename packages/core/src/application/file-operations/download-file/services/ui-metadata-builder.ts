/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {
  UiMetadata,
  UiUsecase,
  UiSubgraph,
  UiModule,
  UiCalViewUiPersistence,
  UiPayloadMapEntry,
  UiSubsystem,
  UiSubsystemChild,
  UiDataLink,
  UiSwitch,
  UiSwitchDataLink,
  UiSwitchControlLink,
  UiSwitchModuleInfo,
  UiSwitchConnection,
  UiSwitchControlPortsInfo,
} from '../../shared/awsp-serializers/v1/ui-metadata/index.js';
import type {
  UiUsecaseDownloadModel,
  UiSubgraphDownloadModel,
  UiModuleDownloadModel,
  UiCkvDownloadModel,
  UiSubsystemDownloadModel,
  UiDataLinkDownloadModel,
  UiFileExtrasDownloadModel,
  DownloadEntities,
  KeyDefinitionDownloadModel,
} from '../../../ports/persistence/query-services/bulk-read/bulk-read-query-service.js';
import type {
  PersistedSwitch,
  PersistedSwitchDataLink,
  PersistedSwitchEndpoint,
  PersistedSwitchMetaLink,
} from '../../shared/awsp-serializers/v1/ui-metadata/index.js';
import {
  USECASE_TYPE,
  type UsecaseType,
} from '../../../../domain/entities/usecase-data/usecase/usecase-type.js';
import {
  AWSP_USECASE_TYPE,
  SwitchControlPortsInfoSchema,
  SwitchDataPortsInfoSchema,
  type AwspUsecaseType,
} from '../../shared/awsp-serializers/v1/ui-metadata/ui-metadata.schema.js';
import {v4 as uuidv4} from 'uuid';
import {BinaryUtils} from '../../../../shared/utilities/binary-utils.js';

/**
 * Reconstructs UiMetadata from DownloadEntities for .awsp file generation.
 */
export class UiMetadataBuilder {
  build(entities: DownloadEntities): UiMetadata {
    const {payloadMap, moduleUiPersistenceMap} = this.buildPayloadMap(
      entities.uiModules ?? [],
    );

    const metadata = new UiMetadata();
    metadata.version = {major: 1, minor: 0};
    metadata.payloadMap = payloadMap;
    metadata.usecases = this.buildUsecases(
      entities.uiUsecases ?? [],
      entities.keyDefinitions ?? [],
    );
    metadata.subgraphs = this.buildSubgraphs(
      entities.uiSubgraphs ?? [],
      entities.keyDefinitions ?? [],
    );
    metadata.modules = this.buildModules(
      entities.uiModules ?? [],
      moduleUiPersistenceMap,
    );
    metadata.subsystems = this.buildSubsystems(entities.uiSubsystems ?? []);
    metadata.dataLinks = this.buildDataLinks(entities.uiDataLinks ?? []);
    metadata.switches = this.buildSwitches(
      entities.uiFileExtras,
      entities.uiModules ?? [],
    );
    const srsJson = entities.uiFileExtras?.uiSrsMetadataJson;
    if (srsJson !== undefined) {
      metadata.srsMetadata = parseStoredJson(
        srsJson,
        'ui-metadata srsMetadata',
      ) as typeof metadata.srsMetadata;
    }
    return metadata;
  }

  private buildPayloadMap(uiModules: UiModuleDownloadModel[]): {
    payloadMap: UiPayloadMapEntry[];
    moduleUiPersistenceMap: Map<number, UiCalViewUiPersistence[]>;
  } {
    const payloadMap = new Map<string, UiPayloadMapEntry>();
    const moduleUiPersistenceMap = new Map<number, UiCalViewUiPersistence[]>();
    for (const mod of uiModules) {
      const calViews = mod.ckvs.flatMap(ckv => {
        const calView = this.buildCalView(ckv, payloadMap);
        return calView ? [calView] : [];
      });
      if (calViews.length > 0) {
        moduleUiPersistenceMap.set(mod.systemId, calViews);
      }
    }

    return {payloadMap: [...payloadMap.values()], moduleUiPersistenceMap};
  }

  private buildCalView(
    ckv: UiCkvDownloadModel,
    payloadMap: Map<string, UiPayloadMapEntry>,
  ): UiCalViewUiPersistence | undefined {
    // Upload stores a payload only for CKVs the source gave a cal view (payloadId is
    // required there), so a null payload means the source had no cal view: write none.
    if (ckv.uiPersistence === null) return undefined;
    if (ckv.uiPersistence.length === 0) {
      throw new Error(
        `CKV systemId=${ckv.ckvSystemId} has a non-null but empty uiPersistence buffer`,
      );
    }
    const calView = new UiCalViewUiPersistence();
    // Reuse the source uuid (one payloadMap entry per uuid, shared by cal views);
    // data created or edited in the designer has no stored uuid and gets a new one.
    const payloadId = ckv.uiPersistencePayloadId ?? uuidv4();
    const data = Buffer.from(ckv.uiPersistence).toString('base64');
    const existing = payloadMap.get(payloadId);
    if (existing === undefined) {
      const entry = new UiPayloadMapEntry();
      entry.id = payloadId;
      entry.data = data;
      payloadMap.set(payloadId, entry);
    } else if (existing.data !== data) {
      throw new Error(
        `CKV systemId=${ckv.ckvSystemId}: payload uuid ${payloadId} is stored with different uiPersistence data`,
      );
    }
    calView.payloadId = payloadId;

    if (ckv.keyIds.length !== ckv.valueIds.length) {
      throw new Error(
        `CKV systemId=${ckv.ckvSystemId}: ${ckv.keyIds.length} key ids but ${ckv.valueIds.length} value ids`,
      );
    }
    if (ckv.valueIds.length > 0) {
      calView.calKeyValue = this.buildKeyValueString(ckv.keyIds, ckv.valueIds);
    }

    return calView;
  }

  private buildUsecases(
    uiUsecases: UiUsecaseDownloadModel[],
    _keyDefs: KeyDefinitionDownloadModel[],
  ): UiUsecase[] {
    return uiUsecases.map(uc => {
      const usecase = new UiUsecase();
      usecase.keyValue = this.buildKeyValueString(uc.keyIds, uc.valueIds);
      // The source writes aliasId as a decimal string (e.g. "5").
      usecase.aliasId =
        uc.aliasNaturalId === undefined ? undefined : String(uc.aliasNaturalId);
      usecase.aliasName = uc.aliasName;
      usecase.categoryName = uc.categoryName;
      usecase.type = mapUsecaseTypeToAwspType(uc.type);
      // Stored as [{naturalId}] by upload; written back as [{id}], only when stored.
      usecase.orderedKeys =
        uc.orderedKeys !== undefined
          ? (
              parseStoredJson(
                uc.orderedKeys,
                `Usecase systemId=${uc.systemId} orderedKeys`,
              ) as Array<{naturalId: number}>
            ).map(k => ({id: k.naturalId}))
          : undefined;
      usecase.reviewedAt = uc.reviewedAt ?? undefined;
      return usecase;
    });
  }

  private buildSubgraphs(
    uiSubgraphs: UiSubgraphDownloadModel[],
    _keyDefs: KeyDefinitionDownloadModel[],
  ): UiSubgraph[] {
    return uiSubgraphs.map(sg => {
      const subgraph = new UiSubgraph();
      subgraph.id = sg.subgraphNaturalId;
      subgraph.name = sg.name;
      subgraph.reviewedAt = sg.reviewedAt ?? undefined;
      // supportedKeyValues is carried verbatim from upload; absent stays absent.
      if (sg.supportedKeyValues !== undefined) {
        try {
          subgraph.supportedKeyValues = JSON.parse(
            sg.supportedKeyValues,
          ) as Array<{keyValue: string}>;
        } catch (error) {
          throw new Error(
            `Subgraph 0x${sg.subgraphNaturalId.toString(16)}: stored supportedKeyValues is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
          );
        }
      }
      return subgraph;
    });
  }

  private buildModules(
    uiModules: UiModuleDownloadModel[],
    moduleUiPersistenceMap: Map<number, UiCalViewUiPersistence[]>,
  ): UiModule[] {
    // The source lists only modules with ui data: cal views or reviewedAt.
    // Known gap: a source entry with neither is not written back.
    return uiModules.flatMap(mod => {
      const calViews = moduleUiPersistenceMap.get(mod.systemId);
      const reviewedAt = mod.reviewedAt ?? undefined;
      if (calViews === undefined && reviewedAt === undefined) return [];
      const module = new UiModule();
      module.definitionId = mod.definitionNaturalId;
      module.instanceId = mod.instanceNaturalId;
      module.aliasName = mod.aliasName;
      module.reviewedAt = reviewedAt;
      module.calViewUiPersistences = calViews ?? [];
      return [module];
    });
  }

  private buildSubsystems(
    uiSubsystems: UiSubsystemDownloadModel[],
  ): UiSubsystem[] {
    // The source lists subsystems by ascending id and writes filtered keys as
    // comma-joined hex8 in source order (kept by the stored row order).
    const sorted = uiSubsystems.toSorted(
      (a, b) => a.subsystemNaturalId - b.subsystemNaturalId,
    );
    return sorted.map(ss => {
      const subsystem = new UiSubsystem();
      subsystem.id = ss.subsystemNaturalId;
      subsystem.name = ss.name;
      subsystem.filteredGraphKeys =
        ss.filteredKeyIds.length > 0
          ? ss.filteredKeyIds.map(id => BinaryUtils.toHexString(id)).join(',')
          : undefined;
      subsystem.children = ss.children.map(c => {
        const child = new UiSubsystemChild();
        child.id = c.naturalId;
        child.type = c.type;
        return child;
      });
      return subsystem;
    });
  }

  /**
   * The source lists only EC links (isEcLink: true); upload takes EC-ness from
   * this list alone, so writing the EC links reproduces it exactly.
   */
  private buildDataLinks(uiDataLinks: UiDataLinkDownloadModel[]): UiDataLink[] {
    return uiDataLinks
      .filter(dl => dl.linkType === 'EC')
      .map(dl => {
        const link = new UiDataLink();
        link.isEcLink = true;
        link.sourceId = dl.sourceInstanceNaturalId;
        link.sourcePortId = dl.sourcePortNaturalId;
        link.destinationId = dl.destinationInstanceNaturalId;
        link.destinationPortId = dl.destinationPortNaturalId;
        return link;
      });
  }

  private buildSwitches(
    fileExtras: UiFileExtrasDownloadModel | undefined,
    uiModules: UiModuleDownloadModel[],
  ): UiSwitch[] {
    const raw = fileExtras?.uiSwitchesJson;
    if (raw === undefined) return [];

    const storedSwitches = parseStoredJson(
      raw,
      'ui-metadata switches',
    ) as PersistedSwitch[];

    // Module references are stored by systemId; a module deleted since upload is
    // no longer live and every reference to it is dropped. A switch is always
    // written, even when it has no (live) modules.
    const instanceIdBySystemId = new Map(
      uiModules.map(m => [m.systemId, m.instanceNaturalId]),
    );
    const resolver = new SwitchModuleResolver(instanceIdBySystemId);
    return storedSwitches.map(sw => this.rebuildSwitch(sw, resolver));
  }

  private rebuildSwitch(
    sw: PersistedSwitch,
    resolver: SwitchModuleResolver,
  ): UiSwitch {
    const instance = new UiSwitch();
    instance.id = sw.naturalId;
    instance.parentSubgraphId = sw.parentSubgraphNaturalId;
    instance.parentSubsystemId = sw.parentSubsystemNaturalId;
    instance.type = sw.type;
    instance.inputPort =
      sw.inputPort === undefined
        ? undefined
        : UiSwitch.parseDataPortsInfo(
            SwitchDataPortsInfoSchema.parse(sw.inputPort),
          );
    instance.outputPort =
      sw.outputPort === undefined
        ? undefined
        : UiSwitch.parseDataPortsInfo(
            SwitchDataPortsInfoSchema.parse(sw.outputPort),
          );
    instance.controlPort =
      sw.controlPort === undefined
        ? undefined
        : Object.assign(
            new UiSwitchControlPortsInfo(),
            SwitchControlPortsInfoSchema.parse(sw.controlPort),
          );
    instance.dataLinks = sw.dataLinks
      ?.filter(dl => resolver.isLiveLink(dl))
      .map(dl => this.rebuildSwitchLink(new UiSwitchDataLink(), dl, resolver));
    instance.controlLinks = sw.controlLinks
      ?.filter(cl => resolver.isLiveLink(cl))
      .map(cl =>
        this.rebuildSwitchLink(new UiSwitchControlLink(), cl, resolver),
      );
    instance.modules = sw.modules
      ?.filter(m => resolver.isLive(m.systemId))
      .map(m => {
        const mod = new UiSwitchModuleInfo();
        mod.instanceId = resolver.instanceId(m.systemId);
        return mod;
      });
    return instance;
  }

  private rebuildSwitchLink<T extends UiSwitchDataLink>(
    link: T,
    stored: PersistedSwitchDataLink,
    resolver: SwitchModuleResolver,
  ): T {
    link.sourceId = resolver.instanceId(stored.sourceSystemId);
    link.sourcePortId = stored.sourcePortNaturalId;
    link.destinationId = resolver.instanceId(stored.destSystemId);
    link.destinationPortId = stored.destinationPortNaturalId;
    link.metaLinks = stored.metaLinks
      ?.filter(
        ml =>
          resolver.isLiveEndpoint(ml.source) &&
          resolver.isLiveEndpoint(ml.destination),
      )
      .map((ml: PersistedSwitchMetaLink) => {
        const conn = new UiSwitchConnection();
        conn.sourceId = resolver.endpointId(ml.source);
        conn.sourcePortId = ml.sourcePortNaturalId;
        conn.sourceType = ml.sourceType;
        conn.destinationId = resolver.endpointId(ml.destination);
        conn.destinationPortId = ml.destinationPortNaturalId;
        conn.destinationType = ml.destinationType;
        conn.category = ml.category;
        return conn;
      });
    return link;
  }

  /** Writes the source format: one bracket per pair, `[0xK: 0xV] [0xK: 0xV]`. */
  private buildKeyValueString(keyIds: number[], valueIds: number[]): string {
    if (keyIds.length !== valueIds.length) {
      throw new Error(
        `Save: key/value string has ${keyIds.length} key ids but ${valueIds.length} value ids`,
      );
    }
    return keyIds
      .map(
        (keyId, i) =>
          `[${BinaryUtils.toHexString(keyId)}: ${BinaryUtils.toHexString(valueIds[i])}]`,
      )
      .join(' ');
  }
}

function mapUsecaseTypeToAwspType(t: UsecaseType): AwspUsecaseType {
  switch (t) {
    case USECASE_TYPE.Ec:
      return AWSP_USECASE_TYPE.Ec;
    case USECASE_TYPE.Island:
      return AWSP_USECASE_TYPE.Island;
    default:
      return AWSP_USECASE_TYPE.Linked;
  }
}

/** Maps stored module systemIds back to live module instance ids. */
class SwitchModuleResolver {
  constructor(private readonly instanceIdBySystemId: Map<number, number>) {}

  isLive(systemId: number): boolean {
    return this.instanceIdBySystemId.has(systemId);
  }

  isLiveLink(link: PersistedSwitchDataLink): boolean {
    return this.isLive(link.sourceSystemId) && this.isLive(link.destSystemId);
  }

  isLiveEndpoint(endpoint: PersistedSwitchEndpoint): boolean {
    return endpoint.kind === 'Switch' || this.isLive(endpoint.systemId);
  }

  instanceId(systemId: number): number {
    const instanceId = this.instanceIdBySystemId.get(systemId);
    if (instanceId === undefined) {
      throw new Error(
        `Save: switch references module systemId=${systemId}, which is not a live module`,
      );
    }
    return instanceId;
  }

  endpointId(endpoint: PersistedSwitchEndpoint): number {
    return endpoint.kind === 'Switch'
      ? endpoint.naturalId
      : this.instanceId(endpoint.systemId);
  }
}

/** Parse JSON the upload stored. A parse error means the DB is corrupt: fail the save. */
function parseStoredJson(json: string, what: string): unknown {
  try {
    return JSON.parse(json) as unknown;
  } catch (error) {
    throw new Error(
      `Save: stored ${what} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

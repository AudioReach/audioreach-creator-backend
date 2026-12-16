/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {EditOptions} from '../../edit-options.js';
import type {
  SpfModule,
  SpfModuleBase,
} from '../../../../../domain/entities/usecase-data/module/spf-module.js';
import type {DataPort} from '../../../../../domain/entities/usecase-data/node/entities/data-port.js';
import type {ControlPort} from '../../../../../domain/entities/usecase-data/node/entities/control-port.js';
import type {KvData} from '../../../../../domain/entities/common/entities/kv-data.js';
import type {PortIoType} from '../../../../../domain/entities/common/enums/port-io-type.js';
import type {ReadOptions} from '../shared/read-options.js';
import type {IdentifiedEntityRef} from '../../../../../domain/identity/entity-identity.js';
import type {ENTITY_TYPE} from '../../../../../shared/entity-type.js';
import type {BatchRead} from '../../batch-read.js';
import type {ModuleParameterData} from '../../../../../domain/entities/common/value-objects/module-parameter-data.js';
import type {SpfModuleQueryService} from '../../query-services/spf-module/spf-module-query-service.js';
import type {NodeQueryService} from '../../query-services/node/node-query-service.js';

export type {SpfModuleBase} from '../../../../../domain/entities/usecase-data/module/spf-module.js';

export interface CkvPayloadEntry {
  ckvSystemId: number;
  parameterSystemId: number;
}

export interface CkvSummary {
  systemId: number;
  spfModuleSystemId: number;
  valueDefinitionSystemIds: number[];
}

export interface TagSummary {
  systemId: number;
  spfModuleSystemId: number;
  tagDefinitionSystemId: number;
}

export interface TkvSummary {
  systemId: number;
  moduleTagIdMapSystemId: number;
  valueDefinitionSystemIds: number[];
}

/**
 * Write-side port for the SpfModule aggregate.
 *
 * findModuleForPatch must load intents for each control port so the handler
 * can compute intent availability without an extra query.
 *
 * The identity reads come from the query services. The port reads cover
 * ports of any node. The repository extends the whole
 * `SpfModuleQueryService` once its reads return `BatchRead` (Q1).
 */
export interface ModuleRepository
  extends
    Pick<
      SpfModuleQueryService,
      'findCkvIdentities' | 'findTagIdentities' | 'findTkvIdentities'
    >,
    Pick<
      NodeQueryService,
      'findDataPortIdentities' | 'findControlPortIdentities'
    > {
  findModuleById(
    systemId: number,
    fileSystemId: number,
  ): Promise<SpfModule | null>;

  findModulesByContainerId(
    containerSystemId: number,
    fileSystemId: number,
  ): Promise<SpfModuleBase[]>;

  findModulesBySubgraphIds(
    subgraphSystemIds: readonly number[],
    fileSystemId: number,
    options?: ReadOptions,
  ): Promise<SpfModuleBase[]>;

  /**
   * Reads the identities of the given modules, with the session overlay
   * applied. A systemId that is not a module of the file is `NOT_FOUND`; a
   * module whose definition is missing is `UNRESOLVED_REFERENCE`.
   * An entity deleted in the session is read from committed data, so it
   * is named as the user last saw it; this is not an existence check.
   */
  findSpfModuleIdentities(
    fileSystemId: number,
    spfModuleSystemIds: readonly number[],
  ): Promise<
    BatchRead<
      IdentifiedEntityRef<typeof ENTITY_TYPE.SpfModule>,
      typeof ENTITY_TYPE.SpfModule
    >
  >;

  deleteModule(
    moduleSystemId: number,
    fileSystemId: number,
    options?: EditOptions,
  ): Promise<void>;

  getModulesWithStackSizeByContainer(
    containerSystemId: number,
    fileSystemId: number,
  ): Promise<Array<{moduleSystemId: number; stackSize: number}>>;

  /**
   * Returns SpfModule with dataPorts and controlPorts (including intentIds)
   * loaded with session overlay applied. Returns null when not found.
   * Overlay-aware — sequential PATCHes in the same session read each other's staged changes.
   */
  findModuleForPatch(
    systemId: number,
    fileSystemId: number,
  ): Promise<SpfModule | null>;

  /**
   * Lightweight read for link-creation validation. Returns subgraphSystemId
   * and the flat data-port list (systemId + portIoType), session overlay applied.
   * Returns null when the node does not exist OR is not a module-type node —
   * a subsystem ID passed in error also returns null.
   */
  findModulePortsForLink(
    moduleSystemId: number,
    fileSystemId: number,
  ): Promise<{
    subgraphSystemId: number;
    ports: {systemId: number; portIoType: PortIoType}[];
  } | null>;

  /**
   * Returns control ports for a module node enriched with intent and link-count
   * data needed for the intent-resolution path during control-link creation.
   * Session overlay applied. Returns null when the module does not exist.
   */
  findControlPortsForLink(
    moduleSystemId: number,
    fileSystemId: number,
  ): Promise<
    | {
        systemId: number;
        naturalId: number;
        allocatedIntents: readonly {naturalId: number}[];
        totalLinksAtPort: number;
      }[]
    | null
  >;

  renameModule(
    moduleSystemId: number,
    alias: string,
    options?: EditOptions,
  ): Promise<void>;
  changeContainer(
    moduleSystemId: number,
    containerSystemId: number,
    options?: EditOptions,
  ): Promise<void>;
  addDataPort(
    port: DataPort,
    moduleSystemId: number,
    options?: EditOptions,
  ): Promise<void>;
  deleteDataPort(
    portSystemId: number,
    moduleSystemId: number,
    options?: EditOptions,
  ): Promise<void>;
  addControlPort(
    port: ControlPort,
    moduleSystemId: number,
    options?: EditOptions,
  ): Promise<void>;
  deleteControlPort(
    portSystemId: number,
    moduleSystemId: number,
    options?: EditOptions,
  ): Promise<void>;
  updateParentId(
    moduleSystemId: number,
    parentSubsystemSystemId: number | null,
    options?: EditOptions,
  ): Promise<void>;
  createModule(module: SpfModule, options?: EditOptions): Promise<void>;

  /**
   * Stages CREATE rows for a CKV and all its CkvParameterPayload children atomically.
   * A CKV cannot exist without its parameter payloads — they are one aggregate.
   *
   * For the zero-CKV added at module creation time: kvData.valueDefinitionSystemIds
   * is empty (no key dimensions) and all parameter payloads carry default blobs.
   */
  createCkv(
    kvData: KvData,
    moduleSystemId: number,
    options?: EditOptions,
  ): Promise<void>;

  ckvExists(spfModuleSystemId: number, ckvSystemId: number): Promise<boolean>;

  getCkvPayloadEntries(
    spfModuleSystemId: number,
    ckvSystemId: number,
  ): Promise<number[]>;

  setCkvData(
    spfModuleSystemId: number,
    ckvSystemId: number,
    payloadUpdates: ModuleParameterData[],
    uiPersistence?: string,
  ): Promise<void>;

  tagExists(spfModuleSystemId: number, tagSystemId: number): Promise<boolean>;

  tkvExists(tkvSystemId: number): Promise<boolean>;

  getTkvPayloadEntries(
    moduleTagIdMapSystemId: number,
    tkvSystemId: number,
  ): Promise<number[]>;

  setTkvData(
    moduleTagIdMapSystemId: number,
    tkvSystemId: number,
    payloadUpdates: ModuleParameterData[],
    uiPersistence?: string,
  ): Promise<void>;

  // ── CKV management ────────────────────────────────────────────────────────
  getAllCkvsForModule(
    spfModuleSystemId: number,
    fileSystemId: number,
  ): Promise<CkvSummary[]>;
  deleteCkv(
    ckvSystemId: number,
    moduleSystemId: number,
    options?: EditOptions,
  ): Promise<void>;

  // ── Tag management ────────────────────────────────────────────────────────
  getAllTagsForModule(
    spfModuleSystemId: number,
    fileSystemId: number,
  ): Promise<TagSummary[]>;
  getTagBySystemId(
    tagSystemId: number,
    spfModuleSystemId: number,
  ): Promise<TagSummary | null>;
  createTag(
    tagSystemId: number,
    spfModuleSystemId: number,
    tagDefinitionSystemId: number,
    options?: EditOptions,
  ): Promise<void>;
  deleteTag(
    tagSystemId: number,
    moduleSystemId: number,
    options?: EditOptions,
  ): Promise<void>;

  // ── TKV management ────────────────────────────────────────────────────────
  getAllTkvsForTag(
    tagSystemId: number,
    spfModuleSystemId: number,
  ): Promise<TkvSummary[]>;
  getTkvBySystemId(
    tkvSystemId: number,
    spfModuleSystemId: number,
  ): Promise<TkvSummary | null>;
  createTkv(
    kvData: KvData,
    tagSystemId: number,
    moduleSystemId: number,
    options?: EditOptions,
  ): Promise<void>;
  deleteTkv(
    tkvSystemId: number,
    tagSystemId: number,
    options?: EditOptions,
  ): Promise<void>;

  // ── CKV parameter payload management ─────────────────────────────────────
  getCkvPayloadsForParameters(
    spfModuleSystemId: number,
    parameterSystemIds: readonly number[],
  ): Promise<CkvPayloadEntry[]>;
  getCkvPayloadCountByCkvs(
    ckvSystemIds: readonly number[],
    spfModuleSystemId: number,
  ): Promise<Map<number, number>>;
  addParameterToCkv(
    ckvSystemId: number,
    moduleSystemId: number,
    parameterSystemId: number,
    payload: Uint8Array,
    options?: EditOptions,
  ): Promise<void>;
  deleteParameterFromCkv(
    parameterSystemId: number,
    ckvSystemId: number,
    moduleSystemId: number,
    options?: EditOptions,
  ): Promise<void>;

  // ── CKV policy (module-level supported parameters) ───────────────────────
  /**
   * Overlaid CKV policy of a module instance: the parameter definition
   * systemIds every CKV of the module supports.
   */
  getCkvPolicy(moduleSystemId: number): Promise<number[]>;
  /**
   * Stages CKV policy rows for parameters not yet in the policy.
   * Returns the parameter systemIds actually added.
   */
  addCkvPolicyParams(
    moduleSystemId: number,
    parameterSystemIds: readonly number[],
    options?: EditOptions,
  ): Promise<number[]>;
  /**
   * Stages deletion of CKV policy rows. Parameters not in the policy are
   * ignored. Returns the parameter systemIds actually removed.
   */
  removeCkvPolicyParams(
    moduleSystemId: number,
    parameterSystemIds: readonly number[],
    options?: EditOptions,
  ): Promise<number[]>;

  // ── TKV parameter payload management ─────────────────────────────────────
  addParameterToTkv(
    tkvSystemId: number,
    tagSystemId: number,
    parameterSystemId: number,
    payload: Uint8Array,
    options?: EditOptions,
  ): Promise<void>;
  deleteParameterFromTkv(
    parameterSystemId: number,
    tkvSystemId: number,
    tagSystemId: number,
    options?: EditOptions,
  ): Promise<void>;

  /**
   * Stages a heapId update on a SpfModule row via edit_actions.
   * targetTable = SpfModule; aggregateId = moduleSystemId.
   * The CommandBus-stamped groupId remains command/response correlation only.
   */
  updateHeapId(moduleSystemId: number, heapId: number): Promise<void>;

  /**
   * Deletes CKV calibration data for a module.
   *
   * Zero-CKV creation/reset is business logic owned by core and is not part
   * of this persistence operation.
   */
  DeleteAllCkvData(moduleSystemId: number, fileSystemId: number): Promise<void>;

  /** Deletes TKV/tag calibration data for a module. */
  DeleteAllTkvData(moduleSystemId: number, fileSystemId: number): Promise<void>;
}

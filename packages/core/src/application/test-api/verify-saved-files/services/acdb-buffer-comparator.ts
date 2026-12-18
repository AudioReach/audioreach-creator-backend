/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {AcdbFileOrchestrator} from '../../../file-operations/upload-file/services/acdb-file-orchestrator.js';
import type {ParsedAcdb} from '../../../file-operations/upload-file/models/parsed-acdb.js';
import type {AcdbFileInfo} from '../../../file-operations/upload-file/models/acdb-file-info.js';
import {
  ACDB_RAW_CHUNK_TYPES,
  PARSED_CHUNK_TYPES,
} from '../../../file-operations/shared/constants/chunk-types.js';
import type {HwAccelSubgraphInfoChunk} from '../../../file-operations/shared/acdb-chunks/hw-accel-subgraph-info-chunk.js';
import type {GkvAliasChunk} from '../../../file-operations/shared/acdb-chunks/gkv-alias-chunk.js';
import type {HeaderChunk} from '../../../file-operations/shared/acdb-chunks/header-chunk.js';
import type {UsecaseDataChunk} from '../../../file-operations/shared/acdb-chunks/usecase-data-chunk.js';
import type {SubgraphDataChunk} from '../../../file-operations/shared/acdb-chunks/subgraph-data-chunk.js';
import type {DatapoolChunk} from '../../../file-operations/shared/acdb-chunks/datapool-chunk.js';
import type {AudioCalibrationChunk} from '../../../file-operations/shared/acdb-chunks/audio-calibration-chunk.js';
import type {VoiceCalibrationChunk} from '../../../file-operations/shared/acdb-chunks/voice-calibration-chunk.js';
import type {DriverCalibrationChunk} from '../../../file-operations/shared/acdb-chunks/driver-calibration-chunk.js';
import type {TagDataChunk} from '../../../file-operations/shared/acdb-chunks/tag-data-chunk.js';
import type {TaggedModuleMapChunk} from '../../../file-operations/shared/acdb-chunks/tagged-module-map-chunk.js';
import type {SubgraphPairDataChunk} from '../../../file-operations/shared/acdb-chunks/subgraph-pair-data-chunk.js';
import type {SubgraphConfigProperty} from '../../../file-operations/shared/acdb-chunks/spf-properties/subgraph-config-property.js';
import type {ContainerConfigProperty} from '../../../file-operations/shared/acdb-chunks/spf-properties/container-config-property.js';
import type {ModuleListProperty} from '../../../file-operations/shared/acdb-chunks/spf-properties/module-list-property.js';
import type {ModulePortProperty} from '../../../file-operations/shared/acdb-chunks/spf-properties/module-port-property.js';
import type {DataLinksProperty} from '../../../file-operations/shared/acdb-chunks/spf-properties/data-links-property.js';
import type {ControlLinksProperty} from '../../../file-operations/shared/acdb-chunks/spf-properties/control-links-property.js';
import type {VcpmConfigProperty} from '../../../file-operations/shared/acdb-chunks/spf-properties/vcpm-config-property.js';
import type {SpfProperties} from '../../../file-operations/shared/acdb-chunks/spf-properties/spf-properties.js';
import type {Logger} from '../../../../shared/types/logger.interface.js';
import type {FileDifference} from '../dto/verify-saved-files.dto.js';
import {
  added,
  bytesToHex,
  hex,
  hexList,
  joinPath,
  keyed,
  modified,
  presence,
  removed,
} from './file-difference.js';

/**
 * Result of comparing two ACDB buffers at the semantic (dereferenced) chunk level.
 */
export interface AcdbComparisonResult {
  /** Every difference found across every compared domain. */
  differences: FileDifference[];
  /**
   * Always empty: every gap is reported as a difference, so a test must
   * name it in its expected differences to pass.
   */
  unsupportedDomainNotes: string[];
}

/**
 * Compare an original ACDB file with a saved one at the semantic chunk level.
 *
 * Byte-for-byte comparison of the raw buffers is not meaningful here: the
 * save serializer rebuilds the datapool and reassigns every offset from
 * scratch, and internal grouping order is not guaranteed to match the
 * original file's row order. Instead, both buffers are parsed with
 * {@link AcdbFileOrchestrator}, and every chunk's own accessor methods
 * (`getCalKeyTable`, `getCkvLookupTable`, `getDataAtOffset`, etc.) are used to
 * dereference offsets on both sides at the moment of comparison — offsets
 * themselves are never compared directly.
 *
 * Compared domains: header, usecase/GKV data, subgraph data (SPF
 * properties), audio, voice and driver calibration, tag data, tagged module
 * map, subgraph pair data, GKV aliases and HASI (hardware-accelerated
 * params per subgraph). The raw chunk list is compared
 * too (presence and count; chunk order carries no meaning and is not
 * compared), and chunks no parser decodes are compared byte for byte, so a
 * chunk the save drops can never pass silently.
 *
 * Collections are compared as multisets (duplicates count), and collections
 * whose order the file preserves also get an `order` difference.
 */
export async function compareAcdbBuffers(
  originalBuffer: Uint8Array,
  savedBuffer: Uint8Array,
  logger?: Logger,
): Promise<AcdbComparisonResult> {
  const orchestrator = new AcdbFileOrchestrator(undefined, logger);
  const [original, saved] = await Promise.all([
    orchestrator.parseACDBBytes(originalBuffer),
    orchestrator.parseACDBBytes(savedBuffer),
  ]);

  const originalInfo = orchestrator.parseAcdbFile(originalBuffer);
  const savedInfo = orchestrator.parseAcdbFile(savedBuffer);
  const differences = [
    ...compareChunkInventory(
      originalInfo,
      savedInfo,
      originalBuffer,
      savedBuffer,
    ),
    ...compareGlobalProperties(
      decodeGlobalProperties(originalInfo, originalBuffer, original),
      decodeGlobalProperties(savedInfo, savedBuffer, saved),
    ),
    ...compareHeader(original, saved),
    ...compareUsecaseData(original, saved),
    ...compareSubgraphData(original, saved),
    ...compareAudioCalibration(original, saved),
    ...compareVoiceCalibration(original, saved),
    ...compareDriverCalibration(original, saved),
    ...compareTagData(original, saved),
    ...compareTaggedModuleMap(original, saved),
    ...compareSubgraphPairData(original, saved),
    ...compareGkvAliases(original, saved),
    ...compareHwAccelSubgraphInfo(original, saved),
  ];

  return {differences, unsupportedDomainNotes: []};
}

// ── Generic helpers ─────────────────────────────────────────────────────────

/** Group items by key, keeping every item and the order of first appearance. */
function groupByKey<T>(
  items: readonly T[],
  keyOf: (item: T) => string,
): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const key = keyOf(item);
    const group = groups.get(key);
    if (group) group.push(item);
    else groups.set(key, [item]);
  }
  return groups;
}

/**
 * Diff two keyed collections as multisets: items are matched by key,
 * independent of order, and a key that occurs more often on one side reports
 * each extra item. Within one key, items with no differences are paired
 * first, the rest by position. `removed` is for items only in the original,
 * `added` for items only in the saved file, `comparePair` for the rest.
 *
 * With `orderPath`, one `modified` difference at that path reports a change
 * in the order of the keys both sides share.
 */
function diffKeyed<T>(
  domain: string,
  path: (key: string) => string,
  itemsA: readonly T[],
  itemsB: readonly T[],
  keyOf: (item: T) => string,
  comparePair: (pathOfPair: string, a: T, b: T) => FileDifference[] = () => [],
  orderPath?: string,
): FileDifference[] {
  const groupsA = groupByKey(itemsA, keyOf);
  const groupsB = groupByKey(itemsB, keyOf);
  const differences: FileDifference[] = [];

  for (const [key, groupA] of groupsA) {
    differences.push(
      ...diffGroup(
        domain,
        path(key),
        groupA,
        groupsB.get(key) ?? [],
        comparePair,
      ),
    );
  }
  for (const [key, groupB] of groupsB) {
    if (groupsA.has(key)) continue;
    differences.push(...groupB.map(() => added(domain, path(key))));
  }
  if (orderPath !== undefined) {
    differences.push(
      ...orderDifference(
        domain,
        orderPath,
        itemsA,
        itemsB,
        keyOf,
        groupsA,
        groupsB,
      ),
    );
  }
  return differences;
}

/** Diff the items of one key: equal items pair first, the rest by position. */
function diffGroup<T>(
  domain: string,
  keyPath: string,
  groupA: readonly T[],
  groupB: readonly T[],
  comparePair: (pathOfPair: string, a: T, b: T) => FileDifference[],
): FileDifference[] {
  const unpairedB = [...groupB];
  const unpairedA = groupA.filter(a => {
    const same = unpairedB.findIndex(
      b => comparePair(keyPath, a, b).length === 0,
    );
    if (same === -1) return true;
    unpairedB.splice(same, 1);
    return false;
  });
  const differences: FileDifference[] = [];
  for (const [i, a] of unpairedA.entries()) {
    const b = unpairedB[i];
    if (b === undefined) differences.push(removed(domain, keyPath));
    else differences.push(...comparePair(keyPath, a, b));
  }
  for (let i = unpairedA.length; i < unpairedB.length; i++) {
    differences.push(added(domain, keyPath));
  }
  return differences;
}

/** One `modified` when the keys both sides share appear in a different order. */
function orderDifference<T>(
  domain: string,
  orderPath: string,
  itemsA: readonly T[],
  itemsB: readonly T[],
  keyOf: (item: T) => string,
  groupsA: Map<string, T[]>,
  groupsB: Map<string, T[]>,
): FileDifference[] {
  const orderA = itemsA.map(item => keyOf(item)).filter(k => groupsB.has(k));
  const orderB = itemsB.map(item => keyOf(item)).filter(k => groupsA.has(k));
  return orderA.join('|') === orderB.join('|')
    ? []
    : [modified(domain, orderPath, orderA, orderB)];
}

/**
 * Compare two lists of ids as multisets: each id only on one side (counting
 * repeats) is `removed`/`added` at `path[id]`. Order is not compared.
 */
function compareIdSets(
  domain: string,
  path: string,
  a: readonly string[],
  b: readonly string[],
): FileDifference[] {
  return diffKeyed(
    domain,
    id => keyed(path, id),
    a,
    b,
    id => id,
  );
}

function bytesEqual(
  a: Uint8Array | null | undefined,
  b: Uint8Array | null | undefined,
): boolean {
  if (!a || !b) return a === b;
  if (a.length !== b.length) return false;
  for (const [i, element] of a.entries()) {
    if (element !== b[i]) return false;
  }
  return true;
}

function comparePayload(
  domain: string,
  path: string,
  a: Uint8Array | null | undefined,
  b: Uint8Array | null | undefined,
): FileDifference[] {
  return bytesEqual(a, b)
    ? []
    : [modified(domain, path, bytesToHex(a), bytesToHex(b))];
}

function compareScalar(
  domain: string,
  path: string,
  a: string | number | boolean,
  b: string | number | boolean,
): FileDifference[] {
  return a === b ? [] : [modified(domain, path, a, b)];
}

function compareStringLists(
  domain: string,
  path: string,
  a: string[],
  b: string[],
): FileDifference[] {
  return a.join('|') === b.join('|') ? [] : [modified(domain, path, a, b)];
}

/** Compare two propertyId -> payload maps (order-independent), byte-for-byte. */
function compareByteMaps(
  domain: string,
  path: string,
  mapA: Map<number, Uint8Array>,
  mapB: Map<number, Uint8Array>,
): FileDifference[] {
  const differences: FileDifference[] = [];
  const propertyPath = (key: number): string =>
    joinPath(path, keyed('property', hex(key)));
  for (const [key, dataA] of mapA) {
    const dataB = mapB.get(key);
    if (dataB === undefined) {
      differences.push(removed(domain, propertyPath(key), bytesToHex(dataA)));
    } else {
      differences.push(
        ...comparePayload(domain, propertyPath(key), dataA, dataB),
      );
    }
  }
  for (const [key, dataB] of mapB) {
    if (!mapA.has(key)) {
      differences.push(added(domain, propertyPath(key), bytesToHex(dataB)));
    }
  }
  return differences;
}

/** Compare the payloads at two lists of datapool offsets, index by index. */
function compareParamPayloads(
  domain: string,
  path: string,
  offsetsA: readonly number[],
  offsetsB: readonly number[],
  datapoolA: DatapoolChunk,
  datapoolB: DatapoolChunk,
): FileDifference[] {
  if (offsetsA.length !== offsetsB.length) {
    return [
      modified(
        domain,
        joinPath(path, 'paramCount'),
        offsetsA.length,
        offsetsB.length,
      ),
    ];
  }
  return offsetsA.flatMap((offsetA, i) =>
    comparePayload(
      domain,
      joinPath(path, keyed('param', String(i))),
      datapoolA.getDataAtOffset(offsetA),
      datapoolB.getDataAtOffset(offsetsB[i]),
    ),
  );
}

function getDatapools(
  a: ParsedAcdb,
  b: ParsedAcdb,
): [DatapoolChunk | undefined, DatapoolChunk | undefined] {
  return [
    a.getChunk<DatapoolChunk>(PARSED_CHUNK_TYPES.DATAPOOL),
    b.getChunk<DatapoolChunk>(PARSED_CHUNK_TYPES.DATAPOOL),
  ];
}

// ── Header ───────────────────────────────────────────────────────────────

function compareHeader(a: ParsedAcdb, b: ParsedAcdb): FileDifference[] {
  const domain = 'header';
  const headerA = a.getChunk<HeaderChunk>(PARSED_CHUNK_TYPES.HEADER);
  const headerB = b.getChunk<HeaderChunk>(PARSED_CHUNK_TYPES.HEADER);
  if (!headerA || !headerB) {
    return presence(domain, 'HEADER', !!headerA, !!headerB);
  }

  const version = (h: HeaderChunk): string =>
    `${h.version.major}.${h.version.minor}.${h.version.revision}.${h.version.cplInfo}`;
  const differences = [
    ...compareScalar(domain, 'version', version(headerA), version(headerB)),
  ];

  if (headerA.codecInfos.length === headerB.codecInfos.length) {
    for (const [i, ca] of headerA.codecInfos.entries()) {
      const cb = headerB.codecInfos[i];
      if (
        ca.codecId !== cb.codecId ||
        ca.majorVersion !== cb.majorVersion ||
        ca.minorVersion !== cb.minorVersion
      ) {
        const codec = (c: typeof ca) => ({
          codecId: hex(c.codecId),
          majorVersion: c.majorVersion,
          minorVersion: c.minorVersion,
        });
        differences.push(
          modified(domain, keyed('codecInfo', String(i)), codec(ca), codec(cb)),
        );
      }
    }
  } else {
    differences.push(
      modified(
        domain,
        'codecInfoCount',
        headerA.codecInfos.length,
        headerB.codecInfos.length,
      ),
    );
  }

  differences.push(
    ...compareScalar(
      domain,
      'modifiedDate',
      headerA.modifiedDate,
      headerB.modifiedDate,
    ),
    ...compareScalar(domain, 'oemInfo', headerA.oemInfo, headerB.oemInfo),
  );
  return differences;
}

// ── Usecase / GKV data ──────────────────────────────────────────────────

function compareUsecaseData(a: ParsedAcdb, b: ParsedAcdb): FileDifference[] {
  const domain = 'usecaseData';
  const chunkA = a.getChunk<UsecaseDataChunk>(PARSED_CHUNK_TYPES.USECASE_DATA);
  const chunkB = b.getChunk<UsecaseDataChunk>(PARSED_CHUNK_TYPES.USECASE_DATA);
  if (!chunkA || !chunkB) {
    return presence(domain, 'GKV_TABLE', !!chunkA, !!chunkB);
  }

  // Keyed by (keyIds, valueIds); duplicate combinations (allowed by the
  // format, see usecase-data-chunk-builder.ts) are compared as a multiset.
  return diffKeyed(
    domain,
    key => keyed('usecase', key),
    chunkA.usecases,
    chunkB.usecases,
    uc =>
      `keys=${hexList(uc.keyValuePairList.keyList)},values=${hexList(uc.keyValuePairList.valueList)}`,
    (path, ucA, ucB) => {
      const pairs = (uc: typeof ucA): string[] =>
        uc.sgPairList.map(p => `${hex(p.source)}:${hex(p.destination)}`);
      // Order is not compared: the save writes its own deterministic
      // topological order, and the original's tie-breaking (the per-usecase
      // order in which subgraphs were added) is not stored.
      return [
        ...compareIdSets(
          domain,
          joinPath(path, 'sgList'),
          ucA.sgList.map(id => hex(id)),
          ucB.sgList.map(id => hex(id)),
        ),
        ...compareIdSets(
          domain,
          joinPath(path, 'sgPairList'),
          pairs(ucA),
          pairs(ucB),
        ),
      ];
    },
  );
}

// ── Subgraph data (SPF properties) ─────────────────────────────────────

function compareSubgraphConfig(
  domain: string,
  path: string,
  a: SubgraphConfigProperty | undefined,
  b: SubgraphConfigProperty | undefined,
): FileDifference[] {
  const configPath = joinPath(path, 'subgraphConfig');
  if (!a || !b) return presence(domain, configPath, !!a, !!b);
  return diffKeyed(
    domain,
    key => joinPath(configPath, keyed('subgraph', key)),
    a.subgraphProperties,
    b.subgraphProperties,
    sg => hex(sg.subgraphId),
    (sgPath, sgA, sgB) =>
      compareByteMaps(domain, sgPath, sgA.properties, sgB.properties),
    joinPath(configPath, 'order'),
  );
}

function compareContainerConfig(
  domain: string,
  path: string,
  a: ContainerConfigProperty | undefined,
  b: ContainerConfigProperty | undefined,
): FileDifference[] {
  const configPath = joinPath(path, 'containerConfig');
  if (!a || !b) return presence(domain, configPath, !!a, !!b);
  return diffKeyed(
    domain,
    key => joinPath(configPath, keyed('container', key)),
    a.containerProperties,
    b.containerProperties,
    c => hex(c.containerId),
    (containerPath, cA, cB) =>
      compareByteMaps(domain, containerPath, cA.properties, cB.properties),
  );
}

function compareModuleList(
  domain: string,
  path: string,
  a: ModuleListProperty | undefined,
  b: ModuleListProperty | undefined,
): FileDifference[] {
  const listPath = joinPath(path, 'moduleList');
  if (!a || !b) return presence(domain, listPath, !!a, !!b);
  return diffKeyed(
    domain,
    key => keyed(listPath, key),
    a.spfModuleInfos,
    b.spfModuleInfos,
    info => `sg=${hex(info.subgraphId)},container=${hex(info.containerId)}`,
    (infoPath, infoA, infoB) =>
      diffKeyed(
        domain,
        key => joinPath(infoPath, keyed('module', key)),
        infoA.spfModules,
        infoB.spfModules,
        m => `instance=${hex(m.instanceId)}`,
        (modulePath, mA, mB) =>
          mA.moduleId === mB.moduleId
            ? []
            : [
                modified(
                  domain,
                  joinPath(modulePath, 'moduleId'),
                  hex(mA.moduleId),
                  hex(mB.moduleId),
                ),
              ],
      ),
  );
}

function compareModuleProperties(
  domain: string,
  path: string,
  a: ModulePortProperty | undefined,
  b: ModulePortProperty | undefined,
): FileDifference[] {
  if (!a || !b) {
    return presence(domain, joinPath(path, 'moduleProperties'), !!a, !!b);
  }
  return diffKeyed(
    domain,
    key => joinPath(path, keyed('moduleProperties', key)),
    a.modulePropertyConfigs,
    b.modulePropertyConfigs,
    c => `instance=${hex(c.spfModuleInstanceId)}`,
    (configPath, cA, cB) =>
      compareRawProperties(domain, configPath, cA.properties, cB.properties),
  );
}

function dataLinkKey(l: {
  sourceInstanceId: number;
  sourcePortId: number;
  destinationInstanceId: number;
  destinationPortId: number;
}): string {
  return `${hex(l.sourceInstanceId)}:${hex(l.sourcePortId)}->${hex(l.destinationInstanceId)}:${hex(l.destinationPortId)}`;
}

function controlLinkKey(l: {
  peer1InstanceId: number;
  peer1PortId: number;
  peer2InstanceId: number;
  peer2PortId: number;
}): string {
  // SPF control links are peer-to-peer (peer1/peer2 carry no direction) and
  // the DB stores them undirected, so the key ignores peer order.
  const peer1 = `${hex(l.peer1InstanceId)}:${hex(l.peer1PortId)}`;
  const peer2 = `${hex(l.peer2InstanceId)}:${hex(l.peer2PortId)}`;
  return peer1 <= peer2 ? `${peer1}<->${peer2}` : `${peer2}<->${peer1}`;
}

function compareDataLinks(
  domain: string,
  path: string,
  a: DataLinksProperty | undefined,
  b: DataLinksProperty | undefined,
): FileDifference[] {
  if (!a || !b) return presence(domain, joinPath(path, 'dataLinks'), !!a, !!b);
  return diffKeyed(
    domain,
    key => joinPath(path, keyed('dataLink', key)),
    a.dataLinks,
    b.dataLinks,
    dataLinkKey,
    (linkPath, lA, lB) =>
      compareScalar(
        domain,
        joinPath(linkPath, 'isInterGraph'),
        lA.isInterGraph,
        lB.isInterGraph,
      ),
  );
}

function compareControlLinks(
  domain: string,
  path: string,
  a: ControlLinksProperty | undefined,
  b: ControlLinksProperty | undefined,
): FileDifference[] {
  if (!a || !b) {
    return presence(domain, joinPath(path, 'controlLinks'), !!a, !!b);
  }
  return diffKeyed(
    domain,
    key => joinPath(path, keyed('controlLink', key)),
    a.controlLinks,
    b.controlLinks,
    controlLinkKey,
    (linkPath, lA, lB) => [
      ...compareScalar(
        domain,
        joinPath(linkPath, 'isInterGraph'),
        lA.isInterGraph,
        lB.isInterGraph,
      ),
      ...compareControlLinkProperties(domain, linkPath, lA, lB),
    ],
  );
}

function compareVcpmConfig(
  domain: string,
  path: string,
  a: VcpmConfigProperty | undefined,
  b: VcpmConfigProperty | undefined,
): FileDifference[] {
  const configPath = joinPath(path, 'vcpmConfig');
  if (!a || !b) return presence(domain, configPath, !!a, !!b);
  return comparePayload(domain, configPath, a.getRawData(), b.getRawData());
}

function compareSpfProperties(
  domain: string,
  path: string,
  a: SpfProperties,
  b: SpfProperties,
): FileDifference[] {
  return [
    ...compareSubgraphConfig(domain, path, a.subgraphConfig, b.subgraphConfig),
    ...compareContainerConfig(
      domain,
      path,
      a.containerConfig,
      b.containerConfig,
    ),
    ...compareModuleList(domain, path, a.moduleList, b.moduleList),
    ...compareModuleProperties(
      domain,
      path,
      a.moduleProperties,
      b.moduleProperties,
    ),
    ...compareDataLinks(domain, path, a.dataLinks, b.dataLinks),
    ...compareControlLinks(domain, path, a.controlLinks, b.controlLinks),
    ...compareVcpmConfig(domain, path, a.vcpmConfig, b.vcpmConfig),
  ];
}

interface ControlLinkPropertyView {
  heapId: number;
  intents: readonly number[];
  propertyIds?: readonly number[];
}

/**
 * A control link's decoded properties. The parsers fail on a missing heap or
 * malformed intents property, so these two cover what the file carries.
 * Intents keep their order. propertyOrder also catches added, dropped or
 * reordered property ids.
 */
function compareControlLinkProperties(
  domain: string,
  path: string,
  a: ControlLinkPropertyView,
  b: ControlLinkPropertyView,
): FileDifference[] {
  return [
    ...compareStringLists(
      domain,
      joinPath(path, 'propertyOrder'),
      (a.propertyIds ?? []).map(v => hex(v)),
      (b.propertyIds ?? []).map(v => hex(v)),
    ),
    ...compareScalar(
      domain,
      joinPath(path, 'heapId'),
      hex(a.heapId),
      hex(b.heapId),
    ),
    ...compareStringLists(
      domain,
      joinPath(path, 'intents'),
      a.intents.map(v => hex(v)),
      b.intents.map(v => hex(v)),
    ),
  ];
}

interface RawProperty {
  propertyId: number;
  data: Uint8Array;
}

/**
 * Compare two raw property lists (id + payload) as multisets, with order.
 * Repeated ids are kept, unlike a Map.
 */
function compareRawProperties(
  domain: string,
  path: string,
  a: readonly RawProperty[],
  b: readonly RawProperty[],
): FileDifference[] {
  return diffKeyed(
    domain,
    key => joinPath(path, keyed('property', key)),
    a,
    b,
    p => hex(p.propertyId),
    (propertyPath, pA, pB) =>
      comparePayload(domain, propertyPath, pA.data, pB.data),
    joinPath(path, 'propertyOrder'),
  );
}

function compareSubgraphData(a: ParsedAcdb, b: ParsedAcdb): FileDifference[] {
  const domain = 'subgraphData';
  const chunkA = a.getChunk<SubgraphDataChunk>(
    PARSED_CHUNK_TYPES.SUBGRAPH_DATA,
  );
  const chunkB = b.getChunk<SubgraphDataChunk>(
    PARSED_CHUNK_TYPES.SUBGRAPH_DATA,
  );
  if (!chunkA || !chunkB) {
    return presence(domain, 'SUBGRAPH_DATA', !!chunkA, !!chunkB);
  }

  return diffKeyed(
    domain,
    key => keyed('subgraph', key),
    chunkA.subgraphData,
    chunkB.subgraphData,
    entry => hex(entry.subgraphId),
    (path, entryA, entryB) => [
      ...compareByteMaps(
        domain,
        joinPath(path, 'driverProperties'),
        entryA.driverProperties.properties,
        entryB.driverProperties.properties,
      ),
      ...compareSpfProperties(
        domain,
        path,
        entryA.spfProperties,
        entryB.spfProperties,
      ),
    ],
  );
}

// ── Calibration (audio, voice, driver) ──────────────────────────────────

/** Compare the cal-key-value combinations under one key combination. */
function compareValueCombos<T>(
  domain: string,
  keyPath: string,
  itemsA: readonly T[],
  itemsB: readonly T[],
  valuesOf: (item: T) => readonly number[],
  comparePair: (valuePath: string, a: T, b: T) => FileDifference[],
): FileDifference[] {
  return diffKeyed(
    domain,
    key => joinPath(keyPath, keyed('valueCombo', key)),
    itemsA,
    itemsB,
    item => hexList(valuesOf(item)),
    comparePair,
  );
}

function moduleParamList(
  entries: ReadonlyArray<{moduleInstanceId: number; paramId: number}>,
): string[] {
  return entries.map(e => `${hex(e.moduleInstanceId)}:${hex(e.paramId)}`);
}

type AudioCkvEntry = {
  offsetCalDefinition: number;
  offsetCalDataOffset: number;
  offsetDOT2: number;
};

function compareAudioCkvEntry(
  domain: string,
  valuePath: string,
  ckvA: AudioCkvEntry,
  ckvB: AudioCkvEntry,
  datapoolA: DatapoolChunk,
  datapoolB: DatapoolChunk,
  chunkA: AudioCalibrationChunk,
  chunkB: AudioCalibrationChunk,
): FileDifference[] {
  const differences: FileDifference[] = [
    // OffsetDOT2: the global persistent IIDs of this combination.
    ...comparePayload(
      domain,
      joinPath(valuePath, 'globalPersistentIids'),
      datapoolA.getDataAtOffset(ckvA.offsetDOT2),
      datapoolB.getDataAtOffset(ckvB.offsetDOT2),
    ),
  ];

  const defA = chunkA.getCalDefinitionEntry(ckvA.offsetCalDefinition);
  const defB = chunkB.getCalDefinitionEntry(ckvB.offsetCalDefinition);
  if (defA && defB) {
    differences.push(
      ...compareStringLists(
        domain,
        joinPath(valuePath, 'moduleParams'),
        moduleParamList(defA.calIdEntries),
        moduleParamList(defB.calIdEntries),
      ),
    );
  } else {
    differences.push(
      ...presence(domain, joinPath(valuePath, 'definition'), !!defA, !!defB),
    );
  }

  const dotA = chunkA.getCalDataOffsetEntry(ckvA.offsetCalDataOffset);
  const dotB = chunkB.getCalDataOffsetEntry(ckvB.offsetCalDataOffset);
  if (!dotA || !dotB) {
    differences.push(
      ...presence(domain, joinPath(valuePath, 'dataOffsets'), !!dotA, !!dotB),
    );
    return differences;
  }
  differences.push(
    ...compareParamPayloads(
      domain,
      valuePath,
      dotA.calDataOffsets,
      dotB.calDataOffsets,
      datapoolA,
      datapoolB,
    ),
  );
  return differences;
}

function compareAudioKeyEntry(
  domain: string,
  keyPath: string,
  keyA: {entry: {offsetCalLookupTable: number}; keyIds: number[]},
  keyB: {entry: {offsetCalLookupTable: number}; keyIds: number[]},
  datapoolA: DatapoolChunk,
  datapoolB: DatapoolChunk,
  chunkA: AudioCalibrationChunk,
  chunkB: AudioCalibrationChunk,
): FileDifference[] {
  const ckvLutA = chunkA.getCkvLookupTable(keyA.entry.offsetCalLookupTable);
  const ckvLutB = chunkB.getCkvLookupTable(keyB.entry.offsetCalLookupTable);
  if (!ckvLutA || !ckvLutB) {
    return presence(
      domain,
      joinPath(keyPath, 'valueCombos'),
      !!ckvLutA,
      !!ckvLutB,
    );
  }
  return compareValueCombos(
    domain,
    keyPath,
    ckvLutA.ckvLookupEntries,
    ckvLutB.ckvLookupEntries,
    e => e.calKeyValues,
    (valuePath, ckvA, ckvB) =>
      compareAudioCkvEntry(
        domain,
        valuePath,
        ckvA,
        ckvB,
        datapoolA,
        datapoolB,
        chunkA,
        chunkB,
      ),
  );
}

function compareAudioCalibration(
  a: ParsedAcdb,
  b: ParsedAcdb,
): FileDifference[] {
  const domain = 'audioCalibration';
  const chunkA = a.getChunk<AudioCalibrationChunk>(
    PARSED_CHUNK_TYPES.AUDIO_CALIBRATION_DATA,
  );
  const chunkB = b.getChunk<AudioCalibrationChunk>(
    PARSED_CHUNK_TYPES.AUDIO_CALIBRATION_DATA,
  );
  if (!chunkA || !chunkB) {
    return presence(domain, 'CALIBRATION_SUBGRAPH_LUT', !!chunkA, !!chunkB);
  }

  const [datapoolA, datapoolB] = getDatapools(a, b);
  if (!datapoolA || !datapoolB) {
    return presence(domain, 'DATAPOOL', !!datapoolA, !!datapoolB);
  }

  return diffKeyed(
    domain,
    key => keyed('subgraph', key),
    chunkA.subgraphLookupEntries,
    chunkB.subgraphLookupEntries,
    sg => hex(sg.subgraphId),
    (path, sgA, sgB) =>
      diffKeyed(
        domain,
        key => joinPath(path, keyed('keyCombo', key)),
        sgA.calKeyTableEntries.map(entry => ({
          entry,
          keyIds: chunkA.getCalKeyTable(entry.offsetCalKeyTable) ?? [],
        })),
        sgB.calKeyTableEntries.map(entry => ({
          entry,
          keyIds: chunkB.getCalKeyTable(entry.offsetCalKeyTable) ?? [],
        })),
        x => hexList(x.keyIds),
        (keyPath, keyA, keyB) =>
          compareAudioKeyEntry(
            domain,
            keyPath,
            keyA,
            keyB,
            datapoolA,
            datapoolB,
            chunkA,
            chunkB,
          ),
      ),
  );
}

type VoiceCalDataObject = {
  offsetVoiceCkvLookupTable: number;
  offsetVoiceCalDefinitionTable: number;
  offsetsInGlobalDataPool: number[];
};

type VoiceSubgraphEntry = {
  subgraphId: number;
  offsetVoiceMasterKeyTable: number;
  voiceCkvDataTables: {
    offsetVoiceCalKeyTable: number;
    calDataObjects: VoiceCalDataObject[];
  }[];
};

function compareVoiceCalObj(
  domain: string,
  valuePath: string,
  objA: VoiceCalDataObject,
  objB: VoiceCalDataObject,
  datapoolA: DatapoolChunk,
  datapoolB: DatapoolChunk,
  chunkA: VoiceCalibrationChunk,
  chunkB: VoiceCalibrationChunk,
): FileDifference[] {
  const defA = chunkA.getCalDefinitionEntry(objA.offsetVoiceCalDefinitionTable);
  const defB = chunkB.getCalDefinitionEntry(objB.offsetVoiceCalDefinitionTable);
  return [
    ...compareStringLists(
      domain,
      joinPath(valuePath, 'moduleParams'),
      moduleParamList(defA?.moduleInstanceParamPairs ?? []),
      moduleParamList(defB?.moduleInstanceParamPairs ?? []),
    ),
    ...compareParamPayloads(
      domain,
      valuePath,
      objA.offsetsInGlobalDataPool,
      objB.offsetsInGlobalDataPool,
      datapoolA,
      datapoolB,
    ),
  ];
}

function compareVoiceSubgraphEntry(
  domain: string,
  path: string,
  sgA: VoiceSubgraphEntry,
  sgB: VoiceSubgraphEntry,
  datapoolA: DatapoolChunk,
  datapoolB: DatapoolChunk,
  chunkA: VoiceCalibrationChunk,
  chunkB: VoiceCalibrationChunk,
): FileDifference[] {
  const masterKeys = (
    chunk: VoiceCalibrationChunk,
    sg: VoiceSubgraphEntry,
  ): string[] =>
    (chunk.getMasterKeyTable(sg.offsetVoiceMasterKeyTable)?.keyInfos ?? []).map(
      k => `${hex(k.voiceKeyId)}:${k.isDynamic}`,
    );
  // An object applies to every combination in its CKV LUT table.
  const calKeyValuesOf = (
    chunk: VoiceCalibrationChunk,
    obj: VoiceCalDataObject,
  ): string =>
    (
      chunk.getCkvLookupTable(obj.offsetVoiceCkvLookupTable)
        ?.voiceCkvLookupEntries ?? []
    )
      .map(entry => hexList(entry.voiceCalKeyValues))
      .join('|');

  return [
    ...compareStringLists(
      domain,
      joinPath(path, 'masterKeys'),
      masterKeys(chunkA, sgA),
      masterKeys(chunkB, sgB),
    ),
    ...diffKeyed(
      domain,
      key => joinPath(path, keyed('keyCombo', key)),
      sgA.voiceCkvDataTables.map(table => ({
        table,
        keyIds:
          chunkA.getCalKeyTable(table.offsetVoiceCalKeyTable)?.voiceKeyIds ??
          [],
      })),
      sgB.voiceCkvDataTables.map(table => ({
        table,
        keyIds:
          chunkB.getCalKeyTable(table.offsetVoiceCalKeyTable)?.voiceKeyIds ??
          [],
      })),
      x => hexList(x.keyIds),
      (keyPath, tableA, tableB) =>
        diffKeyed(
          domain,
          key => joinPath(keyPath, keyed('valueCombo', key)),
          tableA.table.calDataObjects.map(obj => ({
            obj,
            calKeyValues: calKeyValuesOf(chunkA, obj),
          })),
          tableB.table.calDataObjects.map(obj => ({
            obj,
            calKeyValues: calKeyValuesOf(chunkB, obj),
          })),
          x => x.calKeyValues,
          (valuePath, objA, objB) =>
            compareVoiceCalObj(
              domain,
              valuePath,
              objA.obj,
              objB.obj,
              datapoolA,
              datapoolB,
              chunkA,
              chunkB,
            ),
        ),
      joinPath(path, 'keyComboOrder'),
    ),
  ];
}

function compareVoiceCalibration(
  a: ParsedAcdb,
  b: ParsedAcdb,
): FileDifference[] {
  const domain = 'voiceCalibration';
  const chunkA = a.getChunk<VoiceCalibrationChunk>(
    PARSED_CHUNK_TYPES.VOICE_CALIBRATION_DATA,
  );
  const chunkB = b.getChunk<VoiceCalibrationChunk>(
    PARSED_CHUNK_TYPES.VOICE_CALIBRATION_DATA,
  );
  const hasA = !!chunkA && chunkA.subgraphCalTables.length > 0;
  const hasB = !!chunkB && chunkB.subgraphCalTables.length > 0;
  if (!hasA || !hasB || !chunkA || !chunkB) {
    return presence(domain, 'VCPM_CALDATA', hasA, hasB);
  }

  const [datapoolA, datapoolB] = getDatapools(a, b);
  if (!datapoolA || !datapoolB) {
    return presence(domain, 'DATAPOOL', !!datapoolA, !!datapoolB);
  }

  return [
    ...compareScalar(
      domain,
      'vcpmInstanceId',
      hex(chunkA.voiceModuleInstanceId),
      hex(chunkB.voiceModuleInstanceId),
    ),
    ...compareScalar(
      domain,
      'vcpmParamId',
      hex(chunkA.voiceParamId),
      hex(chunkB.voiceParamId),
    ),
    ...diffKeyed(
      domain,
      key => keyed('subgraph', key),
      chunkA.subgraphCalTables,
      chunkB.subgraphCalTables,
      sg => hex(sg.subgraphId),
      (path, sgA, sgB) =>
        compareVoiceSubgraphEntry(
          domain,
          path,
          sgA,
          sgB,
          datapoolA,
          datapoolB,
          chunkA,
          chunkB,
        ),
    ),
  ];
}

function compareDriverCkvEntry(
  domain: string,
  valuePath: string,
  ckvA: {offsetCalDefinition: number; offsetCalDataOffset: number},
  ckvB: {offsetCalDefinition: number; offsetCalDataOffset: number},
  datapoolA: DatapoolChunk,
  datapoolB: DatapoolChunk,
  chunkA: DriverCalibrationChunk,
  chunkB: DriverCalibrationChunk,
): FileDifference[] {
  const paramsOf = (
    chunk: DriverCalibrationChunk,
    ckv: typeof ckvA,
  ): string[] =>
    (
      chunk.getCalDefinitionEntry(ckv.offsetCalDefinition)?.calIdEntries ?? []
    ).map(e => hex(e.paramId));
  const offsetsOf = (
    chunk: DriverCalibrationChunk,
    ckv: typeof ckvA,
  ): number[] =>
    chunk.getCalDataOffsetEntry(ckv.offsetCalDataOffset)?.calDataOffsets ?? [];

  return [
    ...compareStringLists(
      domain,
      joinPath(valuePath, 'params'),
      paramsOf(chunkA, ckvA),
      paramsOf(chunkB, ckvB),
    ),
    ...compareParamPayloads(
      domain,
      valuePath,
      offsetsOf(chunkA, ckvA),
      offsetsOf(chunkB, ckvB),
      datapoolA,
      datapoolB,
    ),
  ];
}

function compareDriverKeyEntry(
  domain: string,
  keyPath: string,
  keyA: {entry: {offsetCalLookupTable: number}; keyIds: number[]},
  keyB: {entry: {offsetCalLookupTable: number}; keyIds: number[]},
  datapoolA: DatapoolChunk,
  datapoolB: DatapoolChunk,
  chunkA: DriverCalibrationChunk,
  chunkB: DriverCalibrationChunk,
): FileDifference[] {
  const ckvLutA = chunkA.getCkvLookupTable(keyA.entry.offsetCalLookupTable);
  const ckvLutB = chunkB.getCkvLookupTable(keyB.entry.offsetCalLookupTable);
  if (!ckvLutA || !ckvLutB) {
    return presence(
      domain,
      joinPath(keyPath, 'valueCombos'),
      !!ckvLutA,
      !!ckvLutB,
    );
  }
  return compareValueCombos(
    domain,
    keyPath,
    ckvLutA.ckvLookupEntries,
    ckvLutB.ckvLookupEntries,
    e => e.calKeyValues,
    (valuePath, ckvA, ckvB) =>
      compareDriverCkvEntry(
        domain,
        valuePath,
        ckvA,
        ckvB,
        datapoolA,
        datapoolB,
        chunkA,
        chunkB,
      ),
  );
}

function compareDriverCalibration(
  a: ParsedAcdb,
  b: ParsedAcdb,
): FileDifference[] {
  const domain = 'driverCalibration';
  const chunkA = a.getChunk<DriverCalibrationChunk>(
    PARSED_CHUNK_TYPES.DRIVER_CALIBRATION_DATA,
  );
  const chunkB = b.getChunk<DriverCalibrationChunk>(
    PARSED_CHUNK_TYPES.DRIVER_CALIBRATION_DATA,
  );
  const hasA = !!chunkA && chunkA.moduleLookupEntries.length > 0;
  const hasB = !!chunkB && chunkB.moduleLookupEntries.length > 0;
  if (!hasA || !hasB || !chunkA || !chunkB) {
    return presence(domain, 'DRIVER_CALIBRATION_LUT', hasA, hasB);
  }

  const [datapoolA, datapoolB] = getDatapools(a, b);
  if (!datapoolA || !datapoolB) {
    return presence(domain, 'DATAPOOL', !!datapoolA, !!datapoolB);
  }

  return diffKeyed(
    domain,
    key => keyed('module', key),
    chunkA.moduleLookupEntries,
    chunkB.moduleLookupEntries,
    m => hex(m.moduleDefinitionId),
    (path, moduleA, moduleB) =>
      diffKeyed(
        domain,
        key => joinPath(path, keyed('keyCombo', key)),
        moduleA.calKeyTableEntries.map(entry => ({
          entry,
          keyIds: chunkA.getCalKeyTable(entry.offsetCalKeyTable) ?? [],
        })),
        moduleB.calKeyTableEntries.map(entry => ({
          entry,
          keyIds: chunkB.getCalKeyTable(entry.offsetCalKeyTable) ?? [],
        })),
        x => hexList(x.keyIds),
        (keyPath, keyA, keyB) =>
          compareDriverKeyEntry(
            domain,
            keyPath,
            keyA,
            keyB,
            datapoolA,
            datapoolB,
            chunkA,
            chunkB,
          ),
      ),
  );
}

// ── Tag data ─────────────────────────────────────────────────────────────

function tagKey(e: {subgraphId: number; tagId: number}): string {
  return `sg=${hex(e.subgraphId)},tag=${hex(e.tagId)}`;
}

function compareTagVectorEntry(
  domain: string,
  vecPath: string,
  vecA: {offsetTagDataDEF: number; offsetTagDataDOT: number},
  vecB: {offsetTagDataDEF: number; offsetTagDataDOT: number},
  datapoolA: DatapoolChunk,
  datapoolB: DatapoolChunk,
  chunkA: TagDataChunk,
  chunkB: TagDataChunk,
): FileDifference[] {
  const idEntriesA =
    chunkA.getTagDataDefEntry(vecA.offsetTagDataDEF)?.taggedIdEntries ?? [];
  const idEntriesB =
    chunkB.getTagDataDefEntry(vecB.offsetTagDataDEF)?.taggedIdEntries ?? [];
  const offsetsA =
    chunkA.getTagDataDotEntry(vecA.offsetTagDataDOT)?.taggedDataOffsets ?? [];
  const offsetsB =
    chunkB.getTagDataDotEntry(vecB.offsetTagDataDOT)?.taggedDataOffsets ?? [];

  if (idEntriesA.length !== idEntriesB.length) {
    return [
      modified(
        domain,
        joinPath(vecPath, 'paramCount'),
        idEntriesA.length,
        idEntriesB.length,
      ),
    ];
  }

  const [idsA, idsB] = [
    moduleParamList(idEntriesA),
    moduleParamList(idEntriesB),
  ];
  return idsA.flatMap((idA, i) => {
    const paramPath = joinPath(vecPath, keyed('param', String(i)));
    return [
      ...compareScalar(domain, joinPath(paramPath, 'id'), idA, idsB[i]),
      ...comparePayload(
        domain,
        paramPath,
        datapoolA.getDataAtOffset(offsetsA[i]),
        datapoolB.getDataAtOffset(offsetsB[i]),
      ),
    ];
  });
}

function compareTagData(a: ParsedAcdb, b: ParsedAcdb): FileDifference[] {
  const domain = 'tagData';
  const chunkA = a.getChunk<TagDataChunk>(PARSED_CHUNK_TYPES.TAG_DATA);
  const chunkB = b.getChunk<TagDataChunk>(PARSED_CHUNK_TYPES.TAG_DATA);
  const hasA = !!chunkA && chunkA.tagIndexEntries.length > 0;
  const hasB = !!chunkB && chunkB.tagIndexEntries.length > 0;
  if (!hasA || !hasB || !chunkA || !chunkB) {
    return presence(domain, 'MODULE_TAG_KEY_TABLE', hasA, hasB);
  }

  const [datapoolA, datapoolB] = getDatapools(a, b);
  if (!datapoolA || !datapoolB) {
    return presence(domain, 'DATAPOOL', !!datapoolA, !!datapoolB);
  }

  return diffKeyed(
    domain,
    key => keyed('tag', key),
    chunkA.tagIndexEntries,
    chunkB.tagIndexEntries,
    tagKey,
    (path, entryA, entryB) => {
      const tableA = chunkA.getTagLutDataTable(entryA.offsetTagDataTable);
      const tableB = chunkB.getTagLutDataTable(entryB.offsetTagDataTable);
      if (!tableA || !tableB) {
        return presence(
          domain,
          joinPath(path, 'valueVectors'),
          !!tableA,
          !!tableB,
        );
      }
      return diffKeyed(
        domain,
        key => joinPath(path, keyed('valueVector', key)),
        tableA.tagKeyVectorEntries,
        tableB.tagKeyVectorEntries,
        v => hexList(v.tagKeyValues),
        (vecPath, vecA, vecB) =>
          compareTagVectorEntry(
            domain,
            vecPath,
            vecA,
            vecB,
            datapoolA,
            datapoolB,
            chunkA,
            chunkB,
          ),
      );
    },
  );
}

// ── Tagged module map ───────────────────────────────────────────────────

function compareTaggedModuleMap(
  a: ParsedAcdb,
  b: ParsedAcdb,
): FileDifference[] {
  const domain = 'taggedModuleMap';
  const chunkA = a.getChunk<TaggedModuleMapChunk>(
    PARSED_CHUNK_TYPES.TAGGED_MODULE_MAP,
  );
  const chunkB = b.getChunk<TaggedModuleMapChunk>(
    PARSED_CHUNK_TYPES.TAGGED_MODULE_MAP,
  );
  const hasA = !!chunkA && chunkA.taggedModuleEntries.length > 0;
  const hasB = !!chunkB && chunkB.taggedModuleEntries.length > 0;
  if (!hasA || !hasB || !chunkA || !chunkB) {
    return presence(domain, 'TAGGED_MODULES_LUT', hasA, hasB);
  }

  return diffKeyed(
    domain,
    key => keyed('tag', key),
    chunkA.taggedModuleEntries,
    chunkB.taggedModuleEntries,
    tagKey,
    (path, entryA, entryB) =>
      diffKeyed(
        domain,
        key => joinPath(path, keyed('module', key)),
        chunkA.getTaggedModuleDef(entryA.offsetTaggedModuleDef)
          ?.moduleInstancePairs ?? [],
        chunkB.getTaggedModuleDef(entryB.offsetTaggedModuleDef)
          ?.moduleInstancePairs ?? [],
        p => `${hex(p.moduleId)}:${hex(p.instanceId)}`,
      ),
  );
}

// ── Subgraph pair data (SCLU/SCDE/SCDO) ────────────────────────────────

type SubgraphPairEntry = SubgraphPairDataChunk['subgraphPairs'][0];
type SubgraphPairControlLink = SubgraphPairEntry['controlLinks'][0];

/**
 * The pair (src->dst) placement is directed; the link's peer order is not
 * (see controlLinkKey).
 */
function pairControlLinkKey(cl: SubgraphPairControlLink): string {
  return controlLinkKey(cl);
}

function compareSubgraphPairLinks(
  domain: string,
  path: string,
  pairA: SubgraphPairEntry,
  pairB: SubgraphPairEntry,
): FileDifference[] {
  return [
    ...diffKeyed(
      domain,
      key => joinPath(path, keyed('dataLink', key)),
      pairA.dataLinks,
      pairB.dataLinks,
      dataLinkKey,
    ),
    ...diffKeyed(
      domain,
      key => joinPath(path, keyed('controlLink', key)),
      pairA.controlLinks,
      pairB.controlLinks,
      pairControlLinkKey,
      (clPath, clA, clB) =>
        compareControlLinkProperties(domain, clPath, clA, clB),
    ),
  ];
}

function compareSubgraphPairData(
  a: ParsedAcdb,
  b: ParsedAcdb,
): FileDifference[] {
  const domain = 'subgraphPairData';
  const chunkA = a.getChunk<SubgraphPairDataChunk>(
    PARSED_CHUNK_TYPES.SUBGRAPH_PAIR_DATA,
  );
  const chunkB = b.getChunk<SubgraphPairDataChunk>(
    PARSED_CHUNK_TYPES.SUBGRAPH_PAIR_DATA,
  );
  if (!chunkA || !chunkB) {
    return presence(domain, 'SUBGRAPH_PAIR_DATA', !!chunkA, !!chunkB);
  }

  return diffKeyed(
    domain,
    key => keyed('pair', key),
    chunkA.subgraphPairs,
    chunkB.subgraphPairs,
    p => `src=${hex(p.sourceSubgraphId)},dst=${hex(p.destinationSubgraphId)}`,
    (path, pairA, pairB) =>
      compareSubgraphPairLinks(domain, path, pairA, pairB),
  );
}

// ── GKV aliases (GALS) ──────────────────────────────────────────────────

function compareGkvAliases(a: ParsedAcdb, b: ParsedAcdb): FileDifference[] {
  const domain = 'gkvAlias';
  const chunkA = a.getChunk<GkvAliasChunk>(PARSED_CHUNK_TYPES.GKV_ALIAS_DATA);
  const chunkB = b.getChunk<GkvAliasChunk>(PARSED_CHUNK_TYPES.GKV_ALIAS_DATA);
  if (!chunkA || !chunkB) {
    return presence(domain, 'GKV_ALIAS', !!chunkA, !!chunkB);
  }
  // Duplicate GKVs are reported as DATA_LOSS on upload, so each GKV has one alias.
  return diffKeyed(
    domain,
    key => keyed('alias', key),
    chunkA.entries(),
    chunkB.entries(),
    alias => alias.key,
    (path, aliasA, aliasB) => [
      ...compareScalar(
        domain,
        joinPath(path, 'usecaseId'),
        aliasA.entry.usecaseId,
        aliasB.entry.usecaseId,
      ),
      ...compareScalar(
        domain,
        joinPath(path, 'usecaseName'),
        aliasA.entry.usecaseName ?? '',
        aliasB.entry.usecaseName ?? '',
      ),
    ],
    'aliasOrder',
  );
}

// ── Raw chunk inventory ──────────────────────────────────────────────────

/**
 * Chunks that hold no offsets into other chunks and that no semantic
 * comparison above covers. Their bytes are compared exactly. Any chunk id
 * the backend does not know (e.g. PPTC) is compared the same way.
 */
const RAW_COMPARED_CHUNKS = new Set<string>([
  ACDB_RAW_CHUNK_TYPES.MODULE_MANAGER,
  ACDB_RAW_CHUNK_TYPES.BOOTUP_LOADING,
  ACDB_RAW_CHUNK_TYPES.SG_IID_MAP,
  ACDB_RAW_CHUNK_TYPES.PERSISTENT_PIDS,
]);

const KNOWN_CHUNK_IDS = new Set<string>(Object.values(ACDB_RAW_CHUNK_TYPES));

/**
 * Compare the file header and the raw chunk list: every chunk id, with
 * repeats. The parsers look chunks up by id, so a chunk no parser reads, or
 * a second copy of a chunk, is invisible to the semantic comparison; this
 * makes it visible. Chunk order is not compared: readers locate chunks by
 * id, so the order carries no meaning.
 */
function compareChunkInventory(
  infoA: AcdbFileInfo,
  infoB: AcdbFileInfo,
  bytesA: Uint8Array,
  bytesB: Uint8Array,
): FileDifference[] {
  const domain = 'file';
  const differences = [
    ...compareScalar(
      domain,
      'fileType',
      hex(infoA.fileType),
      hex(infoB.fileType),
    ),
    ...compareIdSets(
      domain,
      'chunks',
      infoA.chunks.map(c => c.type),
      infoB.chunks.map(c => c.type),
    ),
  ];

  const payload = (bytes: Uint8Array, c: AcdbFileInfo['chunks'][0]) =>
    bytes.subarray(c.offset, c.offset + c.length);
  const rawCompared = (c: AcdbFileInfo['chunks'][0]): boolean =>
    RAW_COMPARED_CHUNKS.has(c.type) || !KNOWN_CHUNK_IDS.has(c.type);
  differences.push(
    ...diffKeyed(
      domain,
      key => keyed('chunk', key),
      infoA.chunks.filter(c => rawCompared(c)),
      infoB.chunks.filter(c => rawCompared(c)),
      c => c.type,
      (path, cA, cB) =>
        comparePayload(domain, path, payload(bytesA, cA), payload(bytesB, cB)),
    ).filter(d => d.kind === 'modified'),
  );

  const headA = infoA.chunks.find(c => c.type === ACDB_RAW_CHUNK_TYPES.HEADER);
  const headB = infoB.chunks.find(c => c.type === ACDB_RAW_CHUNK_TYPES.HEADER);
  if (headA && headB) {
    differences.push(
      ...compareHeaderTrailer(
        domain,
        headerTrailer(payload(bytesA, headA)),
        headerTrailer(payload(bytesB, headB)),
      ),
    );
  }
  return differences;
}

/**
 * HEAD layout: headerVersion(4), version(4), codecCount(4), codecCount x
 * {id, major, minor}(12), modifiedDate(4), oemSize(4), oem bytes. The
 * parser stops after the oem bytes, so anything after them is returned
 * here.
 */
function headerTrailer(head: Uint8Array): Uint8Array {
  const view = new DataView(head.buffer, head.byteOffset, head.byteLength);
  const codecCount = view.getUint32(8, true);
  const oemSizeOffset = 12 + codecCount * 12 + 4;
  if (oemSizeOffset + 4 > head.length) {
    throw new Error(
      `HEAD chunk (${head.length} bytes) is too short for ${codecCount} codecs`,
    );
  }
  const oemEnd = oemSizeOffset + 4 + view.getUint32(oemSizeOffset, true);
  if (oemEnd > head.length) {
    throw new Error(
      `HEAD chunk (${head.length} bytes) ends inside the oem info (ends at ${oemEnd})`,
    );
  }
  return head.subarray(oemEnd);
}

/**
 * Bytes after the HEAD oem info. Zero padding of any length (including
 * none) on both sides is equivalent; otherwise the trailers must match
 * exactly.
 */
function compareHeaderTrailer(
  domain: string,
  a: Uint8Array,
  b: Uint8Array,
): FileDifference[] {
  const allZero = (bytes: Uint8Array) => bytes.every(byte => byte === 0);
  if (allZero(a) && allZero(b)) return [];
  return comparePayload(domain, 'headerTrailer', a, b);
}

// ── Global properties (GPRO) ─────────────────────────────────────────────

/** GPRO decoded through the datapool: property ids in file order, and payloads. */
interface DecodedGlobalProperties {
  ids: string[];
  payloads: Map<number, Uint8Array>;
}

/**
 * GPRO = NumProperties (PropertyId DatapoolOffset)+. Returns undefined when
 * the file has no GPRO chunk (the chunk inventory reports that).
 */
function decodeGlobalProperties(
  info: AcdbFileInfo,
  bytes: Uint8Array,
  parsed: ParsedAcdb,
): DecodedGlobalProperties | undefined {
  const chunk = info.chunks.find(
    c => c.type === ACDB_RAW_CHUNK_TYPES.GLOBAL_PROPERTIES,
  );
  if (!chunk) return undefined;
  const datapool = parsed.getChunk<DatapoolChunk>(PARSED_CHUNK_TYPES.DATAPOOL);
  if (!datapool) {
    throw new Error('GPRO: the file has no datapool to resolve offsets');
  }
  const view = new DataView(
    bytes.buffer,
    bytes.byteOffset + chunk.offset,
    chunk.length,
  );
  const count = view.getUint32(0, true);
  if (chunk.length !== 4 + count * 8) {
    throw new Error(
      `GPRO: ${count} properties need ${4 + count * 8} bytes, chunk has ${chunk.length}`,
    );
  }
  const decoded: DecodedGlobalProperties = {ids: [], payloads: new Map()};
  for (let i = 0; i < count; i++) {
    const id = view.getUint32(4 + i * 8, true);
    const offset = view.getUint32(8 + i * 8, true);
    const payload = datapool.getDataAtOffset(offset);
    if (!payload) {
      throw new Error(`GPRO: no datapool entry at offset ${hex(offset)}`);
    }
    decoded.ids.push(hex(id));
    decoded.payloads.set(id, payload);
  }
  return decoded;
}

/** Property ids as a multiset, then each property's datapool payload. */
function compareGlobalProperties(
  a: DecodedGlobalProperties | undefined,
  b: DecodedGlobalProperties | undefined,
): FileDifference[] {
  if (!a || !b) return [];
  const domain = 'globalProperties';
  return [
    ...compareIdSets(domain, 'propertyIds', a.ids, b.ids),
    ...compareByteMaps(domain, '', a.payloads, b.payloads),
  ];
}

// ── Hardware-accelerated params per subgraph (HASI) ─────────────────────

/**
 * HASI entries keyed by subgraph: the memory type, then the (instance,
 * param) pairs as a multiset. Order is not compared: save writes subgraphs
 * and pairs sorted.
 */
function compareHwAccelSubgraphInfo(
  a: ParsedAcdb,
  b: ParsedAcdb,
): FileDifference[] {
  const domain = 'hwAccelSubgraphInfo';
  const chunkA = a.getChunk<HwAccelSubgraphInfoChunk>(
    PARSED_CHUNK_TYPES.HW_ACCEL_SUBGRAPH_INFO,
  );
  const chunkB = b.getChunk<HwAccelSubgraphInfoChunk>(
    PARSED_CHUNK_TYPES.HW_ACCEL_SUBGRAPH_INFO,
  );
  // A missing chunk is reported by the chunk inventory.
  if (!chunkA || !chunkB) return [];

  return diffKeyed(
    domain,
    key => keyed('subgraph', key),
    chunkA.subgraphs,
    chunkB.subgraphs,
    entry => hex(entry.subgraphId),
    (path, entryA, entryB) => [
      ...compareScalar(
        domain,
        joinPath(path, 'memType'),
        entryA.memType,
        entryB.memType,
      ),
      ...diffKeyed(
        domain,
        key => joinPath(path, keyed('pair', key)),
        entryA.pairs,
        entryB.pairs,
        p => `${hex(p.instanceId)}:${hex(p.paramId)}`,
      ),
    ],
  );
}

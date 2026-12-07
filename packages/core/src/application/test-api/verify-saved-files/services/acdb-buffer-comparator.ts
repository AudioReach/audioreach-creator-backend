/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {AcdbFileOrchestrator} from '../../../file-operations/upload-file/services/acdb-file-orchestrator.js';
import type {ParsedAcdb} from '../../../file-operations/upload-file/models/parsed-acdb.js';
import {
  PARSED_CHUNK_TYPES,
  type ParsedChunkType,
} from '../../../file-operations/shared/constants/chunk-types.js';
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
import {HEAP_ID_DEFAULT} from '../../../../domain/entities/definitions/container/container-property-ids.js';
import type {SubgraphConfigProperty} from '../../../file-operations/shared/acdb-chunks/spf-properties/subgraph-config-property.js';
import type {ContainerConfigProperty} from '../../../file-operations/shared/acdb-chunks/spf-properties/container-config-property.js';
import type {ModuleListProperty} from '../../../file-operations/shared/acdb-chunks/spf-properties/module-list-property.js';
import type {ModulePortProperty} from '../../../file-operations/shared/acdb-chunks/spf-properties/module-port-property.js';
import type {DataLinksProperty} from '../../../file-operations/shared/acdb-chunks/spf-properties/data-links-property.js';
import type {ControlLinksProperty} from '../../../file-operations/shared/acdb-chunks/spf-properties/control-links-property.js';
import type {VcpmConfigProperty} from '../../../file-operations/shared/acdb-chunks/spf-properties/vcpm-config-property.js';
import type {SpfProperties} from '../../../file-operations/shared/acdb-chunks/spf-properties/spf-properties.js';
import {compareNumberArrays} from '../../../../shared/utilities/array-utils.js';
import type {Logger} from '../../../../shared/types/logger.interface.js';
import type {FileDifference} from '../dto/verify-saved-files.dto.js';
import {
  added,
  bytesToHex,
  formatFileDifference,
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
   * Informational notes about chunk types that exist in one file but are not
   * currently produced by the save pipeline (e.g. MODULE_MANAGER, BOOTUP_LOADING),
   * and about known-gap container properties. These are not differences.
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
 * map and subgraph pair data. Chunk types the save pipeline does not yet
 * serialize (MODULE_MANAGER, BOOTUP_LOADING, GKV_ALIAS) are reported as
 * notes rather than differences.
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

  const allDifferences = [
    ...compareHeader(original, saved),
    ...compareUsecaseData(original, saved),
    ...compareSubgraphData(original, saved),
    ...compareAudioCalibration(original, saved),
    ...compareVoiceCalibration(original, saved),
    ...compareDriverCalibration(original, saved),
    ...compareTagData(original, saved),
    ...compareTaggedModuleMap(original, saved),
    ...compareSubgraphPairData(original, saved),
  ];

  // Known-gap container properties move to notes: they exist in the original
  // ACDB but have no AWSP definition, so they cannot be saved.
  const knownGapNotes: string[] = [];
  const differences = allDifferences.filter(d => {
    if (isKnownGapContainerProperty(d)) {
      knownGapNotes.push(
        `${formatFileDifference('acdb', d)} — container property has no AWSP definition and cannot be saved (known gap)`,
      );
      return false;
    }
    return true;
  });

  return {
    differences,
    unsupportedDomainNotes: [
      ...collectUnsupportedDomainNotes(original, saved),
      ...knownGapNotes,
    ],
  };
}

// ── Generic helpers ─────────────────────────────────────────────────────────

/**
 * Match two collections by a natural key, independent of order or index
 * alignment. Presence-only differences are reported separately from paired
 * elements so callers can recurse into pairs for deeper comparison.
 */
function diffByKey<T>(
  itemsA: readonly T[],
  itemsB: readonly T[],
  keyOf: (item: T) => string,
): {onlyInA: T[]; onlyInB: T[]; pairs: Array<[T, T]>} {
  const mapB = new Map(itemsB.map(item => [keyOf(item), item] as const));
  const matchedBKeys = new Set<string>();
  const onlyInA: T[] = [];
  const pairs: Array<[T, T]> = [];

  for (const itemA of itemsA) {
    const key = keyOf(itemA);
    const itemB = mapB.get(key);
    if (itemB === undefined) {
      onlyInA.push(itemA);
    } else {
      pairs.push([itemA, itemB]);
      matchedBKeys.add(key);
    }
  }

  const onlyInB = itemsB.filter(itemB => !matchedBKeys.has(keyOf(itemB)));
  return {onlyInA, onlyInB, pairs};
}

/**
 * Diff two keyed collections: `removed` for items only in the original,
 * `added` for items only in the saved file, and `comparePair` for the rest.
 * The key is used both for matching and as the path key.
 */
function diffKeyed<T>(
  domain: string,
  path: (key: string) => string,
  itemsA: readonly T[],
  itemsB: readonly T[],
  keyOf: (item: T) => string,
  comparePair: (pathOfPair: string, a: T, b: T) => FileDifference[] = () => [],
): FileDifference[] {
  const diff = diffByKey(itemsA, itemsB, keyOf);
  return [
    ...diff.onlyInA.map(item => removed(domain, path(keyOf(item)))),
    ...diff.onlyInB.map(item => added(domain, path(keyOf(item)))),
    ...diff.pairs.flatMap(([a, b]) => comparePair(path(keyOf(a)), a, b)),
  ];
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

function compareSortedIds(
  domain: string,
  path: string,
  a: readonly number[],
  b: readonly number[],
): FileDifference[] {
  const sortedA = [...a].sort((x, y) => x - y);
  const sortedB = [...b].sort((x, y) => x - y);
  return compareNumberArrays(sortedA, sortedB) === 0
    ? []
    : [
        modified(
          domain,
          path,
          sortedA.map(id => hex(id)),
          sortedB.map(id => hex(id)),
        ),
      ];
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

  // NOTE: keyed by (keyIds, valueIds); if the original file legitimately
  // contains duplicate key-value combinations (allowed by the format, see
  // usecase-data-chunk-builder.ts), only one such entry per key is compared.
  return diffKeyed(
    domain,
    key => keyed('usecase', key),
    chunkA.usecases,
    chunkB.usecases,
    uc =>
      `keys=${hexList(uc.keyValuePairList.keyList)},values=${hexList(uc.keyValuePairList.valueList)}`,
    (path, ucA, ucB) => {
      const pairs = (uc: typeof ucA): string[] =>
        uc.sgPairList
          .map(p => `${hex(p.source)}:${hex(p.destination)}`)
          .sort((x, y) => x.localeCompare(y));
      return [
        ...compareSortedIds(
          domain,
          joinPath(path, 'sgList'),
          ucA.sgList,
          ucB.sgList,
        ),
        ...compareStringLists(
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
      compareByteMaps(
        domain,
        configPath,
        new Map(cA.properties.map(p => [p.propertyId, p.data])),
        new Map(cB.properties.map(p => [p.propertyId, p.data])),
      ),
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
  return `${hex(l.peer1InstanceId)}:${hex(l.peer1PortId)}<->${hex(l.peer2InstanceId)}:${hex(l.peer2PortId)}`;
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
      ...compareScalar(
        domain,
        joinPath(linkPath, 'heapId'),
        lA.heapId,
        lB.heapId,
      ),
      ...compareSortedIds(
        domain,
        joinPath(linkPath, 'intents'),
        lA.intents,
        lB.intents,
      ),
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

function compareAudioCkvEntry(
  domain: string,
  valuePath: string,
  ckvA: {offsetCalDefinition: number; offsetCalDataOffset: number},
  ckvB: {offsetCalDefinition: number; offsetCalDataOffset: number},
  datapoolA: DatapoolChunk,
  datapoolB: DatapoolChunk,
  chunkA: AudioCalibrationChunk,
  chunkB: AudioCalibrationChunk,
): FileDifference[] {
  const differences: FileDifference[] = [];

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
  const calKeyValuesOf = (
    chunk: VoiceCalibrationChunk,
    obj: VoiceCalDataObject,
  ): number[] =>
    chunk.getCkvLookupTable(obj.offsetVoiceCkvLookupTable)
      ?.voiceCkvLookupEntries[0]?.voiceCalKeyValues ?? [];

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
        compareValueCombos(
          domain,
          keyPath,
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

  return diffKeyed(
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
  );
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

/** Control links are undirected: order the peers so either direction matches. */
function undirectedControlLinkKey(cl: SubgraphPairControlLink): string {
  const x = `${hex(cl.peer1InstanceId)}:${hex(cl.peer1PortId)}`;
  const y = `${hex(cl.peer2InstanceId)}:${hex(cl.peer2PortId)}`;
  return x < y ? `${x}<->${y}` : `${y}<->${x}`;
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
      undirectedControlLinkKey,
      (clPath, clA, clB) => [
        ...compareScalar(
          domain,
          joinPath(clPath, 'heapId'),
          clA.heapId ?? HEAP_ID_DEFAULT,
          clB.heapId ?? HEAP_ID_DEFAULT,
        ),
        ...compareSortedIds(
          domain,
          joinPath(clPath, 'intents'),
          clA.intents ?? [],
          clB.intents ?? [],
        ),
      ],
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

// ── Known-gap container properties ─────────────────────────────────────────

/**
 * Container property IDs that exist in the original ACDB but have no
 * corresponding AWSP definition. The upload pipeline cannot persist them
 * (no system ID to map to), so the saved file omits them. These differences
 * are expected and are reported as notes.
 *
 * 0x08001174 — heapId property (not in workspaceFileXml.awsp definitions)
 * 0x0800124D — heapId property variant (not in workspaceFileXml.awsp definitions)
 */
const KNOWN_GAP_CONTAINER_PROPERTY_SEGMENTS = [
  0x08_00_11_74, 0x08_00_12_4d,
].map(id => keyed('property', hex(id)));

function isKnownGapContainerProperty(d: FileDifference): boolean {
  if (d.domain !== 'subgraphData') return false;
  if (!d.path.includes('.containerConfig.container[')) return false;
  return KNOWN_GAP_CONTAINER_PROPERTY_SEGMENTS.some(segment =>
    d.path.endsWith(`.${segment}`),
  );
}

// ── Known gaps (chunk types the save pipeline doesn't serialize) ────

const UNSUPPORTED_SAVE_DOMAINS: Array<{
  parsedType: ParsedChunkType;
  label: string;
}> = [
  {
    parsedType: PARSED_CHUNK_TYPES.MODULE_MANAGER,
    label: 'MODULE_MANAGER (MODM)',
  },
  {
    parsedType: PARSED_CHUNK_TYPES.BOOTUP_LOADING,
    label: 'BOOTUP_LOADING (BTUP)',
  },
  {
    parsedType: PARSED_CHUNK_TYPES.GKV_ALIAS_DATA,
    label: 'GKV_ALIAS_DATA (GALS)',
  },
];

/**
 * NOTE: MODULE_TAG_KEYIDS_TABLE (MTKL) is intentionally not checked here — it
 * has no registered upload-side parser at all (see chunk-metadata-registry.ts),
 * so it never appears in a ParsedAcdb regardless of which file is parsed.
 */
function collectUnsupportedDomainNotes(a: ParsedAcdb, b: ParsedAcdb): string[] {
  const notes: string[] = [];
  for (const {parsedType, label} of UNSUPPORTED_SAVE_DOMAINS) {
    const hasA = a.hasChunk(parsedType);
    const hasB = b.hasChunk(parsedType);
    if (hasA !== hasB) {
      notes.push(
        `${label} present in ${hasA ? 'original' : 'saved'} file only — ` +
          'the save pipeline does not currently serialize this chunk type, ' +
          'so this is a known gap, not a regression.',
      );
    }
  }
  return notes;
}

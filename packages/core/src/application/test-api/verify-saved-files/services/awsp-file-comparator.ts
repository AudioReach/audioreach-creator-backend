/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {AwspParser} from '../../../file-operations/upload-file/services/awsp-parser.js';
import {
  DEFINITION_BLOCK_NAMES,
  FILE_NAMES,
  FILE_EXTENSIONS,
} from '../../../file-operations/shared/constants/definition-block-names.js';
import type {FileSystemPort} from '../../../ports/file-system/file-system.port.js';
import type {PathRef} from '../../../file-operations/shared/utils/file-ref.js';
import type {
  JsonValue,
  JsonObject,
} from '../../../../shared/types/json-types.js';
import type {FileDifference} from '../dto/verify-saved-files.dto.js';
import {added, keyed, modified, removed} from './file-difference.js';

/**
 * Result of comparing two AWSP files at the raw JSON level.
 */
export interface AwspComparisonResult {
  /** Every difference found across definitions.json and configuration.json. */
  differences: FileDifference[];
  /**
   * Informational notes about known gaps (e.g. AwspFileSerializer.serialize()
   * currently emitting empty JSON files). These are not differences.
   */
  unsupportedDomainNotes: string[];
}

/**
 * Compare an original AWSP file with a saved one by diffing the raw JSON
 * content of definitions.json and configuration.json inside each ZIP payload.
 *
 * Deliberately does NOT go through {@link AwspParser.parseDefinitions} or
 * `Configuration.fromJSON()` — those run the data through zod schemas that
 * can silently coerce types, apply defaults, or drop unrecognized fields,
 * which would hide a real save regression. Only
 * {@link AwspParser.parseEnvelope} is reused (pure binary-envelope unwrapping,
 * no data validation) to get at the ZIP payload; everything after that is
 * read as plain JSON and diffed structurally.
 *
 * Array blocks (keys, tags, spfProperties, driverProperties, spfModules,
 * driverModules, vcpmModules, processors, containerTypes) are
 * matched by their `id` field rather than array index, since ordering is not
 * guaranteed to match between the original and saved file.
 */
export async function compareAwspFiles(
  fileSystem: FileSystemPort,
  originalAwspRef: PathRef,
  savedAwspRef: PathRef,
): Promise<AwspComparisonResult> {
  const parser = new AwspParser();

  const [originalUnzipDir, savedUnzipDir] = await Promise.all([
    unzipAwspToTempFolder(fileSystem, parser, originalAwspRef, 'original'),
    unzipAwspToTempFolder(fileSystem, parser, savedAwspRef, 'saved'),
  ]);

  try {
    const [
      originalDefinitions,
      savedDefinitions,
      originalConfiguration,
      savedConfiguration,
    ] = await Promise.all([
      readJsonFile(
        fileSystem,
        fileSystem.joinPath(originalUnzipDir, FILE_NAMES.DEFINITIONS_JSON),
      ),
      readJsonFile(
        fileSystem,
        fileSystem.joinPath(savedUnzipDir, FILE_NAMES.DEFINITIONS_JSON),
      ),
      readJsonFile(
        fileSystem,
        fileSystem.joinPath(originalUnzipDir, FILE_NAMES.CONFIGURATION_JSON),
      ),
      readJsonFile(
        fileSystem,
        fileSystem.joinPath(savedUnzipDir, FILE_NAMES.CONFIGURATION_JSON),
      ),
    ]);

    const results = await Promise.all([
      ...Object.values(DEFINITION_BLOCK_NAMES).map(blockName =>
        Promise.resolve(
          compareDefinitionBlock(
            blockName,
            originalDefinitions,
            savedDefinitions,
          ),
        ),
      ),
      Promise.resolve(
        compareConfiguration(originalConfiguration, savedConfiguration),
      ),
    ]);
    const differences: FileDifference[] = results.flat();

    const unsupportedDomainNotes: string[] = [];
    if (
      Object.keys(savedDefinitions).length === 0 &&
      Object.keys(originalDefinitions).length > 0
    ) {
      unsupportedDomainNotes.push(
        'AWSP definitions.json is empty in the saved file — the save ' +
          'pipeline does not currently serialize AWSP definitions (known gap, not a regression).',
      );
    }
    if (
      Object.keys(savedConfiguration).length === 0 &&
      Object.keys(originalConfiguration).length > 0
    ) {
      unsupportedDomainNotes.push(
        'AWSP configuration.json is empty in the saved file — the save ' +
          'pipeline does not currently serialize AWSP configuration (known gap, not a regression).',
      );
    }

    return {
      differences,
      unsupportedDomainNotes,
    };
  } finally {
    fileSystem.deleteDirectory(originalUnzipDir);
    fileSystem.deleteDirectory(savedUnzipDir);
  }
}

function compareDefinitionBlock(
  blockName: string,
  originalDefinitions: JsonObject,
  savedDefinitions: JsonObject,
): FileDifference[] {
  const differences: FileDifference[] = [];
  diffJsonArray(
    `awsp:${blockName}`,
    blockName,
    asArray(originalDefinitions[blockName]),
    asArray(savedDefinitions[blockName]),
    differences,
  );
  return differences;
}

function compareConfiguration(
  originalConfiguration: JsonObject,
  savedConfiguration: JsonObject,
): FileDifference[] {
  const differences: FileDifference[] = [];
  diffJsonObject(
    'awsp:configuration',
    'configuration',
    originalConfiguration,
    savedConfiguration,
    differences,
  );
  return differences;
}

async function unzipAwspToTempFolder(
  fileSystem: FileSystemPort,
  parser: AwspParser,
  awspRef: PathRef,
  label: 'original' | 'saved',
): Promise<string> {
  const bytes = await fileSystem.readAll(awspRef);
  const {zipData} = parser.parseEnvelope(bytes);

  const fileDir = fileSystem.dirname(awspRef.uri);
  const fileName = fileSystem.basename(awspRef.uri, FILE_EXTENSIONS.AWSP);
  const folderName = `${fileName}_cmp_${label}_${Date.now()}`;
  const folderPath = fileSystem.joinPath(fileDir, folderName);

  await fileSystem.unzipBuffer(zipData, folderPath);
  return folderPath;
}

async function readJsonFile(
  fileSystem: FileSystemPort,
  filePath: string,
): Promise<JsonObject> {
  const exists = await fileSystem.exists(filePath);
  if (!exists) return {};

  const ref: PathRef = {kind: 'path', name: filePath, uri: filePath};
  const bytes = await fileSystem.readAll(ref);
  const text = new TextDecoder('utf8').decode(bytes);

  let parsed: JsonValue;
  try {
    parsed = JSON.parse(text) as JsonValue;
  } catch {
    return {};
  }

  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return {};
  }
  return parsed as JsonObject;
}

function asArray(value: JsonValue | undefined): JsonValue[] {
  return Array.isArray(value) ? value : [];
}

function isPlainObject(value: JsonValue): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function deepEqualJson(a: JsonValue, b: JsonValue): boolean {
  if (a === b) return true;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b)) return false;
    if (a.length !== b.length) return false;
    return a.every((value, i) => deepEqualJson(value, b[i]));
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const keysA = Object.keys(a);
    const keysB = Object.keys(b);
    if (keysA.length !== keysB.length) return false;
    return keysA.every(key => key in b && deepEqualJson(a[key], b[key]));
  }
  return false;
}

function diffJsonValue(
  domain: string,
  path: string,
  a: JsonValue,
  b: JsonValue,
  differences: FileDifference[],
): void {
  if (deepEqualJson(a, b)) return;

  if (Array.isArray(a) && Array.isArray(b)) {
    diffJsonArray(domain, path, a, b, differences);
    return;
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    diffJsonObject(domain, path, a, b, differences);
    return;
  }

  differences.push(modified(domain, path, a, b));
}

function diffJsonObject(
  domain: string,
  path: string,
  a: JsonObject,
  b: JsonObject,
  differences: FileDifference[],
): void {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const key of keys) {
    const childPath = `${path}.${key}`;
    if (!(key in a)) {
      differences.push(added(domain, childPath, b[key]));
    } else if (key in b) {
      diffJsonValue(domain, childPath, a[key], b[key], differences);
    } else {
      differences.push(removed(domain, childPath, a[key]));
    }
  }
}

function isKeyedEntity(v: JsonValue): v is JsonObject {
  return isPlainObject(v) && 'id' in v;
}

const HEX_ID = /^0x[\da-f]+$/i;

/** The entity's `id`, with hex ids in lowercase so paths are canonical. */
function entityId(entity: JsonObject): string {
  const id = entity['id'];
  if (typeof id !== 'string') return JSON.stringify(id);
  return HEX_ID.test(id) ? id.toLowerCase() : id;
}

function diffIndexedArray(
  domain: string,
  path: string,
  a: JsonValue[],
  b: JsonValue[],
  differences: FileDifference[],
): void {
  const len = Math.max(a.length, b.length);
  for (let i = 0; i < len; i++) {
    const itemPath = keyed(path, String(i));
    if (i >= a.length) {
      differences.push(added(domain, itemPath, b[i]));
    } else if (i >= b.length) {
      differences.push(removed(domain, itemPath, a[i]));
    } else {
      diffJsonValue(domain, itemPath, a[i], b[i], differences);
    }
  }
}

/**
 * Diff two JSON arrays. When every element on both sides is an object with
 * an `id` field, elements are matched by `id` (order-independent) — matching
 * the natural key every AWSP definition block schema uses (see
 * `*.schema.ts` files under shared/awsp-serializers/v1/definitions/).
 * Otherwise falls back to index-based comparison.
 */
function diffJsonArray(
  domain: string,
  path: string,
  a: JsonValue[],
  b: JsonValue[],
  differences: FileDifference[],
): void {
  const byId =
    a.length > 0 &&
    b.length > 0 &&
    a.every(v => isKeyedEntity(v)) &&
    b.every(v => isKeyedEntity(v));

  if (!byId) {
    diffIndexedArray(domain, path, a, b, differences);
    return;
  }

  const itemPath = (key: string): string => keyed(path, `id=${key}`);
  const mapB = new Map(b.map(el => [entityId(el as JsonObject), el]));
  const matchedKeys = new Set<string>();

  for (const elA of a) {
    const key = entityId(elA as JsonObject);
    const elB = mapB.get(key);
    if (elB === undefined) {
      differences.push(removed(domain, itemPath(key), elA));
      continue;
    }
    matchedKeys.add(key);
    diffJsonValue(domain, itemPath(key), elA, elB, differences);
  }

  for (const elB of b) {
    const key = entityId(elB as JsonObject);
    if (!matchedKeys.has(key)) {
      differences.push(added(domain, itemPath(key), elB));
    }
  }
}

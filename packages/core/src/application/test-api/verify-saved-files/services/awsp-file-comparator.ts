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
  /** Every difference: envelope header, zip entry list and every entry. */
  differences: FileDifference[];
  /**
   * Always empty: every gap is reported as a difference, so a test must
   * name it in its expected differences to pass.
   */
  unsupportedDomainNotes: string[];
}

/**
 * Compare an original AWSP file with a saved one: the envelope header JSON,
 * the list of zip entries, and the content of every entry (JSON entries
 * structurally, other entries byte for byte).
 *
 * Deliberately does NOT go through {@link AwspParser.parseDefinitions} or
 * `Configuration.fromJSON()` — those run the data through zod schemas that
 * can silently coerce types, apply defaults, or drop unrecognized fields,
 * which would hide a real save regression. Only
 * {@link AwspParser.parseEnvelope} is reused (binary-envelope unwrapping;
 * its raw header JSON is compared, not the schema-parsed one); everything
 * after that is read as plain JSON and diffed structurally.
 *
 * Arrays whose elements all have an `id` are matched by `id` as a multiset
 * (repeated ids count), with one `order` difference when the shared ids
 * appear in another order; ids are compared exactly as written. Other
 * arrays are compared by index. `JSON.parse` keeps the last of repeated
 * object keys and rounds integers above 2^53; the save serializer produces
 * neither.
 */
export async function compareAwspFiles(
  fileSystem: FileSystemPort,
  originalAwspRef: PathRef,
  savedAwspRef: PathRef,
): Promise<AwspComparisonResult> {
  const parser = new AwspParser();
  const [original, saved] = await Promise.all([
    unzipAwspToTempFolder(fileSystem, parser, originalAwspRef, 'original'),
    unzipAwspToTempFolder(fileSystem, parser, savedAwspRef, 'saved'),
  ]);

  try {
    const differences: FileDifference[] = [];
    diffJsonValue(
      'awsp:header',
      'header',
      original.rawHeader as JsonValue,
      saved.rawHeader as JsonValue,
      differences,
    );

    if (!bytesEqual(original.trailing, saved.trailing)) {
      differences.push(
        modified(
          'awsp:envelope',
          'trailingBytes',
          original.trailing.length,
          saved.trailing.length,
        ),
      );
    }
    const namesA = new Set(original.entryNames);
    const namesB = new Set(saved.entryNames);
    for (const name of namesA) {
      if (!namesB.has(name))
        differences.push(removed('awsp:entries', keyed('entry', name)));
    }
    for (const name of namesB) {
      if (!namesA.has(name))
        differences.push(added('awsp:entries', keyed('entry', name)));
    }
    const shared = original.entryNames.filter(name => namesB.has(name));
    for (const name of shared) {
      differences.push(
        ...(await compareEntry(fileSystem, name, original.dir, saved.dir)),
      );
    }
    return {differences, unsupportedDomainNotes: []};
  } finally {
    fileSystem.deleteDirectory(original.dir);
    fileSystem.deleteDirectory(saved.dir);
  }
}

/** Domain and root path for an entry: `definitions.json` -> `awsp:definitions`. */
async function compareEntry(
  fileSystem: FileSystemPort,
  name: string,
  dirA: string,
  dirB: string,
): Promise<FileDifference[]> {
  const differences: FileDifference[] = [];
  const pathA = fileSystem.joinPath(dirA, name);
  const pathB = fileSystem.joinPath(dirB, name);
  if (!name.endsWith('.json')) {
    const [a, b] = await Promise.all([
      readBytes(fileSystem, pathA),
      readBytes(fileSystem, pathB),
    ]);
    if (!bytesEqual(a, b)) {
      differences.push(
        modified('awsp:entries', keyed('entry', name), a.length, b.length),
      );
    }
    return differences;
  }
  const [a, b] = await Promise.all([
    readJsonFile(fileSystem, pathA),
    readJsonFile(fileSystem, pathB),
  ]);
  const root = name.slice(0, -'.json'.length);
  if (
    name === FILE_NAMES.DEFINITIONS_JSON &&
    isPlainObject(a) &&
    isPlainObject(b)
  ) {
    // One domain per definition block (`awsp:keys`, `awsp:tags`, ...), as before.
    const blocks = new Set([
      ...Object.values(DEFINITION_BLOCK_NAMES),
      ...Object.keys(a),
      ...Object.keys(b),
    ]);
    for (const block of blocks) {
      diffJsonValue(
        `awsp:${block}`,
        block,
        a[block] ?? null,
        b[block] ?? null,
        differences,
      );
    }
    return differences;
  }
  diffJsonValue(`awsp:${root}`, root, a, b, differences);
  return differences;
}

async function unzipAwspToTempFolder(
  fileSystem: FileSystemPort,
  parser: AwspParser,
  awspRef: PathRef,
  label: 'original' | 'saved',
): Promise<{
  dir: string;
  rawHeader: unknown;
  entryNames: string[];
  trailing: Uint8Array;
}> {
  const bytes = await fileSystem.readAll(awspRef);
  const {zipData, rawHeader} = parser.parseEnvelope(bytes);
  // parseEnvelope returns the zip as a view of `bytes`; anything after it
  // is ignored on open, so it must be compared here.
  const zipEnd = zipData.byteOffset - bytes.byteOffset + zipData.byteLength;
  const trailing = bytes.subarray(zipEnd);

  const fileDir = fileSystem.dirname(awspRef.uri);
  const fileName = fileSystem.basename(awspRef.uri, FILE_EXTENSIONS.AWSP);
  const folderName = `${fileName}_cmp_${label}_${Date.now()}`;
  const folderPath = fileSystem.joinPath(fileDir, folderName);

  await fileSystem.unzipBuffer(zipData, folderPath);
  return {
    dir: folderPath,
    rawHeader,
    entryNames: listZipEntryNames(zipData),
    trailing,
  };
}

const ZIP_EOCD_SIGNATURE = 0x06_05_4b_50;
const ZIP_CENTRAL_SIGNATURE = 0x02_01_4b_50;
const ZIP_EOCD_MIN_SIZE = 22;
const ZIP_CENTRAL_HEADER_SIZE = 46;

/**
 * File names in a zip's central directory, in stored order (directories
 * excluded). FileSystemPort cannot list a folder, and the parsers only open
 * the entries they know, so this is how an entry they ignore is noticed.
 */
function listZipEntryNames(zip: Uint8Array): string[] {
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  let eocd = zip.length - ZIP_EOCD_MIN_SIZE;
  while (eocd >= 0 && view.getUint32(eocd, true) !== ZIP_EOCD_SIGNATURE) eocd--;
  if (eocd < 0) throw new Error('AWSP zip: end of central directory not found');
  const count = view.getUint16(eocd + 10, true);
  let pos = view.getUint32(eocd + 16, true);
  const decoder = new TextDecoder('utf8');
  const names: string[] = [];
  for (let i = 0; i < count; i++) {
    if (view.getUint32(pos, true) !== ZIP_CENTRAL_SIGNATURE) {
      throw new Error(`AWSP zip: bad central directory entry ${i}`);
    }
    const nameLength = view.getUint16(pos + 28, true);
    const extraLength = view.getUint16(pos + 30, true);
    const commentLength = view.getUint16(pos + 32, true);
    const start = pos + ZIP_CENTRAL_HEADER_SIZE;
    const name = decoder.decode(zip.subarray(start, start + nameLength));
    if (!name.endsWith('/')) names.push(name);
    pos = start + nameLength + extraLength + commentLength;
  }
  return names;
}

async function readBytes(
  fileSystem: FileSystemPort,
  filePath: string,
): Promise<Uint8Array> {
  return fileSystem.readAll({kind: 'path', name: filePath, uri: filePath});
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((byte, i) => byte === b[i]);
}

/** Parse a JSON entry. Malformed JSON throws: it must never compare as `{}`. */
async function readJsonFile(
  fileSystem: FileSystemPort,
  filePath: string,
): Promise<JsonValue> {
  const text = new TextDecoder('utf8').decode(
    await readBytes(fileSystem, filePath),
  );
  try {
    return JSON.parse(text) as JsonValue;
  } catch (error) {
    throw new Error(
      `AWSP entry ${filePath} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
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

/** The entity's `id`, exactly as written (no case or format folding). */
function entityId(entity: JsonObject): string {
  const id = entity['id'];
  return typeof id === 'string' ? id : JSON.stringify(id);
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
 * an `id` field, elements are matched by `id` as a multiset (repeated ids
 * count), plus one `order` difference when the shared ids appear in another
 * order — `id` is the natural key every AWSP definition block schema uses
 * (see `*.schema.ts` under shared/awsp-serializers/v1/definitions/).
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

  const groupsA = groupById(a);
  const groupsB = groupById(b);
  for (const [key, itemsA] of groupsA) {
    diffIdGroup(
      domain,
      keyed(path, `id=${key}`),
      itemsA,
      groupsB.get(key) ?? [],
      differences,
    );
  }
  for (const [key, itemsB] of groupsB) {
    if (!groupsA.has(key))
      diffIdGroup(domain, keyed(path, `id=${key}`), [], itemsB, differences);
  }

  const orderA = [...a]
    .map(el => entityId(el as JsonObject))
    .filter(k => groupsB.has(k));
  const orderB = [...b]
    .map(el => entityId(el as JsonObject))
    .filter(k => groupsA.has(k));
  if (orderA.join('|') !== orderB.join('|')) {
    differences.push(modified(domain, `${path}.order`, orderA, orderB));
  }
}

function groupById(items: JsonValue[]): Map<string, JsonValue[]> {
  const groups = new Map<string, JsonValue[]>();
  for (const item of items) {
    const key = entityId(item as JsonObject);
    groups.set(key, [...(groups.get(key) ?? []), item]);
  }
  return groups;
}

/**
 * Diff the elements sharing one id: equal elements pair off first, the rest
 * pair by position and the surplus on either side is removed/added.
 */
function diffIdGroup(
  domain: string,
  itemPath: string,
  itemsA: JsonValue[],
  itemsB: JsonValue[],
  differences: FileDifference[],
): void {
  const unpairedB = [...itemsB];
  const unpairedA = itemsA.filter(elA => {
    const same = unpairedB.findIndex(elB => deepEqualJson(elA, elB));
    if (same === -1) return true;
    unpairedB.splice(same, 1);
    return false;
  });
  for (const [i, elA] of unpairedA.entries()) {
    if (i < unpairedB.length)
      diffJsonValue(domain, itemPath, elA, unpairedB[i], differences);
    else differences.push(removed(domain, itemPath, elA));
  }
  for (const elB of unpairedB.slice(unpairedA.length)) {
    differences.push(added(domain, itemPath, elB));
  }
}

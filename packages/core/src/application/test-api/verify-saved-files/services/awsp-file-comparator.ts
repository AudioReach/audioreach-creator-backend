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
import {added, hex, keyed, modified, removed} from './file-difference.js';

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
 * ui-metadata arrays whose order the database does not store (payloadMap,
 * usecases, modules, data links, cal views, subsystem children, switch
 * links) are matched by natural key with no order check. Other arrays whose
 * elements all have an `id` are matched by `id` as a multiset (repeated ids
 * count), with one `order` difference when the shared ids appear in another
 * order; ids are compared exactly as written. Other arrays are compared by
 * index. `JSON.parse` keeps the last of repeated object keys and rounds
 * integers above 2^53; the save serializer produces neither.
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

/** A field's value as key text: strings as written, anything else as JSON. */
function fieldText(entity: JsonObject, field: string): string {
  const value = entity[field];
  if (typeof value === 'string') return value;
  return JSON.stringify(value) ?? '-';
}

/** The entity's `id`, exactly as written (no case or format folding). */
function entityId(entity: JsonObject): string {
  return fieldText(entity, 'id');
}

const HEX_TOKEN_PATTERN = /0x[0-9a-f]+/gi;

/**
 * A key-value string as a format-independent key: the hex (key, value) pairs
 * as numbers, sorted. `[0xK: 0xV] [0xK: 0xV]` and `[0xK, 0xV, 0xK, 0xV]`
 * give the same key, so a format change shows as a `keyValue` difference on
 * the matched element and not as one element removed and another added.
 */
function keyValueKey(entity: JsonObject, field: string): string {
  const text = entity[field];
  if (typeof text !== 'string') return JSON.stringify(text) ?? '-';
  const tokens = (text.match(HEX_TOKEN_PATTERN) ?? []).map(t =>
    Number.parseInt(t, 16),
  );
  const pairs: string[] = [];
  for (let i = 0; i + 1 < tokens.length; i += 2) {
    pairs.push(`${hex(tokens[i])}=${hex(tokens[i + 1])}`);
  }
  if (tokens.length % 2 === 1) pairs.push(`${hex(tokens.at(-1) ?? 0)}=?`);
  return pairs.toSorted((x, y) => x.localeCompare(y)).join(',');
}

function tupleKey(fields: readonly string[]): (entity: JsonObject) => string {
  return entity => fields.map(field => fieldText(entity, field)).join(',');
}

/** How one array's elements are matched between the two files. */
interface ArrayMatchRule {
  /** Key label used in difference paths: `path[label=key]`. */
  label: string;
  keyOf: (entity: JsonObject) => string;
  /** Report one `order` difference when shared keys appear in another order. */
  ordered: boolean;
}

const LINK_FIELDS = [
  'sourceId',
  'sourcePortId',
  'destinationId',
  'destinationPortId',
] as const;
const META_LINK_FIELDS = [
  'sourceId',
  'sourcePortId',
  'sourceType',
  'destinationId',
  'destinationPortId',
  'destinationType',
] as const;

const linkRule: ArrayMatchRule = {
  label: 'link',
  keyOf: tupleKey(LINK_FIELDS),
  ordered: false,
};
const metaLinkRule: ArrayMatchRule = {
  label: 'link',
  keyOf: tupleKey(META_LINK_FIELDS),
  ordered: false,
};
const instanceRule: ArrayMatchRule = {
  label: 'instanceId',
  keyOf: entity => fieldText(entity, 'instanceId'),
  ordered: false,
};

/**
 * ui-metadata arrays whose order the database does not store, keyed by
 * their path with the `[...]` element keys removed. Their elements are
 * matched by a natural key and their order is not compared. Ids stay
 * exact as written, so a hex/number format change still shows.
 */
const UNORDERED_ARRAY_RULES: ReadonlyMap<string, ArrayMatchRule> = new Map([
  // Written in first-use order over the modules, whose order is not stored.
  ['ui-metadata.payloadMap', {label: 'id', keyOf: entityId, ordered: false}],
  [
    'ui-metadata.usecases',
    {
      label: 'keyValue',
      keyOf: entity => keyValueKey(entity, 'keyValue'),
      ordered: false,
    },
  ],
  ['ui-metadata.modules', instanceRule],
  [
    'ui-metadata.modules.calViewUiPersistences',
    {
      label: 'calKeyValue',
      keyOf: entity => keyValueKey(entity, 'calKeyValue'),
      ordered: false,
    },
  ],
  ['ui-metadata.dataLinks', linkRule],
  [
    'ui-metadata.subsystems.children',
    {
      label: 'child',
      keyOf: tupleKey(['type', 'id']),
      ordered: false,
    },
  ],
  ['ui-metadata.switches.modules', instanceRule],
  ['ui-metadata.switches.dataLinks', linkRule],
  ['ui-metadata.switches.controlLinks', linkRule],
  ['ui-metadata.switches.dataLinks.metaLinks', metaLinkRule],
  ['ui-metadata.switches.controlLinks.metaLinks', metaLinkRule],
]);

const ID_RULE: ArrayMatchRule = {label: 'id', keyOf: entityId, ordered: true};

/** A path without its `[...]` element keys (keys may hold brackets). */
function pathShape(path: string): string {
  let depth = 0;
  let shape = '';
  for (const char of path) {
    if (char === '[') depth++;
    else if (char === ']') depth = Math.max(0, depth - 1);
    else if (depth === 0) shape += char;
  }
  return shape;
}

function arrayMatchRule(
  path: string,
  a: JsonValue[],
  b: JsonValue[],
): ArrayMatchRule | undefined {
  const all = [...a, ...b];
  const rule = UNORDERED_ARRAY_RULES.get(pathShape(path));
  if (rule && all.every(v => isPlainObject(v))) return rule;
  const byId = a.length > 0 && b.length > 0 && all.every(v => isKeyedEntity(v));
  return byId ? ID_RULE : undefined;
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
 * Diff two JSON arrays. Elements are matched by key as a multiset (repeated
 * keys count) when a rule applies:
 * - the ui-metadata arrays in {@link UNORDERED_ARRAY_RULES}, by their natural
 *   key, with no order check;
 * - otherwise, when every element on both sides is an object with an `id`
 *   field, by `id`, plus one `order` difference when the shared ids appear
 *   in another order — `id` is the natural key every AWSP definition block
 *   schema uses (see `*.schema.ts` under shared/awsp-serializers/v1/definitions/).
 * Other arrays are compared by index.
 */
function diffJsonArray(
  domain: string,
  path: string,
  a: JsonValue[],
  b: JsonValue[],
  differences: FileDifference[],
): void {
  const rule = arrayMatchRule(path, a, b);
  if (!rule) {
    diffIndexedArray(domain, path, a, b, differences);
    return;
  }

  const groupsA = groupByKey(a, rule.keyOf);
  const groupsB = groupByKey(b, rule.keyOf);
  const itemPath = (key: string) => keyed(path, `${rule.label}=${key}`);
  for (const [key, itemsA] of groupsA) {
    diffIdGroup(
      domain,
      itemPath(key),
      itemsA,
      groupsB.get(key) ?? [],
      differences,
    );
  }
  for (const [key, itemsB] of groupsB) {
    if (!groupsA.has(key))
      diffIdGroup(domain, itemPath(key), [], itemsB, differences);
  }
  if (!rule.ordered) return;

  const orderA = a
    .map(el => rule.keyOf(el as JsonObject))
    .filter(k => groupsB.has(k));
  const orderB = b
    .map(el => rule.keyOf(el as JsonObject))
    .filter(k => groupsA.has(k));
  if (orderA.join('|') !== orderB.join('|')) {
    differences.push(modified(domain, `${path}.order`, orderA, orderB));
  }
}

function groupByKey(
  items: JsonValue[],
  keyOf: (entity: JsonObject) => string,
): Map<string, JsonValue[]> {
  const groups = new Map<string, JsonValue[]>();
  for (const item of items) {
    const key = keyOf(item as JsonObject);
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

/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {SubgraphDataChunkParser} from '../../../../../../../src/application/file-operations/upload-file/services/acdb-chunk-parsers/subgraph-data-chunk-parser.js';
import {DatapoolChunk} from '../../../../../../../src/application/file-operations/shared/acdb-chunks/datapool-chunk.js';
import type {SubgraphDataChunk} from '../../../../../../../src/application/file-operations/shared/acdb-chunks/subgraph-data-chunk.js';
import type {UsecaseDataChunk} from '../../../../../../../src/application/file-operations/shared/acdb-chunks/usecase-data-chunk.js';
import type {BaseChunk} from '../../../../../../../src/application/file-operations/shared/acdb-chunks/base-chunk.js';
import {
  PARSED_CHUNK_TYPES,
  type ParsedChunkType,
} from '../../../../../../../src/application/file-operations/shared/constants/chunk-types.js';
import type {ValidationIssue} from '../../../../../../../src/domain/validation/issue.js';
import {
  MODULE_PROP_ID_CTRL_HEAP_ID,
  MODULE_PROP_ID_CTRL_LINK_INTENTS,
  PARAM_ID_MODULES_LIST,
  PARAM_ID_MODULE_CTRL_LINK,
  PARAM_ID_MODULE_DATA_LINK,
} from '../../../../../../../src/domain/entities/definitions/spf-ids.js';
import {IssueSeverity} from '../../../../../../../src/shared/issues/index.js';

const APM_MODULE_ID = 0x1;
const UNKNOWN_PARAM_ID = 0x0dead001;
/** An empty module list: count = 0. */
const EMPTY_MODULE_LIST = new Uint8Array(4);

function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let pos = 0;
  for (const p of parts) {
    out.set(p, pos);
    pos += p.length;
  }
  return out;
}

function uint32s(...values: number[]): Uint8Array {
  const out = new Uint8Array(values.length * 4);
  const view = new DataView(out.buffer);
  for (const [i, v] of values.entries()) view.setUint32(i * 4, v, true);
  return out;
}

/** One APM parameter: moduleId, paramId, size, data, padded to 8 bytes. */
function apmParam(paramId: number, data: Uint8Array): Uint8Array {
  const padded = new Uint8Array(Math.ceil(data.length / 8) * 8);
  padded.set(data);
  return concat(uint32s(APM_MODULE_ID, paramId, data.length), padded);
}

/** One subgraph entry: id, totalPropSize, no driver properties, SPF data. */
function subgraph(id: number, ...params: Uint8Array[]): Uint8Array {
  const spf = concat(...params);
  return concat(uint32s(id, 8 + spf.length, 0, spf.length), spf);
}

/** A subgraph property block: count, then entries. */
function sgBlock(...entries: Uint8Array[]): Uint8Array {
  return concat(uint32s(entries.length), ...entries);
}

/** Parse the given use-case subgraph blocks. */
function parseChunk(...blocks: Uint8Array[]): {
  chunk: SubgraphDataChunk;
  issues: ValidationIssue[];
} {
  const datapool = new DatapoolChunk();
  const usecases: Array<{sgPropOffset: number}> = [];
  let offset = 0x100;
  for (const block of blocks) {
    datapool.payloads.push(block);
    datapool.offsets.push(offset);
    usecases.push({sgPropOffset: offset});
    offset += block.length + 4;
  }
  const parsedChunks = new Map<ParsedChunkType, BaseChunk>([
    [
      PARSED_CHUNK_TYPES.USECASE_DATA,
      {usecases} as unknown as UsecaseDataChunk,
    ],
    [PARSED_CHUNK_TYPES.DATAPOOL, datapool],
  ]);
  const dataLossIssues: ValidationIssue[] = [];
  const chunk = new SubgraphDataChunkParser().parse({
    parsedChunks,
    dataLossIssues,
  });
  return {chunk, issues: dataLossIssues};
}

/** Parse the given use-case subgraph blocks; returns the reported issues. */
function parse(...blocks: Uint8Array[]): ValidationIssue[] {
  return parseChunk(...blocks).issues;
}

describe('SubgraphDataChunkParser data-loss reporting', () => {
  it('reports nothing when every SPF parameter ID is known and appears once', () => {
    const issues = parse(
      sgBlock(
        subgraph(0x100, apmParam(PARAM_ID_MODULES_LIST, EMPTY_MODULE_LIST)),
      ),
    );
    expect(issues).toEqual([]);
  });

  it('does not treat an empty data-link parameter as unknown', () => {
    const issues = parse(
      sgBlock(
        subgraph(0x100, apmParam(PARAM_ID_MODULE_DATA_LINK, new Uint8Array(0))),
      ),
    );
    expect(issues).toEqual([]);
  });

  it('reports an unknown SPF parameter ID as a DATA_LOSS issue', () => {
    const issues = parse(
      sgBlock(
        subgraph(0x100, apmParam(UNKNOWN_PARAM_ID, new Uint8Array([1, 2, 3]))),
      ),
    );

    expect(issues).toHaveLength(1);
    expect(issues[0].code).toBe('ARC-INSERT-SG-003');
    expect(issues[0].severity).toBe(IssueSeverity.Fatal);
    expect(issues[0].message).toContain('Subgraph 0x00000100');
    expect(issues[0].message).toContain('0x0DEAD001');
    expect(issues[0].message).toContain('unknown parameter ID');
  });

  it('reports a repeated known SPF parameter ID once per extra occurrence', () => {
    const issues = parse(
      sgBlock(
        subgraph(
          0x100,
          apmParam(PARAM_ID_MODULES_LIST, EMPTY_MODULE_LIST),
          apmParam(PARAM_ID_MODULES_LIST, EMPTY_MODULE_LIST),
        ),
      ),
    );

    expect(issues).toHaveLength(1);
    expect(issues[0].message).toContain('repeated');
  });

  it('reports a subgraph shared by several use cases only once', () => {
    const shared = subgraph(
      0x200,
      apmParam(UNKNOWN_PARAM_ID, new Uint8Array(8)),
    );
    const issues = parse(sgBlock(shared), sgBlock(shared));

    expect(issues).toHaveLength(1);
    expect(issues[0].message).toContain('Subgraph 0x00000200');
  });

  describe('subgraph shared by several use cases', () => {
    it('keeps only the first entry and parses no later one', () => {
      const {chunk, issues} = parseChunk(
        sgBlock(
          subgraph(0x300, apmParam(PARAM_ID_MODULES_LIST, EMPTY_MODULE_LIST)),
        ),
        sgBlock(subgraph(0x300, apmParam(UNKNOWN_PARAM_ID, new Uint8Array(8)))),
      );

      expect(issues).toEqual([]);
      expect(chunk.subgraphData).toHaveLength(1);
      expect(chunk.subgraphData[0].spfProperties.moduleList).toBeDefined();
    });
  });

  describe('control link with a duplicate property', () => {
    /** One control link 0x10:1 <-> 0x20:2: heap 3, no intents, heap 5. */
    const controlLinks = uint32s(
      1,
      0x10,
      1,
      0x20,
      2,
      3,
      MODULE_PROP_ID_CTRL_HEAP_ID,
      4,
      3,
      MODULE_PROP_ID_CTRL_LINK_INTENTS,
      4,
      0,
      MODULE_PROP_ID_CTRL_HEAP_ID,
      4,
      5,
    );

    it('keeps the last occurrence and reports a WARNING', () => {
      const {chunk, issues} = parseChunk(
        sgBlock(
          subgraph(
            0x400,
            apmParam(PARAM_ID_MODULES_LIST, EMPTY_MODULE_LIST),
            apmParam(PARAM_ID_MODULE_CTRL_LINK, controlLinks),
          ),
        ),
      );

      expect(issues).toHaveLength(1);
      expect(issues[0].code).toBe('ARC-INSERT-CTLLINK-003');
      expect(issues[0].severity).toBe(IssueSeverity.Warning);
      expect(issues[0].message).toContain('Subgraph 0x00000400');
      expect(
        chunk.subgraphData[0].spfProperties.controlLinks?.controlLinks[0]
          ?.heapId,
      ).toBe(5);
    });
  });
});

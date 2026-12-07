/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {
  summarizeDifferences,
  toPathPattern,
} from '../../../../src/application/test-api/verify-saved-files/services/difference-summary.js';
import {compilePathPattern} from '../../../../src/application/test-api/verify-saved-files/services/expected-difference-matcher.js';
import type {FileDifference} from '../../../../src/application/test-api/verify-saved-files/dto/verify-saved-files.dto.js';

describe('toPathPattern', () => {
  it.each([
    ['tag[sg=0xb0000002,tag=0xc000002b]', 'tag[sg=*,tag=*]'],
    [
      'subgraph[0xb0000002].moduleProperties[instance=0x0000400b].property[0x08001015]',
      'subgraph[*].moduleProperties[instance=*].property[*]',
    ],
    ['subgraph[0xb000000d].controlLinks', 'subgraph[*].controlLinks'],
    [
      'usecase[keys=0x00000001,0x00000002,values=0x00000003,0x00000004].sgList',
      'usecase[keys=*,values=*].sgList',
    ],
    [
      'subgraph[0x1].keyCombo[0x1,0x2].valueCombo[]',
      'subgraph[*].keyCombo[*].valueCombo[*]',
    ],
    [
      'subgraph[0x1].dataLink[0x1:0x2->0x3:0x4].isInterGraph',
      'subgraph[*].dataLink[*].isInterGraph',
    ],
    [
      'spfModules[id=0x07001035].majorModuleType',
      'spfModules[id=*].majorModuleType',
    ],
    ['version', 'version'],
  ])('%s -> %s', (path, pattern) => {
    expect(toPathPattern(path)).toBe(pattern);
    expect(compilePathPattern(pattern)(path)).toBe(true);
  });
});

describe('summarizeDifferences', () => {
  const tag = (id: number): FileDifference => ({
    domain: 'taggedModuleMap',
    path: `tag[sg=0xb0000002,tag=0x${id.toString(16)}]`,
    kind: 'removed',
  });
  const controlLinks: FileDifference = {
    domain: 'subgraphData',
    path: 'subgraph[0xb000000d].controlLinks',
    kind: 'removed',
  };
  const property: FileDifference = {
    domain: 'subgraphData',
    path: 'subgraph[0xb0000002].property[0x08001015]',
    kind: 'modified',
    original: '0x01',
    saved: '0x00',
  };

  it('groups by domain, then by kind and path pattern', () => {
    const tags = Array.from({length: 19}, (_, i) => tag(0xc0_00_00_20 + i));
    const differences = [...tags, controlLinks, property];

    const summary = summarizeDifferences(differences, differences);

    expect(Object.keys(summary)).toEqual(['taggedModuleMap', 'subgraphData']);
    expect(summary['taggedModuleMap']).toEqual([
      {
        kind: 'removed',
        pathPattern: 'tag[sg=*,tag=*]',
        count: 19,
        unexpectedCount: 19,
        samples: tags.slice(0, 3),
      },
    ]);
    expect(
      summary['subgraphData'].map(p => [p.kind, p.pathPattern, p.count]),
    ).toEqual([
      ['removed', 'subgraph[*].controlLinks', 1],
      ['modified', 'subgraph[*].property[*]', 1],
    ]);
  });

  it('separates kinds that share a path pattern', () => {
    const addedTag: FileDifference = {...tag(1), kind: 'added'};
    const summary = summarizeDifferences([tag(2), addedTag], []);
    expect(summary['taggedModuleMap'].map(p => p.kind)).toEqual([
      'removed',
      'added',
    ]);
  });

  it('counts only unexpected differences in unexpectedCount', () => {
    const tags = [tag(1), tag(2), tag(3)];
    const summary = summarizeDifferences(tags, [tags[1]]);
    expect(summary['taggedModuleMap'][0].count).toBe(3);
    expect(summary['taggedModuleMap'][0].unexpectedCount).toBe(1);
  });

  it('returns an empty summary when there are no differences', () => {
    expect(summarizeDifferences([], [])).toEqual({});
  });
});

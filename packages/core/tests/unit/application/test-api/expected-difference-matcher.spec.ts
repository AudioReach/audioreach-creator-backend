/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {
  compilePathPattern,
  matchExpectedDifferences,
} from '../../../../src/application/test-api/verify-saved-files/services/expected-difference-matcher.js';
import type {FileDifference} from '../../../../src/application/test-api/verify-saved-files/dto/verify-saved-files.dto.js';

const propertyPath =
  'subgraph[0xb0000002].moduleProperties[instance=0x0000400b].property[0x08001015]';

const propertyChange: FileDifference = {
  domain: 'subgraphData',
  path: propertyPath,
  kind: 'modified',
  original: '0x01000000',
  saved: '0x00000000',
};

describe('compilePathPattern', () => {
  it('matches a concrete path exactly', () => {
    const matches = compilePathPattern(propertyPath);
    expect(matches(propertyPath)).toBe(true);
    expect(matches(`${propertyPath}.extra`)).toBe(false);
  });

  it('matches `*` within one segment or key only', () => {
    const matches = compilePathPattern(
      'subgraph[*].moduleProperties[instance=*].property[*]',
    );
    expect(matches(propertyPath)).toBe(true);
    expect(matches('subgraph[0xb0000002].property[0x08001015]')).toBe(false);
    expect(compilePathPattern('subgraph*')(propertyPath)).toBe(false);
  });

  it('matches `**` across any number of segments, including none', () => {
    const matches = compilePathPattern('subgraph[*].**.property[0x08001015]');
    expect(matches(propertyPath)).toBe(true);
    expect(matches('subgraph[0x1].property[0x08001015]')).toBe(true);
    expect(matches('subgraph[0x1].property[0x08001016]')).toBe(false);
    expect(compilePathPattern('**')(propertyPath)).toBe(true);
  });

  it('matches hex case-insensitively', () => {
    expect(compilePathPattern(propertyPath.toUpperCase())(propertyPath)).toBe(
      true,
    );
  });

  it('lets `*` span commas in multi-part keys', () => {
    expect(
      compilePathPattern('tag[sg=*,tag=*]')(
        'tag[sg=0xb0000002,tag=0xc000002b]',
      ),
    ).toBe(true);
    expect(compilePathPattern('keyCombo[*]')('keyCombo[0x1,0x2]')).toBe(true);
    expect(compilePathPattern('keyCombo[*]')('keyCombo[]')).toBe(true);
  });
});

describe('matchExpectedDifferences', () => {
  it('reports every difference as unexpected when nothing is expected', () => {
    const result = matchExpectedDifferences([propertyChange], []);
    expect(result.unexpected).toEqual([propertyChange]);
    expect(result.unmatchedExpectations).toEqual([]);
  });

  it('accepts a difference that matches a pattern expectation', () => {
    const result = matchExpectedDifferences(
      [propertyChange],
      [
        {
          domain: 'subgraphData',
          path: 'subgraph[*].moduleProperties[instance=0x0000400B].**',
          kind: 'modified',
        },
      ],
    );
    expect(result.unexpected).toEqual([]);
    expect(result.unmatchedExpectations).toEqual([]);
  });

  it('requires the domain and kind to match', () => {
    const wrongKind: FileDifference = {...propertyChange, kind: 'added'};
    delete wrongKind.original;
    delete wrongKind.saved;
    const wrongDomain: FileDifference = {
      ...propertyChange,
      domain: 'audioCalibration',
    };
    const result = matchExpectedDifferences(
      [propertyChange],
      [wrongKind, wrongDomain],
    );
    expect(result.unexpected).toEqual([propertyChange]);
    expect(result.unmatchedExpectations).toEqual([wrongKind, wrongDomain]);
  });

  it('checks the saved value only when the expectation has one', () => {
    const expectSaved = (saved: string): FileDifference => ({
      domain: 'subgraphData',
      path: propertyPath,
      kind: 'modified',
      saved,
    });
    expect(
      matchExpectedDifferences([propertyChange], [expectSaved('0x00000000')])
        .unexpected,
    ).toEqual([]);
    // Hex values compare case-insensitively.
    expect(
      matchExpectedDifferences([propertyChange], [expectSaved('0X00000000')])
        .unexpected,
    ).toEqual([]);

    const wrongValue = expectSaved('0x02000000');
    const result = matchExpectedDifferences([propertyChange], [wrongValue]);
    expect(result.unexpected).toEqual([propertyChange]);
    expect(result.unmatchedExpectations).toEqual([wrongValue]);
  });

  it('compares JSON values deeply', () => {
    const awspChange: FileDifference = {
      domain: 'awsp:spfModules',
      path: 'spfModules[id=0x07001035]',
      kind: 'removed',
      original: {id: '0x07001035', names: ['a', 'b'], majorModuleType: 2},
    };
    const expectation: FileDifference = {
      domain: 'awsp:spfModules',
      path: 'spfModules[id=*]',
      kind: 'removed',
      original: {majorModuleType: 2, names: ['a', 'b'], id: '0x07001035'},
    };
    expect(
      matchExpectedDifferences([awspChange], [expectation]).unexpected,
    ).toEqual([]);
    expect(
      matchExpectedDifferences(
        [awspChange],
        [{...expectation, original: {id: '0x07001035'}}],
      ).unexpected,
    ).toEqual([awspChange]);
  });

  it('reports an expectation that matched nothing', () => {
    const expectation: FileDifference = {
      domain: 'subgraphData',
      path: propertyPath,
      kind: 'modified',
    };
    const result = matchExpectedDifferences([], [expectation]);
    expect(result.unexpected).toEqual([]);
    expect(result.unmatchedExpectations).toEqual([expectation]);
  });

  it('lets one expectation cover many differences', () => {
    const tags: FileDifference[] = ['0xc000002b', '0xc000002c'].map(tag => ({
      domain: 'taggedModuleMap',
      path: `tag[sg=0xb0000002,tag=${tag}]`,
      kind: 'removed',
    }));
    const result = matchExpectedDifferences(tags, [
      {domain: 'taggedModuleMap', path: 'tag[sg=*,tag=*]', kind: 'removed'},
    ]);
    expect(result.unexpected).toEqual([]);
    expect(result.unmatchedExpectations).toEqual([]);
  });
});

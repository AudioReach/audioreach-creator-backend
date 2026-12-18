/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {describe, it, expect} from '@jest/globals';
import {splitDefinitionsJson} from '../../../../../../src/application/file-operations/upload-file/services/definitions-metadata.js';
import {DEFINITION_BLOCK_NAMES} from '../../../../../../src/application/file-operations/shared/constants/definition-block-names.js';

const VERSION = {major: 1, minor: 2};
const PLATFORM = {id: 'p1', name: 'Platform One'};

describe('splitDefinitionsJson', () => {
  it('splits definition blocks from metadata and keeps extra keys verbatim', () => {
    const keys = [{id: '0x00000001', name: 'K'}];
    const extra = {anything: [1, 2]};

    const {blocks, metadata} = splitDefinitionsJson({
      version: VERSION,
      platform: PLATFORM,
      [DEFINITION_BLOCK_NAMES.KEY_DEFINITIONS]: keys,
      extra,
    });

    expect(blocks).toEqual({[DEFINITION_BLOCK_NAMES.KEY_DEFINITIONS]: keys});
    expect(metadata).toEqual({version: VERSION, platform: PLATFORM, extra});
  });

  describe('version', () => {
    it('is required', () => {
      expect(() => splitDefinitionsJson({platform: PLATFORM})).toThrow(
        /no valid version/,
      );
    });

    it.each([
      ['a non-object', '1.0'],
      ['a non-integer major', {major: 1.5, minor: 0}],
      ['a missing minor', {major: 1}],
      ['a string minor', {major: 1, minor: '0'}],
    ])('rejects %s', (_label, version) => {
      expect(() => splitDefinitionsJson({version, platform: PLATFORM})).toThrow(
        /no valid version/,
      );
    });
  });

  describe('platform', () => {
    it('is required', () => {
      expect(() => splitDefinitionsJson({version: VERSION})).toThrow(
        /no valid platform/,
      );
    });

    it.each([
      ['an array', [PLATFORM]],
      ['a non-string id', {id: 1, name: 'n'}],
      ['a missing name', {id: 'p1'}],
    ])('rejects %s', (_label, platform) => {
      expect(() => splitDefinitionsJson({version: VERSION, platform})).toThrow(
        /no valid platform/,
      );
    });
  });
});

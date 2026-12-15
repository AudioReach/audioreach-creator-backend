/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {BadRequestException} from '@nestjs/common';
import {
  parsePortSystemIds,
  parseRequiredSystemId,
} from '../../../../../../src/presentation/rest/common/utils/link-query-params.js';

describe('link query parameter parsing', () => {
  it('requires a valid module system ID', () => {
    expect(() => parseRequiredSystemId('', 'spfModuleSystemId')).toThrow(
      BadRequestException,
    );
  });

  it('accepts omitted portSystemIds', () => {
    expect(parsePortSystemIds()).toBeUndefined();
  });

  it('rejects malformed portSystemIds', () => {
    expect(() => parsePortSystemIds('20,')).toThrow(BadRequestException);
  });

  it('parses comma-separated port system IDs', () => {
    expect(parsePortSystemIds(' 20, 21 ')).toEqual([20, 21]);
  });
});

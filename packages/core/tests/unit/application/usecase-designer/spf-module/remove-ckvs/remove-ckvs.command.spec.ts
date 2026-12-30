/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {RemoveCkvsCommand} from '../../../../../../src/application/usecase-designer/spf-module/remove-ckvs/remove-ckvs.command.js';
import {InvalidInputException} from '../../../../../../src/application/shared/exceptions/invalid-input.exception.js';

describe('RemoveCkvsCommand.fromPayload', () => {
  it('constructs command with correct ids', () => {
    const cmd = RemoveCkvsCommand.fromPayload({
      spfModuleSystemId: '5',
      ckvSystemId: '10',
    });
    expect(cmd.spfModuleSystemId).toBe(5);
    expect(cmd.ckvSystemId).toBe(10);
  });

  it('throws InvalidInputException when ckvSystemId is missing', () => {
    expect(() =>
      RemoveCkvsCommand.fromPayload({spfModuleSystemId: '5'}),
    ).toThrow(InvalidInputException);
  });

  it('throws on invalid spfModuleSystemId', () => {
    expect(() =>
      RemoveCkvsCommand.fromPayload({
        spfModuleSystemId: 'abc',
        ckvSystemId: '10',
      }),
    ).toThrow(InvalidInputException);
  });

  it('throws InvalidInputException when ckvSystemId is not a string', () => {
    expect(() =>
      RemoveCkvsCommand.fromPayload({
        spfModuleSystemId: '5',
        ckvSystemId: ['10'],
      }),
    ).toThrow(InvalidInputException);
  });
});

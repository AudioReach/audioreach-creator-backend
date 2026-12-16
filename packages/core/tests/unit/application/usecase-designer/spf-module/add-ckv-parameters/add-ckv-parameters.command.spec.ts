/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {AddCkvParametersCommand} from '../../../../../../src/application/usecase-designer/spf-module/add-ckv-parameters/add-ckv-parameters.command.js';
import {InvalidInputException} from '../../../../../../src/application/shared/exceptions/invalid-input.exception.js';

describe('AddCkvParametersCommand.fromPayload (REQ-POL-VAL-03)', () => {
  it('constructs the command from an ARC-MOD-006 fix payload', () => {
    const cmd = AddCkvParametersCommand.fromPayload({
      spfModuleSystemId: '5',
      parameterSystemIds: ['101', '102'],
    });
    expect(cmd.spfModuleSystemId).toBe(5);
    expect(cmd.parameterSystemIds).toEqual([101, 102]);
  });

  it('throws InvalidInputException when parameterSystemIds is missing', () => {
    expect(() =>
      AddCkvParametersCommand.fromPayload({spfModuleSystemId: '5'}),
    ).toThrow(InvalidInputException);
  });

  it('throws on an invalid spfModuleSystemId', () => {
    expect(() =>
      AddCkvParametersCommand.fromPayload({
        spfModuleSystemId: 'abc',
        parameterSystemIds: [],
      }),
    ).toThrow(InvalidInputException);
  });

  it('throws on an invalid parameter systemId', () => {
    expect(() =>
      AddCkvParametersCommand.fromPayload({
        spfModuleSystemId: '5',
        parameterSystemIds: ['x'],
      }),
    ).toThrow(InvalidInputException);
  });
});

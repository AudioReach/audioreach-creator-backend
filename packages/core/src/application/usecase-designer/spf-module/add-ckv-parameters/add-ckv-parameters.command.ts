/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */
import {BaseCommand} from '../../../shared/base-command.js';
import {SESSION_MODE} from '../../../shared/change-vocabulary.js';
import type {SessionMode} from '../../../shared/change-vocabulary.js';
import {parseId} from '../../shared/parse-id.js';
import {InvalidInputException} from '../../../shared/exceptions/invalid-input.exception.js';

export class AddCkvParametersCommand extends BaseCommand {
  static override readonly requiresSession = true;
  static override readonly allowedModes: readonly SessionMode[] = [
    SESSION_MODE.Designer,
    SESSION_MODE.DiffMerge,
  ];

  readonly spfModuleSystemId: number;
  readonly parameterSystemIds: number[];

  constructor(spfModuleSystemId: string, parameterSystemIds: string[]) {
    super();
    this.spfModuleSystemId = parseId(spfModuleSystemId, 'spfModuleSystemId');
    this.parameterSystemIds = parameterSystemIds.map(value =>
      parseId(value, 'parameterSystemId'),
    );
  }

  /** Builds the command from a fix-option payload (ARC-MOD-006). */
  static fromPayload(
    payload: Record<string, unknown>,
  ): AddCkvParametersCommand {
    const parameterSystemIds = payload['parameterSystemIds'];
    if (!Array.isArray(parameterSystemIds)) {
      throw new InvalidInputException('parameterSystemIds must be an array');
    }
    return new AddCkvParametersCommand(
      String(payload['spfModuleSystemId']),
      parameterSystemIds.map(String),
    );
  }
}

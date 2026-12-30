/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */
import {BaseCommand} from '../../../shared/base-command.js';
import {SESSION_MODE} from '../../../shared/change-vocabulary.js';
import type {SessionMode} from '../../../shared/change-vocabulary.js';
import {parseId} from '../../shared/parse-id.js';
import {InvalidInputException} from '../../../shared/exceptions/invalid-input.exception.js';

export type CkvParameterUpdateMode = 'replace' | 'add-missing';

export class PutCkvParametersCommand extends BaseCommand {
  static override readonly requiresSession = true;
  static override readonly allowedModes: readonly SessionMode[] = [
    SESSION_MODE.Designer,
    SESSION_MODE.DiffMerge,
  ];

  readonly spfModuleSystemId: number;
  readonly parameterSystemIds: number[];
  readonly mode: CkvParameterUpdateMode;

  constructor(
    spfModuleSystemId: string,
    parameterSystemIds: string[],
    mode: CkvParameterUpdateMode = 'replace',
  ) {
    super();
    this.spfModuleSystemId = parseId(spfModuleSystemId, 'spfModuleSystemId');
    this.parameterSystemIds = parameterSystemIds.map(value =>
      parseId(value, 'parameterSystemId'),
    );
    this.mode = mode;
  }

  /** Builds the additive command used by ARC-MOD-006's fix option. */
  static fromAddMissingPayload(
    payload: Record<string, unknown>,
  ): PutCkvParametersCommand {
    const parameterSystemIds = payload['parameterSystemIds'];
    if (!Array.isArray(parameterSystemIds)) {
      throw new InvalidInputException('parameterSystemIds must be an array');
    }
    return new PutCkvParametersCommand(
      String(payload['spfModuleSystemId']),
      parameterSystemIds.map(String),
      'add-missing',
    );
  }
}

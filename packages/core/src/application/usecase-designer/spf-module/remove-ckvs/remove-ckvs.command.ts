/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */
import {BaseCommand} from '../../../shared/base-command.js';
import {SESSION_MODE} from '../../../shared/change-vocabulary.js';
import type {SessionMode} from '../../../shared/change-vocabulary.js';
import {parseId} from '../../shared/parse-id.js';
import {InvalidInputException} from '../../../shared/exceptions/invalid-input.exception.js';

/** Removes one CKV from an SPF module. */
export class RemoveCkvsCommand extends BaseCommand {
  static override readonly requiresSession = true;
  static override readonly allowedModes: readonly SessionMode[] = [
    SESSION_MODE.Designer,
    SESSION_MODE.DiffMerge,
  ];

  readonly spfModuleSystemId: number;
  readonly ckvSystemId: number;

  constructor(spfModuleSystemId: string, ckvSystemId: string) {
    super();
    this.spfModuleSystemId = parseId(spfModuleSystemId, 'spfModuleSystemId');
    this.ckvSystemId = parseId(ckvSystemId, 'ckvSystemId');
  }

  static fromPayload(payload: Record<string, unknown>): RemoveCkvsCommand {
    const ckvSystemId = payload['ckvSystemId'];
    if (typeof ckvSystemId !== 'string') {
      throw new InvalidInputException('ckvSystemId must be a string');
    }
    return new RemoveCkvsCommand(
      String(payload['spfModuleSystemId']),
      ckvSystemId,
    );
  }
}

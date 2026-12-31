/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */
import {BaseCommand} from '../../../shared/base-command.js';
import {SESSION_MODE} from '../../../shared/change-vocabulary.js';
import type {SessionMode} from '../../../shared/change-vocabulary.js';
import {parseId} from '../../shared/parse-id.js';

export interface TkvParameterReplacement {
  tkvSystemId: string;
  parameterSystemIds: string[];
}

export class PutTkvParametersCommand extends BaseCommand {
  static override readonly requiresSession = true;
  static override readonly allowedModes: readonly SessionMode[] = [
    SESSION_MODE.Designer,
    SESSION_MODE.DiffMerge,
  ];

  readonly spfModuleSystemId: number;
  readonly updates: Array<{tkvSystemId: number; parameterSystemIds: number[]}>;

  constructor(spfModuleSystemId: string, updates: TkvParameterReplacement[]) {
    super();
    this.spfModuleSystemId = parseId(spfModuleSystemId, 'spfModuleSystemId');
    this.updates = updates.map(update => ({
      tkvSystemId: parseId(update.tkvSystemId, 'tkvSystemId'),
      parameterSystemIds: [
        ...new Set(
          update.parameterSystemIds.map(value =>
            parseId(value, 'parameterSystemId'),
          ),
        ),
      ],
    }));
  }
}

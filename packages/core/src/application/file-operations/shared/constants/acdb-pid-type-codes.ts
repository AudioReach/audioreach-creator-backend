/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {
  PARAM_TYPE,
  type ParamType,
} from '../../../../domain/entities/definitions/common/types/param-type.js';

/**
 * ACDB binary codes for parameter PID types, as written in the
 * global-persistent IID-by-type table of the audio calibration chunk.
 * Keyed by the stored domain PARAM_TYPE value.
 */
export const ACDB_PID_TYPE_CODES = {
  [PARAM_TYPE.None]: 0,
  [PARAM_TYPE.Shared]: 1,
  [PARAM_TYPE.GlobalShared]: 2,
} as const satisfies Record<ParamType, number>;

export function isKnownPidType(value: string): value is ParamType {
  return Object.hasOwn(ACDB_PID_TYPE_CODES, value);
}

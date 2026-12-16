/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {KeyValuePairListReadModel} from '../../usecase/query-models/key-vector-read-model.js';

/**
 * Parameter supported by a CKV / TKV (tool policy entry).
 * Ordered by naturalId ascending in every list (REQ-POL-GET-06).
 */
export interface ParamInfoReadModel {
  readonly systemId: number;
  readonly naturalId: number;
  readonly name: string;
  readonly description?: string;
}

/**
 * Result for one CKV bin — systemId + key-value pairs that identify the bin.
 * Key-value pairs resolved via KeyValueDefQueryService (KeyDefinitionSummaryReadModel + ValueDefinitionSummaryReadModel).
 */
export interface CkvReadModel extends KeyValuePairListReadModel {
  /** UI persistence binary data for a given CKV. */
  readonly uiPersistence?: Uint8Array | null;
  /**
   * Module CKV policy with session overlay (REQ-POL-GET-01). Populated by
   * SpfTuningConfigService; absent on calibration read paths.
   */
  readonly supportedParameters?: readonly ParamInfoReadModel[];
}

/**
 * Result for one TKV bin — mirrors CkvReadModel plus its parent tag reference.
 */
export interface TkvReadModel extends KeyValuePairListReadModel {
  readonly moduleTagIdMapSystemId: number;
  /**
   * Derived TKV policy: params of the overlaid payload rows (REQ-POL-GET-02).
   * Populated by SpfTuningConfigService; absent on calibration read paths.
   */
  readonly supportedParameters?: readonly ParamInfoReadModel[];
}

/**
 * Result for one tag group with its TKV bins.
 * summary     → naturalId + tagName + tkvs with key-value pairs
 * fullDetails → summary + params + payload per TKV
 */
export interface TagReadModel {
  readonly systemId: number;
  readonly tagDefinitionSystemId: number;
  readonly naturalId: number;
  readonly tagName: string;
  readonly tkvs: TkvReadModel[];
}

/**
 * One parameter with its definition and optional binary payload.
 * systemId   — ckv_parameter_payload / tkv_parameter_payload row
 * definition — spf_module_parameter_definitions row (overlay applied)
 * payload    — binary cal data — present only when fullDetails=true
 */
export interface CkvParamReadModel {
  readonly systemId: number;
  readonly definition: {
    readonly systemId: number;
    readonly naturalId: number;
    readonly name?: string;
    readonly description?: string;
    readonly pidType: string;
    readonly elementsStructure?: string;
    readonly isPersistent?: boolean;
    readonly isReadOnly?: boolean;
    readonly maxSize?: number;
    readonly toolPolicies?: string;
  };
  readonly payload?: Uint8Array;
}

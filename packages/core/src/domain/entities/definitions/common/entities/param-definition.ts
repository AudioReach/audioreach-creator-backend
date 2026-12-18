/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {ParamType} from '../types/param-type.js';
import type {ToolPolicy} from '../types/tool-policy-type.js';

/**
 * AWSP parameter flags stored as name/value parameter attributes
 * (module_parameter_attributes). Only flags present in the source are stored.
 */
export const PARAM_FLAG_ATTRIBUTE_NAMES = [
  'isNeuralNet',
  'isOffloaded',
  'isHwAccel',
  'isHwAccelEnable',
] as const;
export type ParamFlagAttributeName =
  (typeof PARAM_FLAG_ATTRIBUTE_NAMES)[number];

export interface ParamDefinitionInit {
  systemId: number;
  naturalId: number;
  name: string;
  description?: string;
  maxSize?: number;
  toolPolicies: ToolPolicy[];
  type: ParamType;
  elementsStructure: string;
  isPersistent: boolean;
  isReadOnly: boolean;
  isHidden?: boolean;
  deprecated?: boolean;
  copySrcParamNaturalId?: number;
  flagAttributes?: ReadonlyMap<ParamFlagAttributeName, boolean>;
}

export class ParamDefinition {
  systemId: number;
  readonly naturalId: number;
  name: string;
  description?: string;
  maxSize?: number;
  toolPolicies: ToolPolicy[];
  pidType: ParamType;
  elementsStructure: string;
  isPersistent: boolean;
  isReadOnly: boolean;
  isHidden?: boolean;
  deprecated?: boolean;
  copySrcParamNaturalId?: number;
  flagAttributes: ReadonlyMap<ParamFlagAttributeName, boolean>;

  constructor(initParam: ParamDefinitionInit) {
    this.systemId = initParam.systemId;
    this.naturalId = initParam.naturalId;
    this.name = initParam.name;
    this.description = initParam.description;
    this.maxSize = initParam.maxSize;
    this.toolPolicies = initParam.toolPolicies;
    this.pidType = initParam.type;
    this.elementsStructure = initParam.elementsStructure;
    this.isPersistent = initParam.isPersistent;
    this.isReadOnly = initParam.isReadOnly;
    this.isHidden = initParam.isHidden;
    this.deprecated = initParam.deprecated;
    this.copySrcParamNaturalId = initParam.copySrcParamNaturalId;
    this.flagAttributes = initParam.flagAttributes ?? new Map();
  }
}

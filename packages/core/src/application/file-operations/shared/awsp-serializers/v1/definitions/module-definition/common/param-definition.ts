/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {AwspToolPolicy} from '../type/tool-policy.js';
import type {AwspPidType} from '../type/pid-type.js';
import type {AwspDefinitionElement} from '../../common/element-types.js';
import {AwspParamDefinitionSchema} from './param-definition.schema.js';
import {BaseDefinition} from '../../common/base-definition.js';

/**
 * Represents a parameter definition with tool policy and elements.
 */
export class AwspParamDefinition extends BaseDefinition {
  /** Parameter identifier (required) */
  id!: number;

  /** Parameter name (required) */
  name!: string;

  /**
   * Tool policies. Parsing defaults an absent list to []; on save an empty
   * stored list is written as absent (an explicit [] in the source is not
   * preserved).
   */
  toolPolicies?: AwspToolPolicy[];

  /** PID type (required) */
  pidType!: AwspPidType;

  /** List of element associated with this ParamDefinition (required) */
  elements!: AwspDefinitionElement[];

  /** Parameter description (optional) */
  description?: string;

  /** Maximum size (optional) */
  maxSize?: number;

  /** Indicates if parameter is neural network related (optional) */
  isNeuralNet?: boolean;

  /** Indicates if parameter is offloaded (optional) */
  isOffloaded?: boolean;

  /** Indicates if hardware acceleration is enabled (optional) */
  isHwAccel?: boolean;

  /** Indicates if hardware acceleration enable flag (optional) */
  isHwAccelEnable?: boolean;

  /** Indicates if parameter is hidden (optional) */
  isHidden?: boolean;

  /** Indicates if parameter is read-only (optional) */
  isReadOnly?: boolean;

  /** Indicates if parameter is deprecated (optional) */
  deprecated?: boolean;

  /** ID of parameter this copies its structure from (optional) */
  copySrcParamId?: number;

  /**
   * Parse JSON data into AwspParamDefinition instance
   * @param data - Raw JSON data
   * @returns Validated AwspParamDefinition instance
   * @throws ZodError if validation fails
   */
  static fromJSON(data: unknown): AwspParamDefinition {
    const validated = AwspParamDefinitionSchema.parse(data);
    return Object.assign(new AwspParamDefinition(), validated);
  }

  /**
   * Serialize AwspParamDefinition to JSON
   * @returns Plain object suitable for JSON serialization
   */
  toJSON(): Record<string, unknown> {
    return {
      id: `0x${this.id.toString(16).toUpperCase().padStart(8, '0')}`,
      name: this.name,
      toolPolicies: this.toolPolicies,
      pidType: this.pidType,
      elements: this.serializeField(this.elements),
      description: this.description ?? undefined,
      maxSize: this.maxSize ?? undefined,
      isNeuralNet: this.isNeuralNet ?? undefined,
      isOffloaded: this.isOffloaded ?? undefined,
      isHwAccel: this.isHwAccel ?? undefined,
      isHwAccelEnable: this.isHwAccelEnable ?? undefined,
      isHidden: this.isHidden ?? undefined,
      isReadOnly: this.isReadOnly ?? undefined,
      deprecated: this.deprecated ?? undefined,
      copySrcParamId: this.copySrcParamId ?? undefined,
    };
  }
}

/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {
  BaseColumnSchemaPart,
  type EntityBaseRow,
} from '../../../entity-base.js';
import {EntitySchema} from 'typeorm';
import type {SpfModuleDefinitionRow} from './spf-module-definition.schema.js';
import type {ModuleParameterAttributeRow} from './module-paramater-attribute.schema.js';
import type {CkvParameterPayloadRow} from '../../../usecase-data/module/spf-module-calibration-data.schema.js';
import type {TkvParameterPayloadRow} from '../../../usecase-data/module/spf-module-tag-data.schema.js';
/** Scalar columns only — no relations, no audit fields. Used by overlay fetchers. */
export interface SpfModuleParameterDefinitionBase {
  systemId: number;
  naturalId: number;
  name: string;
  description: string | null;
  maxSize: number | null;
  pidType: string;
  isPersistent: boolean;
  elementsStructure: string;
  isReadOnly: boolean;
  isHidden: boolean | null;
  deprecated: boolean | null;
  toolPolicies: string | null;
  copySrcParamNaturalId: number | null;

  // Foreign key relation
  spfModuleDefinitionSystemId: number;
}

export interface SpfModuleParameterDefinitionRow
  extends EntityBaseRow, SpfModuleParameterDefinitionBase {
  spfModuleDefinition: SpfModuleDefinitionRow;
  parameterAttributes?: ModuleParameterAttributeRow[];
  ckvParameterPayloads?: CkvParameterPayloadRow[];
  tkvParameterPayloads?: TkvParameterPayloadRow[];
}

export const SpfModuleParameterDefinitionSchema =
  new EntitySchema<SpfModuleParameterDefinitionRow>({
    name: 'SpfModuleParameterDefinition',
    tableName: 'spf_module_parameter_definitions',
    columns: {
      ...BaseColumnSchemaPart,
      naturalId: {
        type: 'integer',
        name: 'param_id',
      },
      name: {
        type: 'varchar',
        length: 255,
        name: 'name',
      },
      description: {
        type: 'text',
        nullable: true,
        name: 'description',
      },
      maxSize: {
        type: 'integer',
        name: 'max_size',
        nullable: true,
      },
      pidType: {
        type: 'varchar',
        length: 100,
        name: 'pid_type',
      },
      isPersistent: {
        type: 'boolean',
        name: 'is_persistent',
      },
      elementsStructure: {
        type: 'text',
        name: 'elements_structure',
        nullable: true,
      },
      isReadOnly: {
        type: 'boolean',
        name: 'is_read_only',
      },
      isHidden: {
        type: 'boolean',
        name: 'is_hidden',
        nullable: true,
      },
      deprecated: {
        type: 'boolean',
        name: 'is_deprecated',
        nullable: true,
      },
      toolPolicies: {
        type: 'text',
        nullable: true,
        name: 'tool_policies',
      },
      copySrcParamNaturalId: {
        type: 'integer',
        nullable: true,
        name: 'copy_src_param_id',
      },
      spfModuleDefinitionSystemId: {
        type: 'integer',
        name: 'spf_module_definition_system_id',
        nullable: true,
      },
    },
    relations: {
      spfModuleDefinition: {
        type: 'many-to-one',
        target: 'SpfModuleDefinition',
        inverseSide: 'parameters',
        joinColumn: {
          name: 'spf_module_definition_system_id',
          referencedColumnName: 'systemId',
        },
        onDelete: 'CASCADE',
      },
      parameterAttributes: {
        type: 'one-to-many',
        target: 'ModuleParameterAttribute',
        inverseSide: 'moduleParameterDefinition',
        cascade: ['insert', 'update'],
      },
      ckvParameterPayloads: {
        type: 'one-to-many',
        target: 'CkvParameterPayload',
        inverseSide: 'spfParameter',
      },
      tkvParameterPayloads: {
        type: 'one-to-many',
        target: 'TkvParameterPayload',
        inverseSide: 'spfParameter',
      },
    },
    indices: [
      {
        name: 'idx_module_param_defs_spf_module_def_id',
        columns: ['spfModuleDefinitionSystemId'],
      },
    ],
  });

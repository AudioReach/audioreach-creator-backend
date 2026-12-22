/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {
  BaseColumnSchemaPart,
  type EntityBaseRow,
} from '../../../entity-base.js';
import {EntitySchema} from 'typeorm';
import type {VcpmModuleParameterDefinitionRow} from './vcpm-module-parameter-definition.schema.js';
import type {VcpmInstanceRow} from '../../../usecase-data/subgraph/subgraph-vcpm-data.js';
import type {VcpmModuleAttributeRow} from './vcpm-module-attribute.schema.js';
import type {ArcDbFileRow} from '../../../project-data/arc-db-file.schema.js';

export interface VcpmModuleDefinitionRow extends EntityBaseRow {
  naturalId: number;
  name: string;
  displayName: string | null;
  description: string | null;
  groupName: string | null;
  replacedBy: number | null;
  fileSystemId: number;

  // Relations
  parameters: VcpmModuleParameterDefinitionRow[];
  vcpmInstances?: VcpmInstanceRow[];
  attributes?: VcpmModuleAttributeRow[];
  file?: ArcDbFileRow;
}

export const VcpmModuleDefinitionSchema =
  new EntitySchema<VcpmModuleDefinitionRow>({
    name: 'VcpmModuleDefinition',
    tableName: 'vcpm_module_definitions',
    columns: {
      ...BaseColumnSchemaPart,
      naturalId: {
        type: 'integer',
        name: 'module_definition_id',
      },
      name: {
        type: 'varchar',
        length: 255,
        name: 'name',
      },
      displayName: {
        type: 'varchar',
        length: 255,
        nullable: true,
        name: 'display_name',
      },
      description: {
        type: 'text',
        nullable: true,
        name: 'description',
      },
      groupName: {
        type: 'varchar',
        length: 255,
        nullable: true,
        name: 'group_name',
      },
      replacedBy: {
        type: 'integer',
        nullable: true,
        name: 'replaced_by',
      },
      fileSystemId: {
        type: 'integer',
        name: 'file_system_id',
      },
    },
    relations: {
      parameters: {
        type: 'one-to-many',
        target: 'VcpmModuleParameterDefinition',
        inverseSide: 'vcpmModuleDefinition',
        cascade: ['insert', 'update'],
      },
      vcpmInstances: {
        type: 'one-to-many',
        target: 'VcpmInstance',
        inverseSide: 'vcpmDefinition',
      },
      attributes: {
        type: 'one-to-many',
        target: 'VcpmModuleAttribute',
        inverseSide: 'vcpmModuleDefinition',
        cascade: ['insert', 'update'],
      },
      file: {
        type: 'many-to-one',
        target: 'ArcDbFile',
        joinColumn: {name: 'file_system_id', referencedColumnName: 'systemId'},
        onDelete: 'CASCADE',
      },
    },
  });

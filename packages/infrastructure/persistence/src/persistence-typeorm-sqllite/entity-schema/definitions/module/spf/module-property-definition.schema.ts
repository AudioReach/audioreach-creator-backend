/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {
  BaseColumnSchemaPart,
  type EntityBaseRow,
} from '../../../entity-base.js';
import type {SpfModulePropertiesDataRow} from '../../../usecase-data/module/spf-module-properties-data.js';
import {EntitySchema} from 'typeorm';
import type {ArcDbFileRow} from '../../../project-data/arc-db-file.schema.js';

export interface ModulePropertyRow extends EntityBaseRow {
  fileSystemId: number;
  naturalId: number;
  name: string;
  description: string | null;
  maxSize: number | null;
  propertyCategoryTpe: string;
  propertyStructure: string; // JSON

  // Relations
  spfModulePropertiesData?: SpfModulePropertiesDataRow[];
  file?: ArcDbFileRow;
}

export const ModulePropertyDefinitionSchema =
  new EntitySchema<ModulePropertyRow>({
    name: 'ModulePropertyDefinition',
    tableName: 'module_property_definitions',
    columns: {
      ...BaseColumnSchemaPart,
      fileSystemId: {
        type: 'integer',
        name: 'file_system_id',
      },
      naturalId: {
        type: 'integer',
        name: 'property_id',
      },
      name: {
        type: 'varchar',
        length: 255,
        nullable: true,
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
      propertyCategoryTpe: {
        type: 'varchar',
        length: 255,
        nullable: true,
        name: 'property_category_type',
      },
      propertyStructure: {
        type: 'text',
        name: 'property_structure',
      },
    },
    relations: {
      spfModulePropertiesData: {
        type: 'one-to-many',
        target: 'SpfModulePropertiesData',
        inverseSide: 'propertyDefinition',
      },
      file: {
        type: 'many-to-one',
        target: 'ArcDbFile',
        joinColumn: {name: 'file_system_id', referencedColumnName: 'systemId'},
        onDelete: 'CASCADE',
      },
    },
  });

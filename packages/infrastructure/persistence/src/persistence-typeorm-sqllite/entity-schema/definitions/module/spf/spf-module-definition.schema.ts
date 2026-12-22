/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {
  BaseColumnSchemaPart,
  type EntityBaseRow,
} from '../../../entity-base.js';
import {EntitySchema} from 'typeorm';
import type {ModuleDefinitionMetaDataRow} from './module-definition-meta-data.schema.js';
import type {DataPortGroupRow} from './data-group-definition.schema.js';
import type {ModuleAttributeRow} from './module-attribute.schema.js';
import type {StaticControlPortDefinitionRow} from './static-control-port-definition.schema.js';
import type {SpfModuleParameterDefinitionRow} from './spf-module-parameter-definition.schema.js';
import type {DynamicIntentDefinitionRow} from './dynamic-intent-definition.schema.js';
import type {SpfModuleRow} from '../../../usecase-data/module/spf-module.schema.js';
import type {ModuleDefinitionContainerTypeLinkRow} from './module-definition-container-type-link.schema.js';
import type {ProcessorDefinitionRow} from '../../common/processor-definition.schema.js';

/** Scalar columns only — used by overlay fetchers. */
export interface SpfModuleDefinitionBase {
  systemId: number;
  naturalId: number;
  name: string;
  displayName: string | null;
  description: string | null;
  groupName: string | null;
  replacedBy: number | null;
  builtIn: boolean | null;
  isOffloadable: boolean | null;
  deprecated: boolean | null;
  vocoderModuleType: string | null;
  directionType: string | null;
  mdfModuleType: string | null;
  majorModuleType: string | null;
  buildType: string | null;
  islandFriendly: boolean | null;
  rtmLogCode: number | null;
  hasNeuralNetParam: boolean | null;
  modSearchKeys: string | null;
  stackSize: number | null;
  fileSystemId: number;
  isLoadedAtBootup: boolean;
  processorSystemId: number;
}

export interface SpfModuleDefinitionRow
  extends EntityBaseRow, SpfModuleDefinitionBase {
  description: string | null;
  groupName: string | null;
  replacedBy: number | null;
  builtIn: boolean | null;
  isOffloadable: boolean | null;
  deprecated: boolean | null;
  vocoderModuleType: string | null;
  directionType: string | null;
  mdfModuleType: string | null;
  majorModuleType: string | null;
  buildType: string | null;
  islandFriendly: boolean | null;
  rtmLogCode: number | null;
  hasNeuralNetParam: boolean | null;
  modSearchKeys: string | null;
  metadata: string | null;
  isLoadedAtBootup: boolean;
  processorSystemId: number;

  // Relations
  processor?: ProcessorDefinitionRow;
  metaData?: ModuleDefinitionMetaDataRow;
  dataPortGroups?: DataPortGroupRow[];
  staticPorts?: StaticControlPortDefinitionRow[];
  dynamicIntents?: DynamicIntentDefinitionRow[];
  parameters: SpfModuleParameterDefinitionRow[];
  attributes?: ModuleAttributeRow[];
  containerTypeLinks?: ModuleDefinitionContainerTypeLinkRow[];
  modules?: SpfModuleRow[];
}

export const SpfModuleDefinitionSchema =
  new EntitySchema<SpfModuleDefinitionRow>({
    name: 'SpfModuleDefinition',
    tableName: 'spf_module_definitions',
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
      builtIn: {
        type: 'boolean',
        nullable: true,
        name: 'built_in',
      },
      isOffloadable: {
        type: 'boolean',
        nullable: true,
        name: 'is_offloadable',
      },
      deprecated: {
        type: 'boolean',
        nullable: true,
        name: 'deprecated',
      },
      vocoderModuleType: {
        type: 'varchar',
        length: 50,
        nullable: true,
        name: 'vocoder_module_type',
      },
      directionType: {
        type: 'varchar',
        length: 50,
        nullable: true,
        name: 'direction_type',
      },
      mdfModuleType: {
        type: 'varchar',
        length: 50,
        nullable: true,
        name: 'mdf_module_type',
      },
      majorModuleType: {
        type: 'varchar',
        length: 50,
        nullable: true,
        name: 'major_module_type',
      },
      buildType: {
        type: 'varchar',
        length: 50,
        nullable: true,
        name: 'build_type',
      },
      islandFriendly: {
        type: 'boolean',
        nullable: true,
        name: 'island_friendly',
      },
      rtmLogCode: {
        type: 'int',
        nullable: true,
        name: 'rtm_log_code',
      },
      hasNeuralNetParam: {
        type: 'boolean',
        nullable: true,
        name: 'has_neural_net_param',
      },
      modSearchKeys: {
        type: 'text',
        nullable: true,
        name: 'mod_search_keys',
      },
      stackSize: {
        type: 'integer',
        nullable: true,
        name: 'stack_size',
      },
      fileSystemId: {
        type: 'integer',
        name: 'file_system_id',
      },
      metadata: {
        type: 'text',
        nullable: true,
        name: 'metadata',
      },
      isLoadedAtBootup: {
        name: 'is_loaded_at_bootup',
        type: 'boolean',
        default: false,
      },
      processorSystemId: {
        name: 'processor_system_id',
        type: 'integer',
      },
    },
    relations: {
      processor: {
        type: 'many-to-one',
        target: 'ProcessorDefinition',
        joinColumn: {
          name: 'processor_system_id',
          referencedColumnName: 'systemId',
        },
        onDelete: 'CASCADE',
      },
      metaData: {
        type: 'one-to-one',
        target: 'ModuleDefinitionMetaData',
        inverseSide: 'moduleDefinition',
        joinColumn: {
          name: 'module_definition_system_id',
          referencedColumnName: 'systemId',
        },
        cascade: ['insert', 'update'],
      },
      dataPortGroups: {
        type: 'one-to-many',
        target: 'DataPortGroup',
        inverseSide: 'moduleDefinition',
        cascade: ['insert', 'update'],
      },
      staticPorts: {
        type: 'one-to-many',
        target: 'StaticControlPortDefinition',
        inverseSide: 'moduleDefinition',
        cascade: ['insert', 'update'],
      },
      dynamicIntents: {
        type: 'one-to-many',
        target: 'DynamicIntentDefinition',
        inverseSide: 'moduleDefinition',
        cascade: ['insert', 'update'],
      },
      parameters: {
        type: 'one-to-many',
        target: 'SpfModuleParameterDefinition',
        inverseSide: 'spfModuleDefinition',
        cascade: ['insert', 'update'],
      },
      attributes: {
        type: 'one-to-many',
        target: 'ModuleAttribute',
        inverseSide: 'moduleDefinition',
        cascade: ['insert', 'update'],
      },
      containerTypeLinks: {
        type: 'one-to-many',
        target: 'ModuleDefinitionContainerTypeLink',
        inverseSide: 'moduleDefinition',
      },
      modules: {
        type: 'one-to-many',
        target: 'SpfModule',
        inverseSide: 'definition',
      },
    },
  });

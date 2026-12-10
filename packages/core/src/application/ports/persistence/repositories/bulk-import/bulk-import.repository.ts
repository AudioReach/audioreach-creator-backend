/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {
  SpfModule,
  Container,
  DataLink,
  ControlLink,
  KeyDefinition,
  ProcessorDefinition,
  Subgraph,
  ContainerType,
  UseCase,
  SpfModuleDefinition,
  BulkInsertResult,
  Subsystem,
  VcpmModuleDefinition,
  TagDefinition,
  SubgraphPropertyDefinition,
  PropertyDefinition,
  DriverModule,
  DriverModuleDefinition,
  ModuleManagerData,
  ConfigurationData,
  EntityReviewedAt,
} from '@arc/core';

export interface DriverPropertyDefinitionData {
  systemId: number;
  fileSystemId: number;
  naturalId: number;
  name: string;
  description?: string;
  maxSize?: number;
  propertyStructure: string;
}

/**
 * Repository interface for bulk import operations. Failure of any insertion results in upload-file failure.
 */
export interface BulkImportRepository {
  /**
   * Inserts SPF module instances in bulk, including CKV, TKV, and related entities.
   *
   * @param items - SPF modules with pre-assigned systemIds
   * @returns Promise resolving to the bulk insert result indicating success and any failed entities
   */
  insertSpfModules(items: SpfModule[]): Promise<BulkInsertResult>;

  /**
   * Inserts container rows in bulk.
   *
   * @param items - Containers with pre-assigned systemIds
   * @returns Promise resolving to the bulk insert result indicating success and any failed entities
   */
  insertContainers(items: readonly Container[]): Promise<BulkInsertResult>;

  /**
   * Inserts subgraph rows in bulk.
   *
   * @param items - Subgraphs with pre-assigned systemIds
   * @returns Promise resolving to the bulk insert result indicating success and any failed entities
   */
  insertSubgraphs(items: readonly Subgraph[]): Promise<BulkInsertResult>;

  /**
   * Inserts subsystem node rows in bulk, including data ports, control ports, and filtered keys.
   *
   * @param items - Subsystem nodes with pre-assigned systemIds
   * @returns Promise resolving to the bulk insert result indicating success and any failed entities
   */
  insertSubsystems(items: readonly Subsystem[]): Promise<BulkInsertResult>;

  /**
   * Inserts data link rows in bulk.
   * Links are inserted after modules so that referenced systemIds already exist.
   *
   * @param items - Data links with pre-assigned systemIds
   * @returns Promise resolving to the bulk insert result indicating success and any failed entities
   */
  insertDataLinks(items: readonly DataLink[]): Promise<BulkInsertResult>;

  /**
   * Inserts control link rows in bulk.
   * Links are inserted after modules so that referenced systemIds already exist.
   *
   * @param items - Control links with pre-assigned systemIds
   * @returns Promise resolving to the bulk insert result indicating success and any failed entities
   */
  insertControlLinks(items: readonly ControlLink[]): Promise<BulkInsertResult>;

  /**
   * Inserts SCLU-sourced intents for control ports, skipping duplicates.
   * Called after insertControlLinks to seed per-port intents extracted from
   * the ACDB SCLU section, which may differ from SPF module port intents.
   *
   * @param portIntents - Map of controlPortSystemId → intent natural IDs
   * @param fileSystemId - File system ID for ID generation
   */
  insertControlLinkIntents(
    portIntents: Map<number, number[]>,
    fileSystemId: number,
  ): Promise<void>;

  /**
   * Inserts use case rows in bulk, including their associated KeyVectors.
   *
   * @param items - UseCases with pre-assigned systemIds
   * @returns Promise resolving to the bulk insert result indicating success and any failed entities
   */
  insertUseCases(items: readonly UseCase[]): Promise<BulkInsertResult>;

  /**
   * Inserts SPF module definition rows in bulk, including parameters, ports, and intents.
   *
   * @param items - SPF module definitions with pre-assigned systemIds
   * @returns Promise resolving to the bulk insert result indicating success and any failed entities
   */
  insertSpfModuleDefinitions(
    items: readonly SpfModuleDefinition[],
  ): Promise<BulkInsertResult>;

  /**
   * Inserts driver module definition rows in bulk, including parameters.
   *
   * @param items - Driver module definitions with pre-assigned systemIds
   * @returns Promise resolving to the bulk insert result indicating success and any failed entities
   */
  insertDriverModuleDefinitions(
    items: readonly DriverModuleDefinition[],
  ): Promise<BulkInsertResult>;

  /**
   * Inserts driver module instances in bulk, including DKV calibration data.
   *
   * @param items - Driver modules with pre-assigned systemIds
   * @returns Promise resolving to the bulk insert result indicating success and any failed entities
   */
  insertDriverModules(
    items: readonly DriverModule[],
  ): Promise<BulkInsertResult>;

  /**
   * Inserts key definition rows in bulk, including value definitions.
   *
   * @param items - Key definitions with pre-assigned systemIds
   * @returns Promise resolving to the bulk insert result indicating success and any failed entities
   */
  insertKeyDefinitions(
    items: readonly KeyDefinition[],
  ): Promise<BulkInsertResult>;

  /**
   * Inserts processor definition rows in bulk.
   *
   * @param items - Processor definitions with pre-assigned systemIds
   * @returns Promise resolving to the bulk insert result indicating success and any failed entities
   */
  insertProcessorDefinitions(
    items: readonly ProcessorDefinition[],
  ): Promise<BulkInsertResult>;

  /**
   * Inserts container type definition rows in bulk.
   *
   * @param items - Container type definitions with pre-assigned systemIds
   * @returns Promise resolving to the bulk insert result indicating success and any failed entities
   */
  insertContainerTypeDefinitions(
    items: readonly ContainerType[],
  ): Promise<BulkInsertResult>;

  /**
   * Inserts VCPM module definition rows in bulk, including parameters and attributes.
   *
   * @param items - VCPM module definitions with pre-assigned systemIds
   * @returns Promise resolving to the bulk insert result indicating success and any failed entities
   */
  insertVcpmModuleDefinitions(
    items: readonly VcpmModuleDefinition[],
  ): Promise<BulkInsertResult>;

  /**
   * Inserts tag definition rows in bulk, including key links.
   *
   * @param items - Tag definitions with pre-assigned systemIds
   * @returns Promise resolving to the bulk insert result indicating success and any failed entities
   */
  insertTagDefinitions(
    items: readonly TagDefinition[],
  ): Promise<BulkInsertResult>;

  /**
   * Inserts subgraph property definition rows in bulk.
   *
   * @param items - Subgraph property definitions with pre-assigned systemIds
   * @returns Promise resolving to the bulk insert result indicating success and any failed entities
   */
  insertSubgraphPropertyDefinitions(
    items: readonly SubgraphPropertyDefinition[],
  ): Promise<BulkInsertResult>;

  /**
   * Inserts container property definition rows in bulk.
   *
   * @param items - Container property definitions with pre-assigned systemIds
   * @returns Promise resolving to the bulk insert result indicating success and any failed entities
   */
  insertContainerPropertyDefinitions(
    items: readonly PropertyDefinition[],
  ): Promise<BulkInsertResult>;

  /**
   * Inserts driver property definition rows in bulk.
   *
   * @param items - Driver property definitions with pre-assigned systemIds
   * @returns Promise resolving to the bulk insert result indicating success and any failed entities
   */
  insertDriverPropertyDefinitions(
    items: readonly DriverPropertyDefinitionData[],
  ): Promise<BulkInsertResult>;

  /**
   * Inserts module manager data rows in bulk.
   *
   * @param items - Module manager data with pre-assigned systemIds
   * @returns Promise resolving to the bulk insert result indicating success and any failed entities
   */
  insertModuleManagerData(
    items: readonly ModuleManagerData[],
  ): Promise<BulkInsertResult>;

  /**
   * Inserts the configuration row for a file (portStrategy, defaultProcessorDomain, rtc, alsaLib).
   *
   * @param fileSystemId - The file system ID this configuration belongs to
   * @param systemId - Pre-assigned system ID for the configuration row
   * @param data - Parsed configuration data from configuration.json
   */
  insertConfiguration(
    fileSystemId: number,
    systemId: number,
    data: ConfigurationData,
  ): Promise<void>;

  /**
   * Inserts reviewed-at metadata rows for usecases, subgraphs, and modules.
   * These rows are sourced from ui-metadata.json in the AWSP file.
   *
   * @param items - Reviewed-at entries with entity type, entity system ID, and timestamp
   */
  insertEntityReviewedAt(
    items: readonly EntityReviewedAt[],
  ): Promise<BulkInsertResult>;
}

/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {ENTITY_TYPE, type EntityType} from '../../../shared/entity-type.js';

/**
 * Catalog of named insert-failure templates.
 *
 * Every entry maps a symbolic type to a stable `code` (grep-able as `ARC-INSERT-*`),
 * a human-readable rule `name` (surfaced in DATA_LOSS acknowledgment UI), and the
 * `entityType` the failure impacts. All entries produce WARNING-severity DATA_LOSS
 * ValidationIssues via `newInsertFailureIssue()`.
 *
 * Extend this catalog rather than fabricating one-off issue literals in bulk-inserters.
 */
export const INSERT_FAILURE = {
  // Definition-layer entities (AWSP)
  KeyDefinitionInsertFailed: {
    code: 'ARC-INSERT-KEYDEF-001',
    name: 'Key Definition Insert Failed',
    entityType: ENTITY_TYPE.KeyDefinition,
  },
  TagDefinitionInsertFailed: {
    code: 'ARC-INSERT-TAGDEF-001',
    name: 'Tag Definition Insert Failed',
    entityType: ENTITY_TYPE.TagDefinition,
  },
  ProcessorDefinitionInsertFailed: {
    code: 'ARC-INSERT-PROCDEF-001',
    name: 'Processor Definition Insert Failed',
    entityType: ENTITY_TYPE.ProcessorDefinition,
  },
  ContainerTypeInsertFailed: {
    code: 'ARC-INSERT-CTYPE-001',
    name: 'Container Type Insert Failed',
    entityType: ENTITY_TYPE.ContainerType,
  },
  SpfModuleDefinitionInsertFailed: {
    code: 'ARC-INSERT-MODDEF-001',
    name: 'SPF Module Definition Insert Failed',
    entityType: ENTITY_TYPE.SpfModuleDefinition,
  },
  DriverModuleDefinitionInsertFailed: {
    code: 'ARC-INSERT-DRVDEF-001',
    name: 'Driver Module Definition Insert Failed',
    entityType: ENTITY_TYPE.DriverModuleDefinition,
  },
  VcpmModuleDefinitionInsertFailed: {
    code: 'ARC-INSERT-VCPMDEF-001',
    name: 'VCPM Module Definition Insert Failed',
    entityType: ENTITY_TYPE.VcpmModuleDefinition,
  },
  SubgraphPropertyDefinitionInsertFailed: {
    code: 'ARC-INSERT-SGPROP-001',
    name: 'Subgraph Property Definition Insert Failed',
    entityType: ENTITY_TYPE.SubgraphPropertyDefinition,
  },
  ContainerPropertyDefinitionInsertFailed: {
    code: 'ARC-INSERT-CPROP-001',
    name: 'Container Property Definition Insert Failed',
    entityType: ENTITY_TYPE.ContainerPropertyDefinition,
  },
  DriverPropertyDefinitionInsertFailed: {
    code: 'ARC-INSERT-DRVPROP-001',
    name: 'Driver Property Definition Insert Failed',
    entityType: ENTITY_TYPE.DriverPropertyDefinition,
  },
  ModuleManagerDataInsertFailed: {
    code: 'ARC-INSERT-MMGR-001',
    name: 'Module Manager Data Insert Failed',
    entityType: ENTITY_TYPE.ModuleManagerData,
  },
  // Graph entities (ACDB)
  SubgraphInsertFailed: {
    code: 'ARC-INSERT-SG-001',
    name: 'Subgraph Insert Failed',
    entityType: ENTITY_TYPE.Subgraph,
  },
  ContainerInsertFailed: {
    code: 'ARC-INSERT-CTR-001',
    name: 'Container Insert Failed',
    entityType: ENTITY_TYPE.Container,
  },
  ContainerWithoutSubgraphModulesNotKept: {
    code: 'ARC-INSERT-CTR-002',
    name: 'Container Without Modules In Subgraph Not Kept',
    entityType: ENTITY_TYPE.Container,
  },
  SpfModuleInsertFailed: {
    code: 'ARC-INSERT-MOD-001',
    name: 'SPF Module Insert Failed',
    entityType: ENTITY_TYPE.SpfModule,
  },
  SubsystemInsertFailed: {
    code: 'ARC-INSERT-SUBSYS-001',
    name: 'Subsystem Insert Failed',
    entityType: ENTITY_TYPE.Subsystem,
  },
  DriverModuleInsertFailed: {
    code: 'ARC-INSERT-DRVMOD-001',
    name: 'Driver Module Insert Failed',
    entityType: ENTITY_TYPE.DriverModule,
  },
  DataLinkInsertFailed: {
    code: 'ARC-INSERT-LINK-001',
    name: 'Data Link Insert Failed',
    entityType: ENTITY_TYPE.DataLink,
  },
  ControlLinkInsertFailed: {
    code: 'ARC-INSERT-CTLLINK-001',
    name: 'Control Link Insert Failed',
    entityType: ENTITY_TYPE.ControlLink,
  },
  UseCaseInsertFailed: {
    code: 'ARC-INSERT-UC-001',
    name: 'Use Case Insert Failed',
    entityType: ENTITY_TYPE.UseCase,
  },
  // Source data the upload cannot represent, so it is not imported
  UseCaseWithoutKeysNotImported: {
    code: 'ARC-INSERT-UC-002',
    name: 'Use Case Without Keys Not Imported',
    entityType: ENTITY_TYPE.UseCase,
  },
  DuplicateUseCaseAliasNotImported: {
    code: 'ARC-INSERT-UC-003',
    name: 'Duplicate Use Case Alias Not Imported',
    entityType: ENTITY_TYPE.UseCase,
  },
  SubgraphOfKeylessUseCaseNotImported: {
    code: 'ARC-INSERT-SG-002',
    name: 'Subgraph Of Keyless Use Case Not Imported',
    entityType: ENTITY_TYPE.Subgraph,
  },
  DataLinkToKeylessSubgraphNotImported: {
    code: 'ARC-INSERT-LINK-002',
    name: 'Data Link To Removed Subgraph Not Imported',
    entityType: ENTITY_TYPE.DataLink,
  },
  ControlLinkToKeylessSubgraphNotImported: {
    code: 'ARC-INSERT-CTLLINK-002',
    name: 'Control Link To Removed Subgraph Not Imported',
    entityType: ENTITY_TYPE.ControlLink,
  },
  TagDataWithoutDefinitionNotImported: {
    code: 'ARC-INSERT-TAGDEF-002',
    name: 'Tag Data Without Definition Not Imported',
    entityType: ENTITY_TYPE.TagDefinition,
  },
  SpfParameterNotImported: {
    code: 'ARC-INSERT-SG-003',
    name: 'SPF Parameter Not Imported',
    entityType: ENTITY_TYPE.Subgraph,
  },
  HwAccelSubgraphInfoNotDerived: {
    code: 'ARC-INSERT-SG-004',
    name: 'Hardware Acceleration Info Not Derived From Definitions',
    entityType: ENTITY_TYPE.Subgraph,
  },
  VcpmConfigNonVoiceTagNotKept: {
    code: 'ARC-INSERT-SG-005',
    name: 'VCPM Config Non-Voice Tag Not Kept',
    entityType: ENTITY_TYPE.Subgraph,
  },
  ControlLinkDuplicatePropertyNotKept: {
    code: 'ARC-INSERT-CTLLINK-003',
    name: 'Duplicate Control Link Property Not Kept',
    entityType: ENTITY_TYPE.ControlLink,
  },
} as const satisfies Record<
  string,
  {code: string; name: string; entityType: EntityType}
>;

export type InsertFailureType = keyof typeof INSERT_FAILURE;

/** An entity type that the upload inserts and so has a catalog entry. */
export type InsertedEntityType =
  (typeof INSERT_FAILURE)[InsertFailureType]['entityType'];

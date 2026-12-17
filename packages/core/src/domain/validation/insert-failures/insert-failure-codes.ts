/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {ENTITY_TYPE, type EntityType} from '../../../shared/entity-type.js';
import {ISSUE_CODE} from '../../../shared/issues/operational-codes.js';
import type {IssueFactCode} from '../../issues/issue-context-map.js';

/**
 * The ARC-INSERT-* code of each entity type the upload inserts.
 *
 * Each code is declared like every other issue code (`ISSUE_CODE`, its
 * `IssueContextMap` row, its templates); this catalog only says which code
 * a refused row of each entity type gets. `insertFailureFact()` reads it.
 */
export const INSERT_FAILURE = {
  // Definition-layer entities (AWSP)
  [ENTITY_TYPE.KeyDefinition]: ISSUE_CODE.INSERT_FAILURE_KEY_DEFINITION,
  [ENTITY_TYPE.TagDefinition]: ISSUE_CODE.INSERT_FAILURE_TAG_DEFINITION,
  [ENTITY_TYPE.ProcessorDefinition]:
    ISSUE_CODE.INSERT_FAILURE_PROCESSOR_DEFINITION,
  [ENTITY_TYPE.ContainerType]: ISSUE_CODE.INSERT_FAILURE_CONTAINER_TYPE,
  [ENTITY_TYPE.SpfModuleDefinition]:
    ISSUE_CODE.INSERT_FAILURE_SPF_MODULE_DEFINITION,
  [ENTITY_TYPE.DriverModuleDefinition]:
    ISSUE_CODE.INSERT_FAILURE_DRIVER_MODULE_DEFINITION,
  [ENTITY_TYPE.VcpmModuleDefinition]:
    ISSUE_CODE.INSERT_FAILURE_VCPM_MODULE_DEFINITION,
  [ENTITY_TYPE.SubgraphPropertyDefinition]:
    ISSUE_CODE.INSERT_FAILURE_SUBGRAPH_PROPERTY_DEFINITION,
  [ENTITY_TYPE.ContainerPropertyDefinition]:
    ISSUE_CODE.INSERT_FAILURE_CONTAINER_PROPERTY_DEFINITION,
  [ENTITY_TYPE.DriverPropertyDefinition]:
    ISSUE_CODE.INSERT_FAILURE_DRIVER_PROPERTY_DEFINITION,
  [ENTITY_TYPE.ModuleManagerData]:
    ISSUE_CODE.INSERT_FAILURE_MODULE_MANAGER_DATA,
  // Graph entities (ACDB)
  [ENTITY_TYPE.Subgraph]: ISSUE_CODE.INSERT_FAILURE_SUBGRAPH,
  [ENTITY_TYPE.Container]: ISSUE_CODE.INSERT_FAILURE_CONTAINER,
  [ENTITY_TYPE.SpfModule]: ISSUE_CODE.INSERT_FAILURE_SPF_MODULE,
  [ENTITY_TYPE.Subsystem]: ISSUE_CODE.INSERT_FAILURE_SUBSYSTEM,
  [ENTITY_TYPE.DriverModule]: ISSUE_CODE.INSERT_FAILURE_DRIVER_MODULE,
  [ENTITY_TYPE.DataLink]: ISSUE_CODE.INSERT_FAILURE_DATA_LINK,
  [ENTITY_TYPE.ControlLink]: ISSUE_CODE.INSERT_FAILURE_CONTROL_LINK,
  [ENTITY_TYPE.UseCase]: ISSUE_CODE.INSERT_FAILURE_USE_CASE,
} as const satisfies Partial<Record<EntityType, IssueFactCode>>;

/** An entity type that the upload inserts and so has an ARC-INSERT-* code. */
export type InsertedEntityType = keyof typeof INSERT_FAILURE;

/** One ARC-INSERT-* code. */
export type InsertFailureCode = (typeof INSERT_FAILURE)[InsertedEntityType];

/** An inserted entity type other than a link; links are named by their ends. */
export type InsertedRowEntityType = Exclude<
  InsertedEntityType,
  typeof ENTITY_TYPE.DataLink | typeof ENTITY_TYPE.ControlLink
>;

/** The ARC-INSERT-* code of an entity type other than a link. */
export type RowInsertFailureCode =
  (typeof INSERT_FAILURE)[InsertedRowEntityType];

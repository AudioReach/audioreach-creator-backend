/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

/**
 * Why the DB refused a row, which child part of the aggregate it was, and
 * whether the entity is in the DB.
 * Kept in the domain because the ARC-INSERT-* issue context reads
 * them; the bulk-import port re-exports them for the inserters.
 */

/** Why the DB refused a row. Set by the inserter with `classifyDbError()`. */
export const INSERT_FAILURE_REASON = {
  /** The row has the same unique value as a row already inserted. */
  DUPLICATE: 'DUPLICATE',
  /** The row refers to a row that is not in the DB. */
  MISSING_REFERENCE: 'MISSING_REFERENCE',
  /** A value of the row is empty or outside what the DB allows. */
  INVALID_VALUE: 'INVALID_VALUE',
  /** Any other refusal. */
  UNKNOWN: 'UNKNOWN',
} as const;
export type InsertFailureReason =
  (typeof INSERT_FAILURE_REASON)[keyof typeof INSERT_FAILURE_REASON];

/**
 * What a refused row means for its entity. Set from
 * `BulkInsertError.parentSaved`; a word because issue params hold only
 * strings and numbers.
 */
export const INSERT_FAILURE_OUTCOME = {
  /** The entity's own row was refused; the entity is not in the DB. */
  NOT_LOADED: 'NOT_LOADED',
  /** The entity is in the DB; only some of its child rows were refused. */
  MISSING_DATA: 'MISSING_DATA',
} as const;
export type InsertFailureOutcome =
  (typeof INSERT_FAILURE_OUTCOME)[keyof typeof INSERT_FAILURE_OUTCOME];

/**
 * The child part of an aggregate whose row was refused. One value per child
 * insert step of the inserters.
 */
export const INSERT_FAILURE_PART = {
  // SPF modules and subsystems
  /** A data port of a module or a subsystem. */
  DATA_PORT: 'DATA_PORT',
  /** A control port of a module or a subsystem. */
  CONTROL_PORT: 'CONTROL_PORT',
  /** An intent of a module's control port. */
  INTENT: 'INTENT',
  /** A tag of a module. */
  MODULE_TAG: 'MODULE_TAG',
  /** A CKV of a module. */
  CKV: 'CKV',
  /** A CKV data row of a module: a CKV value or a CKV parameter payload. */
  CKV_DATA: 'CKV_DATA',
  /** A TKV of a module, or one of its values. */
  TKV: 'TKV',
  /** A TKV parameter payload of a module. */
  TKV_DATA: 'TKV_DATA',
  /** A filtered key of a subsystem. */
  FILTERED_KEY: 'FILTERED_KEY',
  // Driver modules
  /** A DKV of a driver module, or one of its values. */
  DKV: 'DKV',
  /** A DKV parameter payload of a driver module. */
  DKV_DATA: 'DKV_DATA',
  // Containers and subgraphs
  /** A property data row of a container or a subgraph. */
  PROPERTY_DATA: 'PROPERTY_DATA',
  /** A VCPM module instance of a subgraph. */
  VCPM_INSTANCE: 'VCPM_INSTANCE',
  /** A VCPM CKV of a subgraph, or one of its values. */
  VCPM_CKV: 'VCPM_CKV',
  /** A VCPM parameter payload of a subgraph. */
  VCPM_CKV_DATA: 'VCPM_CKV_DATA',
  /** An SGKV of a subgraph, or one of its values. */
  SGKV: 'SGKV',
  // Key and tag definitions
  /** A value of a key definition. */
  KEY_VALUE: 'KEY_VALUE',
  /** The link from a tag definition to one of its keys. */
  TAG_KEY: 'TAG_KEY',
  // Module definitions (SPF, driver and VCPM)
  /** A parameter definition of a module definition. */
  PARAMETER_DEFINITION: 'PARAMETER_DEFINITION',
  /** An attribute of a module definition. */
  MODULE_ATTRIBUTE: 'MODULE_ATTRIBUTE',
  /** A data port group of an SPF module definition. */
  DATA_PORT_GROUP: 'DATA_PORT_GROUP',
  /** A data port definition of an SPF module definition. */
  DATA_PORT_DEFINITION: 'DATA_PORT_DEFINITION',
  /** A static control port definition of an SPF module definition. */
  CONTROL_PORT_DEFINITION: 'CONTROL_PORT_DEFINITION',
  /** A static intent definition of an SPF module definition. */
  STATIC_INTENT_DEFINITION: 'STATIC_INTENT_DEFINITION',
  /** A dynamic intent definition of an SPF module definition. */
  DYNAMIC_INTENT_DEFINITION: 'DYNAMIC_INTENT_DEFINITION',
  /** The link from an SPF module definition to a container type it supports. */
  SUPPORTED_CONTAINER_TYPE: 'SUPPORTED_CONTAINER_TYPE',
  // Use cases
  /** A key-value pair of a use case's GKV. */
  GKV: 'GKV',
  /** The link from a use case to one of its subgraphs. */
  SUBGRAPH: 'SUBGRAPH',
  /** A pair of connected subgraphs of a use case. */
  SUBGRAPH_CONNECTION: 'SUBGRAPH_CONNECTION',
  /** A category of a use case. */
  CATEGORY: 'CATEGORY',
  // Links
  /** A subsystem data link of a data link. */
  SUBSYSTEM_DATA_LINK: 'SUBSYSTEM_DATA_LINK',
  /** A subsystem control link of a control link. */
  SUBSYSTEM_CONTROL_LINK: 'SUBSYSTEM_CONTROL_LINK',
} as const;
export type InsertFailurePart =
  (typeof INSERT_FAILURE_PART)[keyof typeof INSERT_FAILURE_PART];

/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {LegacyIssue} from './issue.js';
import {IssueSeverity, IssueCategory} from './severity.js';
import type {LegacyImpactedEntity} from './impacted-entity.js';
import type {EntityType} from '../entity-type.js';
import {ENTITY_TYPE} from '../entity-type.js';
import type {LegacyFixOption} from './fix-option.js';
import {ISSUE_CODE} from './operational-codes.js';

/**
 * Factory functions for constructing operational Issues.
 *
 * Named IssueFactory (not Issue.notFound) because Issue is a type — TypeScript
 * cannot attach static methods to an interface.
 *
 * Ship-in-v1 set: notFound, dbError, parseError, dataLoss. Extend as new
 * operational categories emerge. Design §2.6, FR-4.6.
 */
export const IssueFactory = {
  linkClassificationInvalid(code: string, message: string): LegacyIssue {
    return {
      code,
      message,
      severity: IssueSeverity.Error,
    };
  },

  notFound(
    entityType: EntityType,
    systemId: number,
    displayName?: string,
  ): LegacyIssue {
    return {
      code: ISSUE_CODE.ENTITY_NOT_FOUND,
      message: `${entityType} not found (systemId: ${systemId})`,
      severity: IssueSeverity.Error,
      impactedEntity: {
        entityType,
        systemId,
        ...(displayName && {displayName}),
      },
    };
  },

  dbError(message: string, impactedEntity?: LegacyImpactedEntity): LegacyIssue {
    return {
      code: ISSUE_CODE.DB_QUERY_FAILED,
      message,
      severity: IssueSeverity.Error,
      ...(impactedEntity && {impactedEntity}),
    };
  },

  parseError(code: string, message: string): LegacyIssue {
    return {
      code,
      message,
      severity: IssueSeverity.Error,
    };
  },

  dataLoss(
    code: string,
    message: string,
    impactedEntity: LegacyImpactedEntity,
    fixOptions?: LegacyFixOption[],
  ): LegacyIssue {
    return {
      code,
      message,
      severity: IssueSeverity.Warning,
      category: IssueCategory.DataLoss,
      impactedEntity,
      ...(fixOptions && fixOptions.length > 0 && {fixOptions}),
    };
  },

  containerTypeIncompatible(
    containerSystemId: number,
    containerTypeSystemId: number | null,
    allowedTypeIds: number[],
  ): LegacyIssue {
    return {
      code: ISSUE_CODE.MOD_CONTAINER_TYPE_INCOMPATIBLE,
      message:
        `Container ${containerSystemId} has type ${containerTypeSystemId ?? 'unknown'} ` +
        `which is not in the module definition's allowed types: [${allowedTypeIds.join(', ')}].`,
      severity: IssueSeverity.Error,
      impactedEntity: {
        entityType: ENTITY_TYPE.Container,
        systemId: containerSystemId,
      },
    };
  },

  containerPropMismatch(containerSystemId: number): LegacyIssue {
    return {
      code: ISSUE_CODE.MOD_CONTAINER_PROP_MISMATCH,
      message:
        `Container ${containerSystemId} has properties that do not match the current ` +
        `container (excluding stack size). Move the module to a container with identical ` +
        `non-structural properties, or use an empty container ID to auto-create one.`,
      severity: IssueSeverity.Error,
      impactedEntity: {
        entityType: ENTITY_TYPE.Container,
        systemId: containerSystemId,
      },
    };
  },

  moduleInImportedSubgraph(moduleSystemId: number): LegacyIssue {
    return {
      code: ISSUE_CODE.MOD_SUBGRAPH_IMPORTED,
      message: `SPF module ${moduleSystemId} belongs to an imported subgraph.`,
      severity: IssueSeverity.Error,
      impactedEntity: {
        entityType: ENTITY_TYPE.SpfModule,
        systemId: moduleSystemId,
      },
    };
  },

  subsystemNotEmpty(subsystemSystemId: number): LegacyIssue {
    return {
      code: ISSUE_CODE.SS_NOT_EMPTY,
      message: 'Subsystem is not empty — remove all children before deleting.',
      severity: IssueSeverity.Error,
      impactedEntity: {
        entityType: ENTITY_TYPE.Subsystem,
        systemId: subsystemSystemId,
      },
    };
  },

  duplicateSubsystemName(
    name: string,
    conflictingSubsystemSystemId: number,
  ): LegacyIssue {
    return {
      code: ISSUE_CODE.SS_DUPLICATE_NAME,
      message: `Subsystem name '${name}' is already in use.`,
      severity: IssueSeverity.Error,
      impactedEntity: {
        entityType: ENTITY_TYPE.Subsystem,
        systemId: conflictingSubsystemSystemId,
        displayName: name,
      },
    };
  },

  circularSubsystemHierarchy(
    componentSystemId: number,
    targetSystemId: number,
  ): LegacyIssue {
    return {
      code: ISSUE_CODE.SS_CIRCULAR_HIERARCHY,
      message: `Moving subsystem ${componentSystemId} under ${targetSystemId} would create a circular hierarchy.`,
      severity: IssueSeverity.Error,
      impactedEntity: {
        entityType: ENTITY_TYPE.Subsystem,
        systemId: componentSystemId,
      },
    };
  },

  duplicateChildComponent(
    componentSystemId: number,
    subsystemSystemId: number,
  ): LegacyIssue {
    return {
      code: ISSUE_CODE.SS_DUPLICATE_CHILD,
      message: `Component ${componentSystemId} is already a child of subsystem ${subsystemSystemId}.`,
      severity: IssueSeverity.Error,
      impactedEntity: {
        entityType: ENTITY_TYPE.Subsystem,
        systemId: subsystemSystemId,
      },
    };
  },

  duplicateRootMove(
    entityType: EntityType,
    componentSystemId: number,
  ): LegacyIssue {
    return {
      code: ISSUE_CODE.SS_DUPLICATE_ROOT_MOVE,
      message: `Component ${componentSystemId} is already at root and cannot be moved to root.`,
      severity: IssueSeverity.Error,
      impactedEntity: {
        entityType,
        systemId: componentSystemId,
      },
    };
  },

  partialSubsystemConnection(
    entityType: EntityType,
    componentSystemId: number,
  ): LegacyIssue {
    return {
      code: ISSUE_CODE.SS_PARTIAL_CONNECTION,
      message: `${entityType} ${componentSystemId} has a partial module-to-module subsystem connection and cannot be moved.`,
      severity: IssueSeverity.Error,
      impactedEntity: {
        entityType,
        systemId: componentSystemId,
      },
    };
  },

  portCountExceedsDefinition(
    portDirection: string,
    requested: number,
    max: number,
    moduleSystemId: number,
  ): LegacyIssue {
    return {
      code: ISSUE_CODE.MOD_PORT_COUNT_EXCEEDS_DEFINITION,
      message:
        `Requested ${portDirection.toLowerCase()} port count ${requested} exceeds ` +
        `module definition limit ${max}.`,
      severity: IssueSeverity.Error,
      impactedEntity: {
        entityType: ENTITY_TYPE.SpfModule,
        systemId: moduleSystemId,
      },
    };
  },

  portCountDecreaseBlocked(
    portSystemId: number,
    portEntityType: EntityType,
    linkSystemIds: number[],
  ): LegacyIssue {
    return {
      code: ISSUE_CODE.MOD_PORT_COUNT_DECREASE_BLOCKED,
      message:
        `Cannot remove port ${portSystemId} — it has ${linkSystemIds.length} active ` +
        `link(s) attached (linkSystemIds: [${linkSystemIds.join(', ')}]). ` +
        `Delete the link(s) first.`,
      severity: IssueSeverity.Error,
      impactedEntity: {entityType: portEntityType, systemId: portSystemId},
    };
  },

  noAvailableIntents(
    moduleSystemId: number,
    toAdd: number,
    available: number,
  ): LegacyIssue {
    return {
      code: ISSUE_CODE.MOD_NO_AVAILABLE_INTENTS,
      message:
        `Cannot add ${toAdd} control port(s) — only ${available} dynamic intent(s) ` +
        `are available (all others are already allocated). Free up intents first.`,
      severity: IssueSeverity.Error,
      impactedEntity: {
        entityType: ENTITY_TYPE.SpfModule,
        systemId: moduleSystemId,
      },
    };
  },

  portCountBelowStaticMinimum(
    moduleSystemId: number,
    requested: number,
    staticCount: number,
  ): LegacyIssue {
    return {
      code: ISSUE_CODE.MOD_PORT_COUNT_BELOW_STATIC_MINIMUM,
      message:
        `Requested port count ${requested} is below the module's static port count ` +
        `${staticCount}. Static ports are fixed by the module definition and cannot be removed.`,
      severity: IssueSeverity.Error,
      impactedEntity: {
        entityType: ENTITY_TYPE.SpfModule,
        systemId: moduleSystemId,
      },
    };
  },

  paramPayloadNotFound(paramSystemId: number): LegacyIssue {
    return {
      code: ISSUE_CODE.PARAM_PAYLOAD_NOT_FOUND,
      message: `Parameter ${paramSystemId}: no existing payload row (update-only)`,
      severity: IssueSeverity.Error,
    };
  },

  paramReadOnly(paramSystemId: number): LegacyIssue {
    return {
      code: ISSUE_CODE.PARAM_READ_ONLY,
      message: `Parameter ${paramSystemId}: parameter is read-only`,
      severity: IssueSeverity.Error,
    };
  },

  paramNotCalibratable(
    paramSystemId: number,
    paramName?: string,
    paramId?: number,
  ): LegacyIssue {
    const idSuffix =
      paramId === undefined ? '' : ` (0x${paramId.toString(16)})`;
    const label = paramName
      ? `'${paramName}'${idSuffix}`
      : String(paramSystemId);
    return {
      code: ISSUE_CODE.PARAM_NOT_CALIBRATABLE,
      message: `Parameter ${label} does not support the CALIBRATION tool policy and cannot be added to CKVs`,
      severity: IssueSeverity.Error,
      impactedEntity: {
        entityType: ENTITY_TYPE.SpfModuleParameterDefinition,
        systemId: paramSystemId,
        ...(paramName && {displayName: paramName}),
      },
    };
  },

  paramSerializationFailed(paramSystemId: number, error: string): LegacyIssue {
    return {
      code: ISSUE_CODE.PARAM_SERIALIZATION_FAILED,
      message: `Parameter ${paramSystemId}: ${error}`,
      severity: IssueSeverity.Error,
    };
  },

  clInvalidInput(message: string): LegacyIssue {
    return {
      code: ISSUE_CODE.CL_INVALID_INPUT,
      message,
      severity: IssueSeverity.Error,
    };
  },

  clTopologyViolation(message: string): LegacyIssue {
    return {
      code: ISSUE_CODE.CL_TOPOLOGY_VIOLATION,
      message,
      severity: IssueSeverity.Error,
    };
  },

  noStagedChanges(): LegacyIssue {
    return {
      code: ISSUE_CODE.NO_STAGED_CHANGES,
      message: 'No staged changes are available to commit.',
      severity: IssueSeverity.Warning,
    };
  },
} as const;

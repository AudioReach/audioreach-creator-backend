/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {EntityRef} from '../../domain/identity/entity-identity.js';
import {ENTITY_TYPE} from '../../shared/entity-type.js';

/**
 * Entity reference builders shared by the issue factories. Sets are
 * deduplicated and sorted by systemId, so a fact does not depend on input
 * order.
 */
function sortedUniqueIds(ids: Iterable<number>): number[] {
  return [...new Set(ids)].sort((left, right) => left - right);
}

export function subgraphRef(systemId: number): EntityRef<'Subgraph'> {
  return {entityType: ENTITY_TYPE.Subgraph, systemId};
}

export function dataLinkRef(systemId: number): EntityRef<'DataLink'> {
  return {entityType: ENTITY_TYPE.DataLink, systemId};
}

export function controlLinkRef(systemId: number): EntityRef<'ControlLink'> {
  return {entityType: ENTITY_TYPE.ControlLink, systemId};
}

export function usecaseRef(systemId: number): EntityRef<'UseCase'> {
  return {entityType: ENTITY_TYPE.UseCase, systemId};
}

export function subsystemRef(systemId: number): EntityRef<'Subsystem'> {
  return {entityType: ENTITY_TYPE.Subsystem, systemId};
}

/** Subgraph refs in the given order, e.g. a path or a cycle. */
export function subgraphPath(ids: readonly number[]): EntityRef<'Subgraph'>[] {
  return ids.map(id => subgraphRef(id));
}

export function subgraphSet(ids: Iterable<number>): EntityRef<'Subgraph'>[] {
  return sortedUniqueIds(ids).map(id => subgraphRef(id));
}

export function dataLinkSet(ids: Iterable<number>): EntityRef<'DataLink'>[] {
  return sortedUniqueIds(ids).map(id => dataLinkRef(id));
}

export function controlLinkSet(
  ids: Iterable<number>,
): EntityRef<'ControlLink'>[] {
  return sortedUniqueIds(ids).map(id => controlLinkRef(id));
}

export function valueSet(
  ids: Iterable<number>,
): EntityRef<'ValueDefinition'>[] {
  return sortedUniqueIds(ids).map(systemId => ({
    entityType: ENTITY_TYPE.ValueDefinition,
    systemId,
  }));
}

export function usecaseSet(ids: Iterable<number>): EntityRef<'UseCase'>[] {
  return sortedUniqueIds(ids).map(id => usecaseRef(id));
}

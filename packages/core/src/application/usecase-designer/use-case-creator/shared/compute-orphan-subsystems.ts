/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

/** A subsystem and its parent subsystem, `null` at the root. */
export interface SubsystemParent {
  readonly systemId: number;
  readonly parentSystemId: number | null;
}

/**
 * Returns the subsystems that contain no module, directly or in a child
 * subsystem, sorted by systemId.
 *
 * `moduleParentSystemIds` holds the parent node of each module. Each parent
 * chain is walked up while it stays on known subsystems; a parent cycle stops
 * the walk.
 */
export function computeOrphanSubsystemSystemIds(
  subsystems: readonly SubsystemParent[],
  moduleParentSystemIds: Iterable<number | null | undefined>,
): number[] {
  const subsystemById = new Map(
    subsystems.map(subsystem => [subsystem.systemId, subsystem]),
  );
  const subsystemHasModule = new Set<number>();

  for (const moduleParentSystemId of moduleParentSystemIds) {
    let parentSystemId = moduleParentSystemId;
    const visited = new Set<number>();
    while (parentSystemId != null) {
      if (visited.has(parentSystemId)) break;
      visited.add(parentSystemId);
      const subsystem = subsystemById.get(parentSystemId);
      if (subsystem === undefined) break;
      subsystemHasModule.add(parentSystemId);
      parentSystemId = subsystem.parentSystemId;
    }
  }

  return subsystems
    .map(subsystem => subsystem.systemId)
    .filter(systemId => !subsystemHasModule.has(systemId))
    .sort((left, right) => left - right);
}

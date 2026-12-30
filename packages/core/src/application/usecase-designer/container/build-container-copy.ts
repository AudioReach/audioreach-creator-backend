/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {Container} from '../../../domain/entities/usecase-data/container/container.js';
import {Container as ContainerClass} from '../../../domain/entities/usecase-data/container/container.js';
import {ContainerPropertyValue} from '../../../domain/entities/usecase-data/container/value-objects/container-property.js';
import {CONTAINER_PROP_ID_STACK_SIZE} from '../../../domain/entities/definitions/spf-ids.js';
import {encodeStackSize} from '../shared/utils/container-stack-size-codec.js';

/**
 * Creates a new container by copying all properties from the source container.
 * By default stack size starts at zero for the single-module move.
 * A subgraph container ID change preserves every source payload.
 *
 * Used by:
 *   - PatchSpfModuleHandler — PATCH auto-create case (containerId targeting a
 *     non-existent container copies the current module's container as a base).
 *   - Future clone-container handler — reuse this same logic.
 */
export function buildContainerCopy(
  source: Container,
  newSystemId: number,
  newContainerId: number,
  fileSystemId: number,
  preserveStackSize = false,
): ContainerClass {
  const copy = new ContainerClass(newSystemId, newContainerId, fileSystemId);
  for (const [propId, propVal] of source.properties) {
    if (!preserveStackSize && propId === CONTAINER_PROP_ID_STACK_SIZE) continue;
    copy.properties.set(
      propId,
      new ContainerPropertyValue(propId, propVal.getPayloadCopy()),
    );
  }
  if (!preserveStackSize) {
    copy.properties.set(
      CONTAINER_PROP_ID_STACK_SIZE,
      new ContainerPropertyValue(
        CONTAINER_PROP_ID_STACK_SIZE,
        encodeStackSize(0),
      ),
    );
  }
  return copy;
}

/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {z} from 'zod';

export const DeletedIdSchema = z.object({
  systemId: z.string(),
});

/** A deleted canonical link, with its deleted subsystem segments. */
export const DeletedLinkSchema = z.object({
  systemId: z.string(),
  subsystemLinks: z.array(DeletedIdSchema).optional(),
});

/** A container that survives a delete, with its recalculated stack size. */
export const UpdatedContainerSchema = z.object({
  systemId: z.string(),
  stackSize: z.number().int().nonnegative(),
});

export const UpdatedSubsystemIntentsSchema = z.object({
  systemId: z.string(),
  intentsClearedControlPorts: z.array(DeletedIdSchema),
});

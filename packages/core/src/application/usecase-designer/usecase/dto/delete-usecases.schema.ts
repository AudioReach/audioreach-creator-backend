/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {z} from 'zod';
import {
  DeletedIdSchema,
  DeletedLinkSchema,
  UpdatedContainerSchema,
  UpdatedSubsystemIntentsSchema,
} from '../../shared/delete-result.schema.js';

/** A system ID as the API carries it: a decimal integer string. */
const DecimalSystemIdSchema = z
  .string()
  .regex(/^\d+$/, 'must be a decimal integer string')
  .refine(
    value => Number.isSafeInteger(Number(value)),
    'must be a safe integer',
  )
  .describe('System ID as a decimal integer string');

/**
 * Body of POST /usecases/delete. Unknown keys are rejected, as for every
 * other request body of the API.
 */
export const DeleteUsecasesRequestSchema = z
  .strictObject({
    usecaseSystemIds: z
      .array(DecimalSystemIdSchema)
      .min(1)
      .describe(
        'System IDs of the use cases to delete. Duplicates are ignored.',
      ),
    confirmedImportedSubgraphSystemIds: z
      .array(DecimalSystemIdSchema)
      .default([])
      .describe(
        'Optional. Imported subgraphs the user confirmed removing from the file. IDs the request does not remove are ignored.',
      ),
  })
  .describe('DeleteUsecasesRequest');

export type DeleteUsecasesRequest = z.infer<typeof DeleteUsecasesRequestSchema>;

/**
 * Result of POST /usecases/delete: Delete Module's summary shape, merged
 * across all deletes, plus the deleted use cases and subsystems. Like Delete
 * Module, it lists every deleted module and link.
 *
 * - `dataLinks` and `controlLinks` list every deleted canonical link: those
 *   deleted with a subgraph's modules, and those between two surviving
 *   subgraphs that only the deleted use cases covered (FR-DU-03).
 * - The subsystem fields (`subsystemLinks`, `deleted.subsystems`, the
 *   unresolved arrays, `updated.subsystems`) appear only for files that have
 *   subsystems.
 * - `updated.containers` lists each surviving affected container once, with
 *   its final stack size. No container or subsystem is both deleted and
 *   updated.
 * - Every array is duplicate-free. The order of its entries is not specified.
 */
export const DeleteUsecasesResultSchema = z
  .object({
    deleted: z.object({
      usecases: z.array(DeletedIdSchema),
      spfModules: z.array(DeletedIdSchema),
      subgraphs: z.array(DeletedIdSchema),
      containers: z.array(DeletedIdSchema),
      dataLinks: z.array(DeletedLinkSchema),
      controlLinks: z.array(DeletedLinkSchema),
      subsystems: z.array(DeletedIdSchema).optional(),
      unresolvedSubsystemDataLinks: z.array(DeletedIdSchema).optional(),
      unresolvedSubsystemControlLinks: z.array(DeletedIdSchema).optional(),
    }),
    updated: z.object({
      containers: z.array(UpdatedContainerSchema),
      subsystems: z.array(UpdatedSubsystemIntentsSchema).optional(),
    }),
  })
  .describe('DeleteUsecasesResult');

export type DeleteUsecasesResult = z.infer<typeof DeleteUsecasesResultSchema>;

/**
 * `details` of the 422 returned when the request would remove an imported
 * subgraph that it does not confirm. `requiredConfirmations` has the request's
 * field name, so the client can merge it into the request unchanged;
 * `wouldDelete` is what that request returns if nothing changes in between.
 */
export const DeleteUsecasesConfirmationDetailsSchema = z
  .object({
    requiredConfirmations: z.object({
      confirmedImportedSubgraphSystemIds: z.array(z.string()),
    }),
    wouldDelete: DeleteUsecasesResultSchema,
  })
  .describe('DeleteUsecasesConfirmationDetails');

export type DeleteUsecasesConfirmationDetails = z.infer<
  typeof DeleteUsecasesConfirmationDetailsSchema
>;

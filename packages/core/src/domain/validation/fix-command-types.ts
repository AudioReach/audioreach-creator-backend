/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

/**
 * The `commandType` of each fix command a validation rule can offer.
 *
 * Rules are in the domain and cannot import command classes, so a fix
 * option names its command with one of these strings (design §5.8). The
 * API's `FixCommandDispatcher` registers each command under the same string,
 * and `POST /apply-fix` uses it to find the command.
 */
export const FIX_COMMAND_TYPE = {
  /** Removes CKV entries from one module; offered by ARC-MOD-005. */
  RemoveCkvs: 'RemoveCkvsCommand',
  /**
   * Removes one stored upload issue and loads nothing; the user accepts that
   * the entity stays out of the project. Offered by every upload code that
   * can leave an entity out (§5.9.7).
   */
  ResolveUploadIssue: 'ResolveUploadIssueCommand',
} as const;

/** One fix command type. */
export type FixCommandType =
  (typeof FIX_COMMAND_TYPE)[keyof typeof FIX_COMMAND_TYPE];

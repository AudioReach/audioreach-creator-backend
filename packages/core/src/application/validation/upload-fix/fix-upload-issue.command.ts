/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {BaseCommand} from '../../shared/base-command.js';

/**
 * Fixes one stored upload issue per call (FR-REST-006, §5.9.7).
 * The handler opens and closes any session it needs, so no active session
 * is required at dispatch time.
 */
export class FixUploadIssueCommand extends BaseCommand {
  /**
   * This handler manages sessions internally — it starts one for insert
   * fixes and skips one for accept fixes. The CommandBus must not require
   * an active session before calling the handler.
   */
  static override readonly requiresSession = false;

  /** Project ID from the URL param (string — not yet parsed to integer). */
  readonly projectId: string;
  /** Key identifying the stored upload issue to fix (§5.9.3). */
  readonly uploadIssueKey: string;
  /** ID of the fix option to apply; matched against the stored issue. */
  readonly fixOptionId: string;
  /** Client-supplied inputs the chosen fix option requires. */
  readonly clientInputs: Readonly<Record<string, string>>;

  constructor(
    projectId: string,
    uploadIssueKey: string,
    fixOptionId: string,
    clientInputs: Record<string, string>,
  ) {
    super();
    this.projectId = projectId;
    this.uploadIssueKey = uploadIssueKey;
    this.fixOptionId = fixOptionId;
    this.clientInputs = clientInputs;
  }
}

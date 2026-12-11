/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {ReportableIssue} from '../../../validation/validation-report.js';

export const FILE_OPEN_STATUS = {
  Loading: 'LOADING',
  Ready: 'READY',
  PendingDataLossAck: 'PENDING_DATA_LOSS_ACK',
} as const;
export type FileOpenStatus =
  (typeof FILE_OPEN_STATUS)[keyof typeof FILE_OPEN_STATUS];

export interface ArcDbFileInit {
  /** Primary key of the file record. */
  systemId: number;
  /** Free-text description of the file. */
  description: string;
  /** Free-text metadata stored with the file. */
  metadata: string;
  /** File name without extension. */
  fileName: string;
  /** Whether this file is the target file of the project. */
  isTarget: boolean;
  /** Where the file is in its open lifecycle (loading, ready, waiting for data-loss acknowledgment). */
  openStatus: FileOpenStatus;
  /** Upload issues stored for this file (§5.9.2), as the domain sees them (severity, category); empty when the upload found none. */
  uploadIssues?: ReportableIssue[];
}

export class ArcDbFile {
  /** Primary key of the file record. */
  readonly systemId: number;
  /** Free-text description of the file. */
  readonly description: string;
  /** Free-text metadata stored with the file. */
  readonly metadata: string;
  /** File name without extension. */
  readonly fileName: string;
  /** Whether this file is the target file of the project. */
  readonly isTarget: boolean;
  /** Where the file is in its open lifecycle (loading, ready, waiting for data-loss acknowledgment). */
  readonly openStatus: FileOpenStatus;
  /** Upload issues stored for this file (§5.9.2), as the domain sees them (severity, category); empty when the upload found none. */
  readonly uploadIssues: ReadonlyArray<ReportableIssue>;

  constructor(initParams: ArcDbFileInit) {
    this.systemId = initParams.systemId;
    this.description = initParams.description;
    this.metadata = initParams.metadata;
    this.fileName = initParams.fileName;
    this.isTarget = initParams.isTarget;
    this.openStatus = initParams.openStatus;
    this.uploadIssues = initParams.uploadIssues ?? [];
  }
}

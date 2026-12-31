/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {FileHeaderDownloadModel} from '../../src/application/ports/persistence/query-services/bulk-read/bulk-read-query-service.js';

/**
 * Creates a stored ACDB/AWSP file header for DownloadEntities fixtures.
 */
export function makeFileHeader(
  overrides: Partial<FileHeaderDownloadModel> = {},
): FileHeaderDownloadModel {
  return {
    acdbFileType: 0,
    awspVersion: {major: 9, minor: 0},
    awspAcdbFilePath: '',
    awspEacFilePath: '',
    persistentParamIds: [],
    ...overrides,
  };
}

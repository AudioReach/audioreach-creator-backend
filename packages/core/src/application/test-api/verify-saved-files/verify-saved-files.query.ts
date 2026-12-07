/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {BaseQuery} from '../../shared/base-query.js';
import type {PathRef} from '../../file-operations/shared/utils/file-ref.js';
import type {ExpectedDifferences} from './dto/verify-saved-files.dto.js';

/** An .acdb file and its .awsp workspace file. */
export type ProjectFilePair = {
  acdb: PathRef;
  awsp: PathRef;
};

/**
 * Test-only query: verify that saved project files differ from the
 * originals by exactly the expected differences (none by default). Read-only.
 */
export class VerifySavedFilesQuery extends BaseQuery {
  constructor(
    public readonly original: ProjectFilePair,
    public readonly saved: ProjectFilePair,
    public readonly expectedDifferences: ExpectedDifferences,
    clientId: string,
  ) {
    super(clientId);
  }
}

/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {FileSystemPort} from '../../ports/file-system/file-system.port.js';
import type {QueryHandler} from '../../orchestration/cqrs/queries/query-handler.js';
import type {Logger} from '../../../shared/types/logger.interface.js';
import type {VerifySavedFilesQuery} from './verify-saved-files.query.js';
import type {
  ExpectedDifference,
  FileDifference,
  FileVerification,
  SavedFilesVerification,
} from './dto/verify-saved-files.dto.js';
import {compareAcdbBuffers} from './services/acdb-buffer-comparator.js';
import {compareAwspFiles} from './services/awsp-file-comparator.js';
import {matchExpectedDifferences} from './services/expected-difference-matcher.js';
import {summarizeDifferences} from './services/difference-summary.js';

/**
 * Query handler for VerifySavedFilesQuery.
 * Compares the .acdb files at the semantic chunk level and the .awsp files
 * at the JSON level, then checks each file's differences against the
 * differences the test expects for that file.
 */
export class VerifySavedFilesHandler implements QueryHandler<
  VerifySavedFilesQuery,
  Promise<SavedFilesVerification>
> {
  constructor(
    private readonly fileSystem: FileSystemPort,
    private readonly logger?: Logger,
  ) {}

  async handle(query: VerifySavedFilesQuery): Promise<SavedFilesVerification> {
    const [originalAcdb, savedAcdb] = await Promise.all([
      this.fileSystem.readAll(query.original.acdb),
      this.fileSystem.readAll(query.saved.acdb),
    ]);

    const [acdbComparison, awspComparison] = await Promise.all([
      compareAcdbBuffers(originalAcdb, savedAcdb, this.logger),
      compareAwspFiles(this.fileSystem, query.original.awsp, query.saved.awsp),
    ]);

    const acdb = verifyFile(
      acdbComparison.differences,
      query.expectedDifferences.acdb ?? [],
      acdbComparison.unsupportedDomainNotes,
    );
    const awsp = verifyFile(
      awspComparison.differences,
      query.expectedDifferences.awsp ?? [],
      awspComparison.unsupportedDomainNotes,
    );
    return {passed: acdb.passed && awsp.passed, acdb, awsp};
  }
}

function verifyFile(
  differences: FileDifference[],
  expectations: ExpectedDifference[],
  unsupportedDomainNotes: string[],
): FileVerification {
  const {unexpected, unmatchedExpectations, expectationMatches} =
    matchExpectedDifferences(differences, expectations);
  return {
    passed: unexpected.length === 0 && unmatchedExpectations.length === 0,
    summary: summarizeDifferences(differences, unexpected),
    differences,
    unexpected,
    unmatchedExpectations,
    expectationMatches,
    unsupportedDomainNotes,
  };
}

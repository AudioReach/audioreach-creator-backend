/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {DanglingLinkDuplicatesSgPairRule} from '../../../../domain/validation/rules/link/dangling-link-duplicates-sg-pair.rule.js';
import {DanglingLinkMissingCopyRule} from '../../../../domain/validation/rules/link/dangling-link-missing-copy.rule.js';
import {DuplicateControlLinkRule} from '../../../../domain/validation/rules/link/duplicate-control-link.rule.js';
import {DuplicateDataLinkRule} from '../../../../domain/validation/rules/link/duplicate-data-link.rule.js';
import type {UploadValidationContext} from '../../../../domain/validation/validation-context.js';
import type {ValidationRule} from '../../../../domain/validation/validation-rule.js';

/**
 * The upload rules (design §5.9.5). The upload orchestrator builds an
 * `UploadValidationContext` and calls each rule directly. They are not run
 * through `ValidationEngine`, which is typed to `FileValidationContext`, and
 * they are not registered in `ValidateFileQueryHandler`.
 */
export const UPLOAD_RULES: ReadonlyArray<
  ValidationRule<UploadValidationContext>
> = [
  new DanglingLinkDuplicatesSgPairRule(), // ARC-LINK-003
  new DuplicateDataLinkRule(), // ARC-LINK-006
  new DuplicateControlLinkRule(), // ARC-LINK-007
  new DanglingLinkMissingCopyRule(), // ARC-LINK-013
];

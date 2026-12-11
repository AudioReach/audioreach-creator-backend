/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {KeyValueDefQueryService} from '../../query-services/key-value/key-value-definition-query-service.js';

/**
 * Key and value definition access inside a command's transaction. Reads
 * come from the query service; write methods belong here once commands
 * add keys or values.
 */
export interface KeyValueSummary {
  keyId: number;
  valueId: number;
}

export interface KeyValueDefinitionRepository extends KeyValueDefQueryService {
  getSummariesForValues(
    fileSystemId: number,
    sessionId: number,
    valueSystemIds: readonly number[],
  ): Promise<KeyValueSummary[]>;
}

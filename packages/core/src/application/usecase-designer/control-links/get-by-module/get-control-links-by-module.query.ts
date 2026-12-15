/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {BaseQuery} from '../../../shared/base-query.js';

export class GetControlLinksByModuleQuery extends BaseQuery {
  constructor(
    public readonly projectId: number,
    clientId: string,
    public readonly moduleSystemId: number,
    public readonly portSystemIds?: readonly number[],
  ) {
    super(clientId);
  }
}

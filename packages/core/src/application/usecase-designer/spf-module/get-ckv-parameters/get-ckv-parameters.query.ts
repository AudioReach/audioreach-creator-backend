/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */
import {BaseQuery} from '../../../shared/base-query.js';
import {parseId} from '../../shared/parse-id.js';

/**
 * Query for the CKV supported parameters of an SPF module instance
 * (REQ-POL-GET-03). Ids arrive as raw strings (decimal or 0x hex).
 */
export class GetCkvParametersQuery extends BaseQuery {
  public readonly projectId: number;
  public readonly spfModuleSystemId: number;

  constructor(
    projectIdStr: string,
    spfModuleSystemIdStr: string,
    clientId: string,
  ) {
    super(clientId);
    this.projectId = parseId(projectIdStr, 'projectId');
    this.spfModuleSystemId = parseId(spfModuleSystemIdStr, 'spfModuleSystemId');
  }
}

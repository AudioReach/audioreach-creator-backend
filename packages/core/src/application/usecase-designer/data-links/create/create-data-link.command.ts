/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {BaseCommand} from '../../../shared/base-command.js';
import {
  DATA_LINK_TYPE,
  type DataLinkType,
} from '../../../../domain/entities/usecase-data/links/data-link-type.js';

export class CreateDataLinkCommand extends BaseCommand {
  constructor(
    public readonly linkType: DataLinkType = DATA_LINK_TYPE.Normal,
    public readonly sourceModuleSystemId: string,
    public readonly sourcePortSystemId: string,
    public readonly destinationModuleSystemId: string,
    public readonly destinationPortSystemId: string,
  ) {
    super();
  }

  /** Constructs from a stored fix option commandPayload merged with clientInputs (§5.9.7, §12). */
  static fromPayload(
    payload: Readonly<Record<string, unknown>>,
  ): CreateDataLinkCommand {
    return new CreateDataLinkCommand(
      (payload.linkType as DataLinkType | undefined) ?? DATA_LINK_TYPE.Normal,
      (payload.sourceModuleSystemId as string | undefined) ?? '',
      (payload.sourcePortSystemId as string | undefined) ?? '',
      (payload.destinationModuleSystemId as string | undefined) ?? '',
      (payload.destinationPortSystemId as string | undefined) ?? '',
    );
  }
}

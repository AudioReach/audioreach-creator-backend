/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {BaseCommand} from '../../../shared/base-command.js';
import type {ControlLinkType} from '../../../../domain/entities/usecase-data/links/control-link-type.js';

export class CreateControlLinkFlatCommand extends BaseCommand {
  constructor(
    public readonly linkType: ControlLinkType,
    public readonly peerNodeASystemId: number,
    public readonly nodeAPortSystemId: number,
    public readonly peerNodeBSystemId: number,
    public readonly nodeBPortSystemId: number,
    public readonly heapId: number,
  ) {
    super();
  }

  /** Constructs from a stored fix option commandPayload merged with clientInputs (§5.9.7, §12). */
  static fromPayload(
    payload: Readonly<Record<string, unknown>>,
  ): CreateControlLinkFlatCommand {
    return new CreateControlLinkFlatCommand(
      payload.linkType as ControlLinkType,
      Number(payload.peerNodeASystemId),
      Number(payload.nodeAPortSystemId),
      Number(payload.peerNodeBSystemId),
      Number(payload.nodeBPortSystemId),
      Number(payload.heapId),
    );
  }
}

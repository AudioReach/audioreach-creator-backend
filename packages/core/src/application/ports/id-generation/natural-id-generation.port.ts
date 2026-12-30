/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {NaturalIdType} from '../../../domain/services/natural-id-generator/natural-id-type.js';
import type {VmidRemapping} from '../../../domain/services/natural-id-generator/vmid-remapping.js';

export type NaturalIdEntry = {
  type: NaturalIdType;
  naturalId: number;
};

export interface NaturalIdEntriesLoader {
  load(fileSystemId: number): Promise<NaturalIdEntry[]>;
}

export interface NaturalIdGenerationPort {
  registerBatch(fileSystemId: number, entries: NaturalIdEntry[]): void;

  register(fileSystemId: number, entry: NaturalIdEntry): boolean;

  initialize(fileSystemId: number): Promise<void>;

  clear(fileSystemId: number): void;

  getNextId(fileSystemId: number, type: NaturalIdType): number;

  release(
    fileSystemId: number,
    type: NaturalIdType,
    naturalId: number,
  ): boolean;

  getRange(
    fileSystemId: number,
    type: NaturalIdType,
  ): {min: number; max: number};

  setVmid(
    fileSystemId: number,
    vmid: number,
  ): {success: boolean; remappings: VmidRemapping[]};

  getVmid(fileSystemId: number): number;

  //TODO: how to initialize after server reboots.
}

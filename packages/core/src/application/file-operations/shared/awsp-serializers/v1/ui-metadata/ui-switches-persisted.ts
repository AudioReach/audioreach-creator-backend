/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

/**
 * Persisted representation of a switch with module/link references keyed by
 * systemId instead of instanceNaturalId. Using systemId avoids false-positive matches
 * when a module is deleted and a new one is assigned the same instanceNaturalId in
 * the same session.
 *
 * Written by UiSwitchesResolver during upload; read back by UiMetadataBuilder
 * during download to reconstruct UiSwitch[] for the outgoing ui-metadata.json.
 */
/**
 * A metaLink endpoint. Module endpoints are stored by module systemId; Switch
 * endpoints (the switch itself or another switch) are stored by switch natural id.
 */
export type PersistedSwitchEndpoint =
  | {kind: 'Module'; systemId: number}
  | {kind: 'Switch'; naturalId: number};

export interface PersistedSwitchMetaLink {
  source: PersistedSwitchEndpoint;
  sourcePortNaturalId: number;
  sourceType: string;
  destination: PersistedSwitchEndpoint;
  destinationPortNaturalId: number;
  destinationType: string;
  category: string;
}

export interface PersistedSwitchDataLink {
  sourceSystemId: number;
  sourcePortNaturalId: number;
  destSystemId: number;
  destinationPortNaturalId: number;
  /** Absent when the source link had no metaLinks array. */
  metaLinks?: PersistedSwitchMetaLink[];
}

export type PersistedSwitchControlLink = PersistedSwitchDataLink;

export interface PersistedSwitchModuleRef {
  systemId: number;
}

/**
 * Arrays are absent when the source switch had none (absent and [] are kept
 * distinct so save writes back what the source had).
 */
export interface PersistedSwitch {
  naturalId: number;
  parentSubgraphNaturalId?: number;
  parentSubsystemNaturalId?: number;
  type: string;
  inputPort?: unknown;
  outputPort?: unknown;
  controlPort?: unknown;
  modules?: PersistedSwitchModuleRef[];
  dataLinks?: PersistedSwitchDataLink[];
  controlLinks?: PersistedSwitchControlLink[];
}

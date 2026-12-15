/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {BinaryUtils} from '../../../shared/utilities/binary-utils.js';

/**
 * Keys that link a stored upload issue to its fix (§5.9.3).
 *
 * An upload issue key is `${code}:${recordKey}`. The record key is built from
 * the file's own IDs for the record, so it is the same in the stored issue's
 * `params.uploadIssueKey` and in its fix option's payload. Record key
 * functions are added here by the sections that use them (type 3: §5.9.6;
 * modules: §7.1; data and control links: §9).
 */

/** Builds the upload issue key for one record: the code, a colon, the record key. */
export function buildUploadIssueKey(code: string, recordKey: string): string {
  return `${code}:${recordKey}`;
}

/** The record key part of an upload issue key: everything after the first colon ('' when there is none). */
export function recordKeyOf(uploadIssueKey: string): string {
  const separator = uploadIssueKey.indexOf(':');
  return separator === -1 ? '' : uploadIssueKey.slice(separator + 1);
}

/**
 * Record key of a row the DB refused during upload (§5.9.6): the systemId the
 * builder gave the row, in hex. The systemId is unique in the file, and no DB
 * row has it, because the row was never inserted.
 */
export function insertFailureRecordKey(systemId: number): string {
  return BinaryUtils.toHexString(systemId);
}

/** The file's own IDs for a data link (design §9, "Link upload issue facts"). */
export type DataLinkFileIds = {
  /** Source module instance ID from the file. */
  sourceInstanceId: number;
  /** Source port ID from the file. */
  sourcePortId: number;
  /** Destination module instance ID from the file. */
  destinationInstanceId: number;
  /** Destination port ID from the file. */
  destinationPortId: number;
};

/** The file's own IDs for a control link (design §9, "Link upload issue facts"). */
export type ControlLinkFileIds = {
  /** Peer 1 module instance ID from the file. */
  peer1InstanceId: number;
  /** Peer 1 control port ID from the file. */
  peer1PortId: number;
  /** Peer 2 module instance ID from the file. */
  peer2InstanceId: number;
  /** Peer 2 control port ID from the file. */
  peer2PortId: number;
};

/** A file ID in hex, as the record keys write it. */
function hex(value: number): string {
  return BinaryUtils.toHexString(value);
}

/** Record key of a module instance: its instance ID in hex (§7.1). */
export function moduleRecordKey(instanceId: number): string {
  return BinaryUtils.toHexString(instanceId);
}

/** Record key of a data link: source instance:port -> destination instance:port, in hex (§9). */
export function dataLinkRecordKey(fileIds: DataLinkFileIds): string {
  return (
    `${hex(fileIds.sourceInstanceId)}:${hex(fileIds.sourcePortId)}->` +
    `${hex(fileIds.destinationInstanceId)}:${hex(fileIds.destinationPortId)}`
  );
}

/**
 * Record key of a control link, in hex (§9). A control link has no direction,
 * so the key does not depend on which peer is peer 1: the smaller peer
 * instance comes first, and for the same instance the smaller port comes
 * first. This is the ordering `ControlLinkBuilder` uses to find duplicates.
 */
export function controlLinkRecordKey(fileIds: ControlLinkFileIds): string {
  const {peer1InstanceId, peer1PortId, peer2InstanceId, peer2PortId} = fileIds;
  const peer1First =
    peer1InstanceId < peer2InstanceId ||
    (peer1InstanceId === peer2InstanceId && peer1PortId <= peer2PortId);
  const [firstInstance, firstPort, secondInstance, secondPort] = peer1First
    ? [peer1InstanceId, peer1PortId, peer2InstanceId, peer2PortId]
    : [peer2InstanceId, peer2PortId, peer1InstanceId, peer1PortId];
  return (
    `${hex(firstInstance)}:${hex(firstPort)}<->` +
    `${hex(secondInstance)}:${hex(secondPort)}`
  );
}

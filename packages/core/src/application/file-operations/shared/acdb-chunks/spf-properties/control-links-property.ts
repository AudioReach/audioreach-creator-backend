/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {BinaryUtils} from '../../../../../shared/utilities/binary-utils.js';
import type {ControlLink} from './types.js';
import {extractHeapId, extractIntents} from './control-link-property-utils.js';

/**
 * Handles parsing of control links properties from binary data.
 */
export class ControlLinksProperty {
  /** List of control links */
  readonly controlLinks: ControlLink[] = [];

  /**
   * Property ids a link carries more than once, one entry per extra
   * occurrence. The last occurrence is kept; the upload reports each one.
   */
  readonly duplicateProperties: {link: ControlLink; propertyId: number}[] = [];

  private constructor() {}

  /**
   * Create ControlLinksProperty from binary payload
   */
  static fromPayload(
    payload: Uint8Array,
    currentSubgraphModuleInstanceIds: number[] = [],
  ): ControlLinksProperty {
    const instance = new ControlLinksProperty();
    instance.parsePayload(payload, currentSubgraphModuleInstanceIds);
    return instance;
  }

  /**
   * Parse binary payload into control links
   */
  private parsePayload(
    payload: Uint8Array,
    currentSubgraphModuleInstanceIds: number[] = [],
  ): void {
    const view = new DataView(
      payload.buffer,
      payload.byteOffset,
      payload.byteLength,
    );
    let pos = 0;

    // Read count of control links
    this.validateLength(
      pos,
      BinaryUtils.SIZEOF_UINT32,
      payload.length,
      'control link count',
    );
    const count = BinaryUtils.readUint32(view, pos);
    pos += BinaryUtils.SIZEOF_UINT32;

    // Parse each control link
    for (let i = 0; i < count; i++) {
      const result = this.parseControlLink(
        view,
        payload,
        pos,
        currentSubgraphModuleInstanceIds,
      );
      this.controlLinks.push(result.controlLink);
      pos = result.newPos;
    }
  }

  /**
   * Validate that there are enough bytes remaining in the payload
   */
  private validateLength(
    pos: number,
    requiredBytes: number,
    totalLength: number,
    fieldName: string,
  ): void {
    if (pos + requiredBytes > totalLength) {
      throw new Error(
        `[ControlLinksProperty] Cannot read ${fieldName} at position ${pos}: required ${requiredBytes} bytes, but only ${totalLength - pos} bytes remaining (total payload length: ${totalLength})`,
      );
    }
  }

  /**
   * Parse a single control link from the payload
   */
  private parseControlLink(
    view: DataView,
    payload: Uint8Array,
    startPos: number,
    currentSubgraphModuleInstanceIds: number[],
  ): {controlLink: ControlLink; newPos: number} {
    let pos = startPos;

    // Read peer 1 module instance ID
    this.validateLength(
      pos,
      BinaryUtils.SIZEOF_UINT32,
      payload.length,
      'peer1 instance ID',
    );
    const peer1InstanceId = BinaryUtils.readUint32(view, pos);
    pos += BinaryUtils.SIZEOF_UINT32;

    // Read peer 1 port ID
    this.validateLength(
      pos,
      BinaryUtils.SIZEOF_UINT32,
      payload.length,
      'peer1 port ID',
    );
    const peer1PortId = BinaryUtils.readUint32(view, pos);
    pos += BinaryUtils.SIZEOF_UINT32;

    // Read peer 2 module instance ID
    this.validateLength(
      pos,
      BinaryUtils.SIZEOF_UINT32,
      payload.length,
      'peer2 instance ID',
    );
    const peer2InstanceId = BinaryUtils.readUint32(view, pos);
    pos += BinaryUtils.SIZEOF_UINT32;

    // Read peer 2 port ID
    this.validateLength(
      pos,
      BinaryUtils.SIZEOF_UINT32,
      payload.length,
      'peer2 port ID',
    );
    const peer2PortId = BinaryUtils.readUint32(view, pos);
    pos += BinaryUtils.SIZEOF_UINT32;

    // Parse properties
    const result = this.parseProperties(view, payload, pos);
    const properties = result.properties;
    pos = result.newPos;

    // A missing or malformed heap or intents property fails the upload.
    const linkLabel = `Control link 0x${peer1InstanceId.toString(16)}:${peer1PortId} <-> 0x${peer2InstanceId.toString(16)}:${peer2PortId}`;
    let heapId: number;
    let intents: number[];
    try {
      heapId = extractHeapId(properties);
      intents = extractIntents(properties);
    } catch (error) {
      throw new Error(
        `${linkLabel}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }

    // Calculate isInterGraph based on module instance membership
    const isInterGraph = this.calculateIsInterGraph(
      peer1InstanceId,
      peer2InstanceId,
      currentSubgraphModuleInstanceIds,
    );

    // Create control link
    const controlLink: ControlLink = {
      peer1InstanceId,
      peer1PortId,
      peer2InstanceId,
      peer2PortId,
      isInterGraph,
      heapId,
      intents,
    };
    for (const propertyId of result.duplicatePropertyIds) {
      this.duplicateProperties.push({link: controlLink, propertyId});
    }

    return {controlLink, newPos: pos};
  }

  /**
   * Parse properties for a control link
   */
  private parseProperties(
    view: DataView,
    payload: Uint8Array,
    startPos: number,
  ): {
    properties: Map<number, Uint8Array>;
    duplicatePropertyIds: number[];
    newPos: number;
  } {
    let pos = startPos;

    // Read number of properties
    this.validateLength(
      pos,
      BinaryUtils.SIZEOF_UINT32,
      payload.length,
      'property count',
    );
    const numProps = BinaryUtils.readUint32(view, pos);
    pos += BinaryUtils.SIZEOF_UINT32;

    // A duplicate property id overwrites the earlier one (last one is kept).
    const properties = new Map<number, Uint8Array>();
    const duplicatePropertyIds: number[] = [];

    for (let j = 0; j < numProps; j++) {
      const result = this.parseProperty(view, payload, pos);
      if (properties.has(result.propId)) {
        duplicatePropertyIds.push(result.propId);
      }
      properties.set(result.propId, result.propData);
      pos = result.newPos;
    }

    return {properties, duplicatePropertyIds, newPos: pos};
  }

  /**
   * Parse a single property
   */
  private parseProperty(
    view: DataView,
    payload: Uint8Array,
    startPos: number,
  ): {propId: number; propData: Uint8Array; newPos: number} {
    let pos = startPos;

    // Read property ID
    this.validateLength(
      pos,
      BinaryUtils.SIZEOF_UINT32,
      payload.length,
      'property ID',
    );
    const propId = BinaryUtils.readUint32(view, pos);
    pos += BinaryUtils.SIZEOF_UINT32;

    // Read property size
    this.validateLength(
      pos,
      BinaryUtils.SIZEOF_UINT32,
      payload.length,
      'property size',
    );
    const propSize = BinaryUtils.readUint32(view, pos);
    pos += BinaryUtils.SIZEOF_UINT32;

    // Read property data
    this.validateLength(pos, propSize, payload.length, 'property data');
    const propData = payload.slice(pos, pos + propSize);
    pos += propSize;

    return {propId, propData, newPos: pos};
  }

  /**
   * Get all control links involving a specific instance
   */
  getControlLinksForInstance(instanceId: number): ControlLink[] {
    return this.controlLinks.filter(
      link =>
        link.peer1InstanceId === instanceId ||
        link.peer2InstanceId === instanceId,
    );
  }

  /**
   * Get control link between two specific instances and ports
   */
  getControlLink(
    peer1InstanceId: number,
    peer1PortId: number,
    peer2InstanceId: number,
    peer2PortId: number,
  ): ControlLink | null {
    return (
      this.controlLinks.find(
        link =>
          (link.peer1InstanceId === peer1InstanceId &&
            link.peer1PortId === peer1PortId &&
            link.peer2InstanceId === peer2InstanceId &&
            link.peer2PortId === peer2PortId) ||
          (link.peer1InstanceId === peer2InstanceId &&
            link.peer1PortId === peer2PortId &&
            link.peer2InstanceId === peer1InstanceId &&
            link.peer2PortId === peer1PortId),
      ) || null
    );
  }

  /**
   * Get all unique instance IDs involved in control links
   */
  getInstanceIds(): number[] {
    const instanceIds = new Set<number>();
    for (const link of this.controlLinks) {
      instanceIds.add(link.peer1InstanceId);
      instanceIds.add(link.peer2InstanceId);
    }
    return [...instanceIds];
  }

  /**
   * Calculate whether a control link crosses subgraph boundaries
   */
  private calculateIsInterGraph(
    peer1InstanceId: number,
    peer2InstanceId: number,
    currentSubgraphModuleInstanceIds: number[],
  ): boolean {
    const peer1InCurrentSubgraph =
      currentSubgraphModuleInstanceIds.includes(peer1InstanceId);
    const peer2InCurrentSubgraph =
      currentSubgraphModuleInstanceIds.includes(peer2InstanceId);

    // If either peer is not in current subgraph, it's inter-graph
    return !peer1InCurrentSubgraph || !peer2InCurrentSubgraph;
  }
}

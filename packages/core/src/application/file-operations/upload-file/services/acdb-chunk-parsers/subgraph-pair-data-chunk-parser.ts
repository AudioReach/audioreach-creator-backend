/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {
  ACDB_RAW_CHUNK_TYPES,
  PARSED_CHUNK_TYPES,
} from '../../../shared/constants/chunk-types.js';
import {BaseChunkParser} from './base-chunk-parser.js';
import {SubgraphPairDataChunk} from '../../../shared/acdb-chunks/subgraph-pair-data-chunk.js';
import type {SubgraphPairEntry} from '../../../shared/acdb-chunks/subgraph-pair-data-chunk.js';
import type {ChunkParseContext} from '../../models/chunk-parse-context.js';
import {BinaryUtils} from '../../../../../shared/utilities/binary-utils.js';
import type {
  DataLink,
  ControlLink,
} from '../../../shared/acdb-chunks/spf-properties/types.js';
import type {ValidationIssue} from '../../../../../domain/validation/issue.js';
import {duplicateControlLinkPropertyIssues} from '../control-link-duplicate-property-issues.js';
import type {DatapoolChunk} from '../../../shared/acdb-chunks/datapool-chunk.js';
import {
  SPF_APM_MODULE_ID,
  PARAM_ID_MODULE_DATA_LINK,
  PARAM_ID_MODULE_CTRL_LINK,
} from '../../../../../domain/entities/definitions/spf-ids.js';
import {
  extractHeapId,
  extractIntents,
} from '../../../shared/acdb-chunks/spf-properties/control-link-property-utils.js';

/** A property id a control link carries more than once. */
type DuplicateControlLinkProperty = {link: ControlLink; propertyId: number};

/**
 * Parser for subgraph pair data chunks containing SCLU, SCDE, and SCDO data.
 * Creates subgraph pair entries with data and control links.
 */
export class SubgraphPairDataChunkParser extends BaseChunkParser<SubgraphPairDataChunk> {
  readonly chunkType = PARSED_CHUNK_TYPES.SUBGRAPH_PAIR_DATA;

  /** Where this parsing session reports data loss (context.dataLossIssues) */
  private dataLossIssues: ValidationIssue[] = [];

  parse(context: ChunkParseContext): SubgraphPairDataChunk {
    this.dataLossIssues = context.dataLossIssues ?? [];

    // Get SCLU, SCDE, SCDO chunks from context
    const scluData = context.rawChunks?.get(
      ACDB_RAW_CHUNK_TYPES.SUBGRAPH_CONNECTION_LUT,
    );
    const scdeData = context.rawChunks?.get(
      ACDB_RAW_CHUNK_TYPES.SUBGRAPH_CONNECTION_DEF,
    );
    const scdoData = context.rawChunks?.get(
      ACDB_RAW_CHUNK_TYPES.SUBGRAPH_CONNECTION_DOT,
    );

    const datapoolChunk = context.parsedChunks?.get(
      PARSED_CHUNK_TYPES.DATAPOOL,
    ) as DatapoolChunk;

    if (!scluData) {
      throw new Error('SUBGRAPH_CONNECTION_LUT chunk not found in context');
    }
    if (!scdeData) {
      throw new Error('SUBGRAPH_CONNECTION_DEF chunk not found in context');
    }
    if (!scdoData) {
      throw new Error('SUBGRAPH_CONNECTION_DOT chunk not found in context');
    }
    if (!datapoolChunk) {
      throw new Error('DATAPOOL chunk not found in context');
    }

    // Parse subgraph pairs
    const subgraphPairs = this.parseSubgraphConnections(
      scluData,
      scdeData,
      scdoData,
      datapoolChunk,
    );

    // Create and populate chunk
    const chunk = new SubgraphPairDataChunk();
    chunk.subgraphPairs = subgraphPairs;

    return chunk;
  }

  /**
   * Parse subgraph connections from SCLU, SCDE, SCDO chunks and datapool.
   */
  private parseSubgraphConnections(
    scluData: Uint8Array,
    scdeData: Uint8Array,
    scdoData: Uint8Array,
    datapoolChunk: DatapoolChunk,
  ): SubgraphPairEntry[] {
    const lutView = new DataView(
      scluData.buffer,
      scluData.byteOffset,
      scluData.byteLength,
    );
    const cdefView = new DataView(
      scdeData.buffer,
      scdeData.byteOffset,
      scdeData.byteLength,
    );
    const cdotView = new DataView(
      scdoData.buffer,
      scdoData.byteOffset,
      scdoData.byteLength,
    );

    let lutPos = 0;
    const subgraphPairs: SubgraphPairEntry[] = [];

    try {
      // Read LUT count
      const lutCount = BinaryUtils.readUint32(lutView, lutPos);
      lutPos += BinaryUtils.SIZEOF_UINT32;

      for (let i = 0; i < lutCount; i++) {
        // Read source and destination subgraph IDs
        const sgIdSrc = BinaryUtils.readUint32(lutView, lutPos);
        lutPos += BinaryUtils.SIZEOF_UINT32;
        const sgIdDst = BinaryUtils.readUint32(lutView, lutPos);
        lutPos += BinaryUtils.SIZEOF_UINT32;

        // Read offsets for SCDE and SCDO
        const offsetSgConnDef = BinaryUtils.readUint32(lutView, lutPos);
        lutPos += BinaryUtils.SIZEOF_UINT32;
        const offsetSgConnDot = BinaryUtils.readUint32(lutView, lutPos);
        lutPos += BinaryUtils.SIZEOF_UINT32;

        // Parse connections for this subgraph pair
        const {dataLinks, controlLinks, duplicateProperties} =
          this.parseSubgraphPairConnections(
            cdefView,
            cdotView,
            datapoolChunk,
            offsetSgConnDef,
            offsetSgConnDot,
          );
        this.dataLossIssues.push(
          ...duplicateControlLinkPropertyIssues(
            `SG pair ${BinaryUtils.toHexString(sgIdSrc)} -> ${BinaryUtils.toHexString(sgIdDst)}`,
            duplicateProperties,
          ),
        );

        // Create subgraph pair entry
        subgraphPairs.push({
          sourceSubgraphId: sgIdSrc,
          destinationSubgraphId: sgIdDst,
          dataLinks,
          controlLinks,
        });
      }

      return subgraphPairs;
    } catch (error) {
      throw new Error(
        `Failed to parse subgraph connections: ${error instanceof Error ? error.message : 'Unknown error'}`,
      );
    }
  }

  /**
   * Parse connections for a specific subgraph pair.
   */
  private parseSubgraphPairConnections(
    cdefView: DataView,
    cdotView: DataView,
    datapoolChunk: DatapoolChunk,
    offsetSgConnDef: number,
    offsetSgConnDot: number,
  ): {
    dataLinks: DataLink[];
    controlLinks: ControlLink[];
    duplicateProperties: DuplicateControlLinkProperty[];
  } {
    let cdefPos = offsetSgConnDef;
    let cdotPos = offsetSgConnDot;

    // Read number of entries from SCDE
    const numSgConnectDefEntries = BinaryUtils.readUint32(cdefView, cdefPos);
    cdefPos += BinaryUtils.SIZEOF_UINT32;

    // Read number of entries from SCDO
    const numSgConnectDotEntries = BinaryUtils.readUint32(cdotView, cdotPos);
    cdotPos += BinaryUtils.SIZEOF_UINT32;

    // Validate entry counts match
    if (numSgConnectDefEntries !== numSgConnectDotEntries) {
      throw new Error(
        `CDEF entries (${numSgConnectDefEntries}) do not match CDOT entries (${numSgConnectDotEntries}) for subgraph connections`,
      );
    }

    const dataLinks: DataLink[] = [];
    const controlLinks: ControlLink[] = [];
    const duplicateProperties: DuplicateControlLinkProperty[] = [];

    // Process each entry
    for (let k = 0; k < numSgConnectDefEntries; k++) {
      // Read from SCDE
      const apmModId = BinaryUtils.readUint32(cdefView, cdefPos);
      cdefPos += BinaryUtils.SIZEOF_UINT32;
      const apmParamId = BinaryUtils.readUint32(cdefView, cdefPos);
      cdefPos += BinaryUtils.SIZEOF_UINT32;

      // Read datapool position from SCDO
      const dataPoolPos = BinaryUtils.readUint32(cdotView, cdotPos);
      cdotPos += BinaryUtils.SIZEOF_UINT32;

      // Parse based on parameter type
      if (
        apmModId === SPF_APM_MODULE_ID &&
        apmParamId === PARAM_ID_MODULE_DATA_LINK
      ) {
        const parsedDataLinks = this.parseDataLinks(datapoolChunk, dataPoolPos);
        dataLinks.push(...parsedDataLinks);
      } else if (
        apmModId === SPF_APM_MODULE_ID &&
        apmParamId === PARAM_ID_MODULE_CTRL_LINK
      ) {
        const parsed = this.parseControlLinks(datapoolChunk, dataPoolPos);
        controlLinks.push(...parsed.controlLinks);
        duplicateProperties.push(...parsed.duplicateProperties);
      }
    }

    return {dataLinks, controlLinks, duplicateProperties};
  }

  /**
   * Parse data links from datapool at specified position.
   */
  private parseDataLinks(
    datapoolChunk: DatapoolChunk,
    dataPoolPos: number,
  ): DataLink[] {
    const data = datapoolChunk.getDataAtOffset(dataPoolPos);
    if (!data) {
      throw new Error(
        `SG pair data links: no datapool entry at offset 0x${dataPoolPos.toString(16)}`,
      );
    }

    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    let pos = 0;
    const dataLinks: DataLink[] = [];

    const numConnections = BinaryUtils.readUint32(view, pos);
    pos += BinaryUtils.SIZEOF_UINT32;

    for (let connCount = 0; connCount < numConnections; connCount++) {
      const srcMid = BinaryUtils.readUint32(view, pos);
      pos += BinaryUtils.SIZEOF_UINT32;
      const srcPortId = BinaryUtils.readUint32(view, pos);
      pos += BinaryUtils.SIZEOF_UINT32;
      const dstMid = BinaryUtils.readUint32(view, pos);
      pos += BinaryUtils.SIZEOF_UINT32;
      const dstPortId = BinaryUtils.readUint32(view, pos);
      pos += BinaryUtils.SIZEOF_UINT32;

      dataLinks.push({
        sourceInstanceId: srcMid,
        sourcePortId: srcPortId,
        destinationInstanceId: dstMid,
        destinationPortId: dstPortId,
        isInterGraph: false, // Subgraph pair connections are intra-graph
      });
    }

    return dataLinks;
  }

  /**
   * Parse control links from datapool at specified position.
   */
  private parseControlLinks(
    datapoolChunk: DatapoolChunk,
    dataPoolPos: number,
  ): {
    controlLinks: ControlLink[];
    duplicateProperties: DuplicateControlLinkProperty[];
  } {
    const data = datapoolChunk.getDataAtOffset(dataPoolPos);
    if (!data) {
      throw new Error(
        `SG pair control links: no datapool entry at offset 0x${dataPoolPos.toString(16)}`,
      );
    }

    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    let pos = 0;
    const controlLinks: ControlLink[] = [];
    const duplicateProperties: DuplicateControlLinkProperty[] = [];

    const numConnections = BinaryUtils.readUint32(view, pos);
    pos += BinaryUtils.SIZEOF_UINT32;

    for (let connCount = 0; connCount < numConnections; connCount++) {
      const srcMid = BinaryUtils.readUint32(view, pos);
      pos += BinaryUtils.SIZEOF_UINT32;
      const srcPortId = BinaryUtils.readUint32(view, pos);
      pos += BinaryUtils.SIZEOF_UINT32;
      const dstMid = BinaryUtils.readUint32(view, pos);
      pos += BinaryUtils.SIZEOF_UINT32;
      const dstPortId = BinaryUtils.readUint32(view, pos);
      pos += BinaryUtils.SIZEOF_UINT32;

      const linkLabel = `SG pair control link 0x${srcMid.toString(16)}:${srcPortId} <-> 0x${dstMid.toString(16)}:${dstPortId}`;
      const {properties, duplicatePropertyIds, newPos} =
        this.readControlLinkProperties(view, data, pos, dataPoolPos, linkLabel);
      pos = newPos;

      // A missing or malformed heap or intents property fails the upload.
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

      const link: ControlLink = {
        peer1InstanceId: srcMid,
        peer1PortId: srcPortId,
        peer2InstanceId: dstMid,
        peer2PortId: dstPortId,
        isInterGraph: false, // Subgraph pair connections are intra-graph
        heapId,
        intents,
      };
      controlLinks.push(link);
      for (const propertyId of duplicatePropertyIds) {
        duplicateProperties.push({link, propertyId});
      }
    }

    return {controlLinks, duplicateProperties};
  }

  /**
   * Read a control link's property TLVs. A duplicate property id overwrites
   * the earlier one (last one is kept) and is returned in duplicatePropertyIds.
   */
  private readControlLinkProperties(
    view: DataView,
    data: Uint8Array,
    startPos: number,
    dataPoolPos: number,
    linkLabel: string,
  ): {
    properties: Map<number, Uint8Array>;
    duplicatePropertyIds: number[];
    newPos: number;
  } {
    let pos = startPos;
    const numProps = BinaryUtils.readUint32(view, pos);
    pos += BinaryUtils.SIZEOF_UINT32;

    const properties = new Map<number, Uint8Array>();
    const duplicatePropertyIds: number[] = [];
    for (let m = 0; m < numProps; m++) {
      const propId = BinaryUtils.readUint32(view, pos);
      pos += BinaryUtils.SIZEOF_UINT32;
      const propSize = BinaryUtils.readUint32(view, pos);
      pos += BinaryUtils.SIZEOF_UINT32;

      if (pos + propSize > data.byteLength) {
        throw new Error(
          `${linkLabel}: property 0x${propId.toString(16)} (${propSize} bytes) runs past the datapool entry at offset 0x${dataPoolPos.toString(16)}`,
        );
      }
      if (properties.has(propId)) duplicatePropertyIds.push(propId);
      properties.set(propId, data.slice(pos, pos + propSize));
      pos += propSize;
    }

    return {properties, duplicatePropertyIds, newPos: pos};
  }
}

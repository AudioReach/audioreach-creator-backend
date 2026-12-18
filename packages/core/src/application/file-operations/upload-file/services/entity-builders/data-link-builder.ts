/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */
import {DataLink} from '../../../../../domain/entities/usecase-data/links/data-link.js';
import {DATA_LINK_TYPE} from '../../../../../domain/entities/usecase-data/links/data-link-type.js';
import type {DataLinkType} from '../../../../../domain/entities/usecase-data/links/data-link-type.js';
import type {DataLink as DataLinkProperty} from '../../../shared/acdb-chunks/spf-properties/types.js';
import type {ForeignKeyMapper} from '../foreign-key-mapper.js';
import type {Logger} from '../../../../../shared/types/logger.interface.js';
import type {IdGenerationPort} from '../../../../ports/id-generation/id-generation.port.js';
import type {UiMetadata} from '../../../shared/awsp-serializers/v1/ui-metadata/index.js';
import {
  asNaturalId,
  asSystemId,
} from '../../../../../shared/types/branded-ids.js';

/**
 * Builder for converting DataLink property data to DataLink domain entities.
 * Simplified sequential implementation similar to UsecaseBuilder.
 */
export class DataLinkBuilder {
  constructor(
    private readonly idGenerator: IdGenerationPort,
    private readonly foreignKeyMapper: ForeignKeyMapper,
    private readonly logger?: Logger,
  ) {}

  /**
   * Build DataLink entities from data link properties with system IDs assigned
   * Main API method similar to UsecaseBuilder.buildUsecases()
   * Uses early deduplication for optimal performance
   */
  async buildDataLinks(
    dataLinkProperties: DataLinkProperty[],
    fileSystemId: number,
    uiMetadata?: UiMetadata,
  ): Promise<DataLink[]> {
    // Input validation
    if (!dataLinkProperties || dataLinkProperties.length === 0) {
      this.logger?.logDebug({
        eventName: 'no_data_link_properties',
        description: 'No data link properties provided for building',
        component: 'DataLinkBuilder',
        tag: 'data-link-building',
      });
      return [];
    }

    // STEP 1: Early deduplication by composite natural key
    const uniqueProperties = new Map<string, DataLinkProperty>();
    let duplicateCount = 0;

    const ecLookup = new Map<string, boolean>();
    for (const dl of uiMetadata?.dataLinks ?? []) {
      ecLookup.set(
        `${dl.sourceId}:${dl.sourcePortId}:${dl.destinationId}:${dl.destinationPortId}`,
        dl.isEcLink,
      );
    }

    for (const property of dataLinkProperties) {
      const key = `${property.sourceInstanceId}:${property.sourcePortId}->${property.destinationInstanceId}:${property.destinationPortId}`;
      const existing = uniqueProperties.get(key);
      if (existing) {
        // The same link listed twice must agree, or one copy would be lost.
        if (existing.isInterGraph !== property.isInterGraph) {
          throw new Error(
            `Data link ${key} is listed more than once with different isInterGraph (${existing.isInterGraph} vs ${property.isInterGraph})`,
          );
        }
        duplicateCount++;
      } else {
        uniqueProperties.set(key, property);
      }
    }

    // Log deduplication results
    this.logger?.logInfo({
      eventName: 'data_link_deduplication',
      description: `Data link deduplication: ${dataLinkProperties.length} total → ${uniqueProperties.size} unique properties (${duplicateCount} duplicates removed)`,
      component: 'DataLinkBuilder',
      tag: 'data-link-building',
    });

    // STEP 2: Build DataLink objects only for unique properties (Efficient Processing)
    const dataLinks: DataLink[] = [];
    const propertyByLink = new Map<DataLink, DataLinkProperty>();
    for (const property of uniqueProperties.values()) {
      const dataLink = this.convertDataLinkProperty(
        property,
        fileSystemId,
        ecLookup,
      );

      dataLinks.push(dataLink);
      propertyByLink.set(dataLink, property);
    }

    // STEP 3: Assign system IDs to all successfully built entities
    if (dataLinks.length > 0) {
      await this.assignSystemIds(dataLinks, fileSystemId);
    }

    // STEP 4: Register data link → systemId mappings in ForeignKeyMapper
    for (const link of dataLinks) {
      const prop = propertyByLink.get(link)!;
      this.foreignKeyMapper.addDataLinkMapping(
        prop.sourceInstanceId,
        prop.sourcePortId,
        prop.destinationInstanceId,
        prop.destinationPortId,
        asSystemId(link.systemId),
      );
    }

    // STEP 5: Performance and results logging
    this.logger?.logInfo({
      eventName: 'data_link_building_complete',
      description: `Data link building complete: ${dataLinkProperties.length} total → ${uniqueProperties.size} unique → ${dataLinks.length} built (${duplicateCount} duplicates eliminated), system IDs assigned`,
      component: 'DataLinkBuilder',
      tag: 'data-link-building',
    });

    return dataLinks;
  }

  /**
   * Assign system IDs to data links.
   * Mutates the input objects directly.
   *
   * @param dataLinks - Data links with systemId = 0 (from builder)
   * @param fileSystemId - File system ID to assign
   */
  private async assignSystemIds(
    dataLinks: DataLink[],
    fileSystemId: number,
  ): Promise<void> {
    for (const dataLink of dataLinks) {
      // Assign system ID to data link
      dataLink.systemId = await this.idGenerator.getNextId(fileSystemId);
      // Note: Foreign key mappings are stored after DB insertion, not here
    }
  }

  /**
   * Convert single DataLinkProperty to DataLink entity.
   * Throws when a peer module, port or subgraph cannot be resolved: a link
   * read from the file must not be dropped.
   */
  private convertDataLinkProperty(
    property: DataLinkProperty,
    fileSystemId: number,
    ecLookup: Map<string, boolean>,
  ): DataLink {
    const label = `Data link 0x${property.sourceInstanceId.toString(16)}:${property.sourcePortId} -> 0x${property.destinationInstanceId.toString(16)}:${property.destinationPortId}`;

    const sourceNodeSystemId = this.getSpfModuleSystemId(
      property.sourceInstanceId,
    );
    if (sourceNodeSystemId === null) {
      throw new Error(`${label}: source module instance not found`);
    }
    const destinationNodeSystemId = this.getSpfModuleSystemId(
      property.destinationInstanceId,
    );
    if (destinationNodeSystemId === null) {
      throw new Error(`${label}: destination module instance not found`);
    }

    const sourcePortSystemId = this.getSourcePortSystemId(
      sourceNodeSystemId,
      property.sourcePortId,
    );
    if (sourcePortSystemId === null) {
      throw new Error(`${label}: source output port not found`);
    }
    const destinationPortSystemId = this.getDestinationPortSystemId(
      destinationNodeSystemId,
      property.destinationPortId,
    );
    if (destinationPortSystemId === null) {
      throw new Error(`${label}: destination input port not found`);
    }

    const sourceSgId =
      this.foreignKeyMapper.getSubgraphSystemIdForModuleInstance(
        asNaturalId(property.sourceInstanceId),
      );
    if (sourceSgId === undefined) {
      throw new Error(`${label}: no subgraph found for the source module`);
    }
    const destSgId = this.foreignKeyMapper.getSubgraphSystemIdForModuleInstance(
      asNaturalId(property.destinationInstanceId),
    );
    if (destSgId === undefined) {
      throw new Error(`${label}: no subgraph found for the destination module`);
    }

    // Only links that the ui-metadata marks as EC are EC links.
    const isEc =
      ecLookup.get(
        `${property.sourceInstanceId}:${property.sourcePortId}:${property.destinationInstanceId}:${property.destinationPortId}`,
      ) === true;
    let linkType: DataLinkType;
    if (isEc) {
      linkType = DATA_LINK_TYPE.Ec;
    } else if (property.isInterGraph) {
      linkType = DATA_LINK_TYPE.InterUsecase;
    } else {
      linkType = DATA_LINK_TYPE.Normal;
    }

    return new DataLink({
      systemId: 0, // Will be generated during insertion
      sourceNodeSystemId,
      destinationNodeSystemId,
      sourcePortSystemId,
      destinationPortSystemId,
      linkType,
      sourceSubgraphSystemId: sourceSgId,
      destSubgraphSystemId: destSgId,
      fileSystemId,
    });
  }

  /**
   * Get module instance systemId from foreign key mapper
   */
  private getSpfModuleSystemId(instanceId: number): number | null {
    const systemId = this.foreignKeyMapper.getSpfModuleSystemId(
      asNaturalId(instanceId),
    );
    return systemId || null;
  }

  /**
   * Get source port systemId from foreign key mapper
   * Source ports are OUTPUT ports (data flows OUT from source)
   */
  private getSourcePortSystemId(
    moduleSystemId: number,
    portNaturalId: number,
  ): number | null {
    const systemId = this.foreignKeyMapper.getOutputPortSystemId(
      asSystemId(moduleSystemId),
      asNaturalId(portNaturalId),
    );
    return systemId || null;
  }

  /**
   * Get destination port systemId from foreign key mapper
   * Destination ports are INPUT ports (data flows INTO destination)
   */
  private getDestinationPortSystemId(
    moduleSystemId: number,
    portNaturalId: number,
  ): number | null {
    const systemId = this.foreignKeyMapper.getInputPortSystemId(
      asSystemId(moduleSystemId),
      asNaturalId(portNaturalId),
    );
    return systemId || null;
  }
}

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
import type {NaturalId} from '../../../../../shared/types/branded-ids.js';
import type {IssueFact} from '../../../../../domain/issues/issue-fact.js';
import type {
  LinkRecordCopy,
  UploadDataLinkCandidate,
} from '../../../../../domain/validation/upload/upload-link-candidate.js';
import {dataLinkRecordKey} from '../../../../../domain/validation/upload/upload-issue-key.js';
import type {DataLinkFileIds} from '../../../../../domain/validation/upload/upload-issue-key.js';
import type {EntityRef} from '../../../../../domain/identity/entity-identity.js';
import {
  DATA_LINK_ENDPOINT_PART,
  newDataLinkEndpointNotFoundIssue,
} from '../../../../../domain/validation/upload/upload-build-issue.factory.js';
import type {DataLinkEndpointRefs} from '../../../../../domain/validation/upload/upload-build-issue.factory.js';
import {BinaryUtils} from '../../../../../shared/utilities/binary-utils.js';

/** One data link record from the file, with where in the file it was stored (design §9). */
export interface DataLinkRecord {
  /** The record as parsed from the file. */
  property: DataLinkProperty;
  /** Where in the file this record was stored. Becomes one entry of the candidate's `copies`. */
  copy: LinkRecordCopy;
}

/** What `DataLinkBuilder.buildDataLinks()` returns (design §9.1, "Returning the issues"). */
export interface DataLinkBuildResult {
  /** One candidate per link, in the file order of each link's first copy. System IDs are assigned. */
  candidates: UploadDataLinkCandidate[];
  /** ARC-LINK-002 facts for links whose module, port or subgraph cannot be found. */
  uploadIssueFacts: IssueFact[];
}

/** A link built from one record, with the port refs found by its endpoint checks. Not exported. */
interface BuiltDataLink {
  /** The built link, systemId not yet assigned. */
  link: DataLink;
  /** The source (output) port, with identity; becomes the candidate's `sourcePort`. */
  sourcePort: EntityRef<'DataPort'>;
  /** The destination (input) port, with identity; becomes the candidate's `destinationPort`. */
  destinationPort: EntityRef<'DataPort'>;
}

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
   * Build one data link candidate per link from the file's records (design §9).
   * Records with the same record key are copies of one link: they give one
   * `DataLink` (built from the first copy, system ID assigned) and the
   * candidate keeps every copy in file order.
   */
  async buildDataLinks(
    records: DataLinkRecord[],
    fileSystemId: number,
    uiMetadata?: UiMetadata,
  ): Promise<DataLinkBuildResult> {
    const uploadIssueFacts: IssueFact[] = [];

    // Input validation
    if (!records || records.length === 0) {
      this.logger?.logDebug({
        eventName: 'no_data_link_properties',
        description: 'No data link properties provided for building',
        component: 'DataLinkBuilder',
        tag: 'data-link-building',
      });
      return {candidates: [], uploadIssueFacts};
    }

    const ecLookup = new Map<string, boolean>();
    for (const dl of uiMetadata?.dataLinks ?? []) {
      ecLookup.set(
        `${dl.sourceId}:${dl.sourcePortId}:${dl.destinationId}:${dl.destinationPortId}`,
        dl.isEcLink,
      );
    }

    // STEP 1: Group the records by record key; each group holds every copy of one link, in file order
    const groups = new Map<string, DataLinkRecord[]>();
    for (const record of records) {
      const key = dataLinkRecordKey(toDataLinkFileIds(record.property));
      const group = groups.get(key);
      if (group) {
        group.push(record);
      } else {
        groups.set(key, [record]);
      }
    }
    const extraCopyCount = records.length - groups.size;

    this.logger?.logInfo({
      eventName: 'data_link_deduplication',
      description: `Data link deduplication: ${records.length} total → ${groups.size} unique links (${extraCopyCount} extra copies kept on their link)`,
      component: 'DataLinkBuilder',
      tag: 'data-link-building',
    });

    // STEP 2: Build one candidate per group, from its first copy
    const candidates: UploadDataLinkCandidate[] = [];
    let failureCount = 0;

    for (const group of groups.values()) {
      const first = group[0];
      const built = this.convertDataLinkProperty(
        first.property,
        fileSystemId,
        ecLookup,
        uploadIssueFacts,
      );

      if (built === null) {
        failureCount++;
        // The specific failure reason was already logged in convertDataLinkProperty
      } else {
        candidates.push({
          link: built.link,
          copies: group.map(record => record.copy),
          // The same refs the endpoint checks found; no second lookup (§9 intro)
          sourcePort: built.sourcePort,
          destinationPort: built.destinationPort,
          fileIds: toDataLinkFileIds(first.property),
        });
      }
    }

    // STEP 3: Assign system IDs to all built links
    if (candidates.length > 0) {
      await this.assignSystemIds(
        candidates.map(candidate => candidate.link),
        fileSystemId,
      );
    }

    // STEP 4: Register data link → systemId mappings in ForeignKeyMapper
    for (const candidate of candidates) {
      this.foreignKeyMapper.addDataLinkMapping(
        candidate.fileIds.sourceInstanceId,
        candidate.fileIds.sourcePortId,
        candidate.fileIds.destinationInstanceId,
        candidate.fileIds.destinationPortId,
        asSystemId(candidate.link.systemId),
      );
    }

    // STEP 5: Results logging
    this.logger?.logInfo({
      eventName: 'data_link_building_complete',
      description: `Data link building complete: ${records.length} total → ${groups.size} unique → ${candidates.length} successful, ${failureCount} failed (${extraCopyCount} extra copies kept), system IDs assigned`,
      component: 'DataLinkBuilder',
      tag: 'data-link-building',
    });

    return {candidates, uploadIssueFacts};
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
   * Convert one DataLinkProperty to a DataLink entity, with the port refs its
   * endpoint checks found (design §9.1). Returns null if the link cannot be
   * built. When a module instance, port or subgraph cannot be found, every
   * missing part is checked first and one ARC-LINK-002 fact listing all of
   * them is added to `uploadIssueFacts`. An unexpected error is only logged.
   */
  private convertDataLinkProperty(
    property: DataLinkProperty,
    fileSystemId: number,
    ecLookup: Map<string, boolean>,
    uploadIssueFacts: IssueFact[],
  ): BuiltDataLink | null {
    try {
      // Fixed words naming what cannot be found; the template turns them into text
      const missing: DataLinkEndpointPart[] = [];
      const source = {
        end: SOURCE_END,
        instanceId: property.sourceInstanceId,
        portId: property.sourcePortId,
      };
      const destination = {
        end: DESTINATION_END,
        instanceId: property.destinationInstanceId,
        portId: property.destinationPortId,
      };

      // Step 1: modules, as refs with identity
      const sourceModuleRef = this.findModule(source, missing);
      const destModuleRef = this.findModule(destination, missing);

      // Step 2: ports, only for a module that was found (source = output port, destination = input port)
      const sourcePortRef =
        sourceModuleRef && this.findPort(source, sourceModuleRef, missing);
      const destPortRef =
        destModuleRef && this.findPort(destination, destModuleRef, missing);

      // Step 3: subgraphs, only for a module that was found
      const sourceSgId = sourceModuleRef && this.findSubgraph(source, missing);
      const destSgId = destModuleRef && this.findSubgraph(destination, missing);

      // Every unset value below pushed a word into `missing` (a port or subgraph
      // is only unset without a word when its module is missing, which has its
      // own word), so this one check reports everything and narrows the types.
      if (
        !sourceModuleRef ||
        !destModuleRef ||
        !sourcePortRef ||
        !destPortRef ||
        sourceSgId === undefined ||
        destSgId === undefined
      ) {
        uploadIssueFacts.push(
          newDataLinkEndpointNotFoundIssue(
            toDataLinkFileIds(property),
            missing.join(','),
            endpointRefs(missing, {
              sourceModuleRef,
              sourcePortRef,
              destModuleRef,
              destPortRef,
            }),
          ),
        );
        return null;
      }

      const link = new DataLink({
        systemId: 0, // Will be generated during insertion
        sourceNodeSystemId: sourceModuleRef.systemId,
        destinationNodeSystemId: destModuleRef.systemId,
        sourcePortSystemId: sourcePortRef.systemId,
        destinationPortSystemId: destPortRef.systemId,
        linkType: dataLinkTypeOf(property, ecLookup),
        sourceSubgraphSystemId: sourceSgId,
        destSubgraphSystemId: destSgId,
        fileSystemId,
      });
      return {link, sourcePort: sourcePortRef, destinationPort: destPortRef};
    } catch (error) {
      // Not an endpoint that cannot be found: log only, no issue (§9.1)
      this.logger?.logWarn({
        eventName: 'data_link_conversion_error',
        description: `Unexpected error converting data link (${hex(property.sourceInstanceId)}:${hex(property.sourcePortId)}->${hex(property.destinationInstanceId)}:${hex(property.destinationPortId)}): ${error instanceof Error ? error.message : 'Unknown error'}`,
        component: 'DataLinkBuilder',
        tag: 'data-link-building',
      });
      return null;
    }
  }

  /** §9.1 Step 1: the module instance of one end, or undefined (logged, word added to `missing`). */
  private findModule(
    {end, instanceId}: DataLinkEndIds,
    missing: DataLinkEndpointPart[],
  ): EntityRef<'SpfModule'> | undefined {
    const moduleRef = this.foreignKeyMapper.getSpfModuleRef(
      asNaturalId(instanceId),
    );
    if (!moduleRef) {
      this.logger?.logWarn({
        eventName: end.moduleEvent,
        description: `Failed to map ${end.name} module instance ID ${hex(instanceId)} for data link`,
        component: 'DataLinkBuilder',
        tag: 'data-link-building',
      });
      missing.push(end.moduleWord);
    }
    return moduleRef;
  }

  /** §9.1 Step 2: the port of one end, on its found module, or undefined (logged, word added to `missing`). */
  private findPort(
    {end, instanceId, portId}: DataLinkEndIds,
    moduleRef: EntityRef<'SpfModule'>,
    missing: DataLinkEndpointPart[],
  ): EntityRef<'DataPort'> | undefined {
    const portRef = end.getPortRef(
      this.foreignKeyMapper,
      asNaturalId(instanceId),
      asNaturalId(portId),
    );
    if (!portRef) {
      this.logger?.logWarn({
        eventName: end.portEvent,
        description: `Failed to map ${end.name} port ID ${hex(portId)} for ${moduleLabel(moduleRef)} in data link`,
        component: 'DataLinkBuilder',
        tag: 'data-link-building',
      });
      missing.push(end.portWord);
    }
    return portRef;
  }

  /** §9.1 Step 3: the subgraph systemId of one end's found module, or undefined (logged, word added to `missing`). */
  private findSubgraph(
    {end, instanceId}: DataLinkEndIds,
    missing: DataLinkEndpointPart[],
  ): number | undefined {
    const subgraphSystemId =
      this.foreignKeyMapper.getSubgraphSystemIdForModuleInstance(
        asNaturalId(instanceId),
      );
    if (subgraphSystemId === undefined) {
      this.logger?.logWarn({
        eventName: end.subgraphEvent,
        description: `Failed to resolve ${end.subgraphName} subgraph for module instance ${hex(instanceId)}`,
        component: 'DataLinkBuilder',
        tag: 'data-link-building',
      });
      missing.push(end.subgraphWord);
    }
    return subgraphSystemId;
  }
}

/** One of the fixed words of `DATA_LINK_ENDPOINT_PART`. */
type DataLinkEndpointPart =
  (typeof DATA_LINK_ENDPOINT_PART)[keyof typeof DATA_LINK_ENDPOINT_PART];

/** What differs between the source and the destination end in the endpoint checks of §9.1. */
interface DataLinkEnd {
  /** 'source' or 'destination', as written in the module and port log lines. */
  name: string;
  /** 'source' or 'dest', as written in the subgraph log line. */
  subgraphName: string;
  /** Log event when the module instance is not found. */
  moduleEvent: string;
  /** Log event when the port is not found. */
  portEvent: string;
  /** Log event when the module's subgraph is not found. */
  subgraphEvent: string;
  /** Word added to `missing` when the module instance is not found. */
  moduleWord: DataLinkEndpointPart;
  /** Word added to `missing` when the port is not found. */
  portWord: DataLinkEndpointPart;
  /** Word added to `missing` when the module's subgraph is not found. */
  subgraphWord: DataLinkEndpointPart;
  /** Looks up this end's port: the output port for the source, the input port for the destination. */
  getPortRef(
    mapper: ForeignKeyMapper,
    instanceNaturalId: NaturalId,
    portNaturalId: NaturalId,
  ): EntityRef<'DataPort'> | undefined;
}

/** One end of a data link record: which end it is and the file's IDs for it. */
interface DataLinkEndIds {
  /** Which end this is. */
  end: DataLinkEnd;
  /** The file's module instance ID for this end. */
  instanceId: number;
  /** The file's port ID for this end. */
  portId: number;
}

const SOURCE_END: DataLinkEnd = {
  name: 'source',
  subgraphName: 'source',
  moduleEvent: 'source_module_mapping_failed',
  portEvent: 'source_port_mapping_failed',
  subgraphEvent: 'source_subgraph_mapping_failed',
  moduleWord: DATA_LINK_ENDPOINT_PART.SourceModule,
  portWord: DATA_LINK_ENDPOINT_PART.SourcePort,
  subgraphWord: DATA_LINK_ENDPOINT_PART.SourceSubgraph,
  getPortRef: (mapper, instanceNaturalId, portNaturalId) =>
    mapper.getSourceDataPortRef(instanceNaturalId, portNaturalId),
};

const DESTINATION_END: DataLinkEnd = {
  name: 'destination',
  subgraphName: 'dest',
  moduleEvent: 'destination_module_mapping_failed',
  portEvent: 'destination_port_mapping_failed',
  subgraphEvent: 'dest_subgraph_mapping_failed',
  moduleWord: DATA_LINK_ENDPOINT_PART.DestinationModule,
  portWord: DATA_LINK_ENDPOINT_PART.DestinationPort,
  subgraphWord: DATA_LINK_ENDPOINT_PART.DestinationSubgraph,
  getPortRef: (mapper, instanceNaturalId, portNaturalId) =>
    mapper.getDestinationDataPortRef(instanceNaturalId, portNaturalId),
};

/**
 * §9.1 Step 4: an end whose subgraph is missing is named by its module, so
 * the text can say "subgraph of <module>"; its port ref is cleared.
 */
function endpointRefs(
  missing: readonly DataLinkEndpointPart[],
  refs: DataLinkEndpointRefs,
): DataLinkEndpointRefs {
  return {
    sourceModuleRef: refs.sourceModuleRef,
    sourcePortRef: missing.includes(DATA_LINK_ENDPOINT_PART.SourceSubgraph)
      ? undefined
      : refs.sourcePortRef,
    destModuleRef: refs.destModuleRef,
    destPortRef: missing.includes(DATA_LINK_ENDPOINT_PART.DestinationSubgraph)
      ? undefined
      : refs.destPortRef,
  };
}

/** The link type of a record: EC if the UI metadata marks it, else inter-use-case if dangling, else normal. */
function dataLinkTypeOf(
  property: DataLinkProperty,
  ecLookup: Map<string, boolean>,
): DataLinkType {
  const isEc =
    ecLookup.get(
      `${property.sourceInstanceId}:${property.sourcePortId}:${property.destinationInstanceId}:${property.destinationPortId}`,
    ) ?? false;
  if (isEc) {
    return DATA_LINK_TYPE.Ec;
  }
  return property.isInterGraph
    ? DATA_LINK_TYPE.InterUsecase
    : DATA_LINK_TYPE.Normal;
}

/** The file's own IDs for a data link record, without `isInterGraph`. */
function toDataLinkFileIds(property: DataLinkProperty): DataLinkFileIds {
  return {
    sourceInstanceId: property.sourceInstanceId,
    sourcePortId: property.sourcePortId,
    destinationInstanceId: property.destinationInstanceId,
    destinationPortId: property.destinationPortId,
  };
}

/** A file ID or systemId written as hex for a log line. */
function hex(value: number): string {
  return BinaryUtils.toHexString(value);
}

/** A module named for a log line: `Module '<alias or definition name>' (0x<systemId>)`. */
function moduleLabel(ref: EntityRef<'SpfModule'>): string {
  const name = ref.identity?.alias ?? ref.identity?.definitionName ?? 'unknown';
  return `Module '${name}' (${hex(ref.systemId)})`;
}

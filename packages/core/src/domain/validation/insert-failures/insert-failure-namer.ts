/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {
  ControlPortRef,
  DataPortRef,
  EntityRef,
  LinkEndpoint,
  NamedKeyValue,
  NamedNaturalId,
  PortIdentity,
} from '../../identity/entity-identity.js';
import {ENTITY_TYPE} from '../../../shared/entity-type.js';
import type {
  ControlLinkInsertFailureNaming,
  DataLinkInsertFailureNaming,
  InsertFailureLinkEnd,
  InsertFailureNaming,
} from './insert-failure-fact.js';
import {
  INSERT_FAILURE_PART,
  type InsertFailurePart,
} from './insert-failure-reason.js';

/** A row named by its name and natural ID from the file. */
export interface NamedRow {
  /** The systemId the builder gave the row. */
  readonly systemId: number;
  /** The row's name from the file. */
  readonly name: string;
  /** The row's natural ID from the file. */
  readonly naturalId: number;
}

/** A port of a module or a subsystem. */
export interface PortRow {
  /** The port's systemId; a link refers to the port by it. */
  readonly systemId: number;
  /** The port's natural ID from the file. */
  readonly naturalId: number;
  /** The port's name; a port may have none. */
  readonly name?: string | null;
}

/** The ports of a module or a subsystem. */
export interface NodePorts {
  /** Its data ports. */
  readonly dataPorts: readonly PortRow[];
  /** Its control ports. */
  readonly controlPorts: readonly PortRow[];
}

/** A key definition with its values; names the pairs of a use case GKV. */
export interface KeyDefinitionRow extends NamedRow {
  /** The values of the key. */
  readonly values: readonly NamedRow[];
}

/** An SPF module: what its identity and its ports need. */
export interface SpfModuleRow extends NodePorts {
  /** The systemId the builder gave the module. */
  readonly systemId: number;
  /** The module's instance ID from the file. */
  readonly naturalId: number;
  /** The module's alias, when it has one. */
  readonly alias?: string;
  /** The systemId of the module's definition; gives the definition name. */
  readonly definitionSystemId: number;
}

/** A subsystem: its name, its natural ID and its ports. */
export interface SubsystemRow extends NamedRow, NodePorts {}

/**
 * A module or subsystem of which the DB refused a row: what the naming of
 * link ends needs from `BulkInsertError`.
 */
export interface RefusedNode {
  /** The systemId the builder gave the module or subsystem. */
  readonly systemId: number;
  /** False when the node's own row was refused. */
  readonly parentSaved: boolean;
  /** Every refused row of the node; only `part` is read. */
  readonly failures: readonly {readonly part?: InsertFailurePart}[];
}

/** The entity types whose identity is their name and natural ID. */
type NamedEntityType =
  | typeof ENTITY_TYPE.KeyDefinition
  | typeof ENTITY_TYPE.TagDefinition
  | typeof ENTITY_TYPE.SpfModuleDefinition
  | typeof ENTITY_TYPE.Subgraph
  | typeof ENTITY_TYPE.Subsystem;

/** Names a row whose identity is its name and natural ID. */
export function namedRow(
  entityType: NamedEntityType,
  row: NamedRow,
): InsertFailureNaming {
  return {
    reference: {
      entityType,
      systemId: row.systemId,
      identity: {name: row.name, naturalId: row.naturalId},
    },
    name: row.name,
    naturalId: row.naturalId,
  };
}

/** Names a row of a type without an identity type, through params. */
export function paramsRow(row: {
  readonly name?: string;
  readonly naturalId?: number;
}): InsertFailureNaming {
  return {
    ...(row.name !== undefined && {name: row.name}),
    ...(row.naturalId !== undefined && {naturalId: row.naturalId}),
  };
}

/** Names a container by its natural ID; containers have no name. */
export function containerRow(row: {
  readonly systemId: number;
  readonly naturalId: number;
}): InsertFailureNaming {
  return {
    reference: {
      entityType: ENTITY_TYPE.Container,
      systemId: row.systemId,
      identity: {naturalId: row.naturalId},
    },
    naturalId: row.naturalId,
  };
}

/**
 * Names refused rows whose identity needs other rows of the same upload:
 * a module needs its definition, a link needs the ports at
 * both ends, a use case needs its GKV keys and values.
 *
 * The orchestrator adds each kind of row as it builds it, before the rows
 * that need it are inserted, and reports refused modules and subsystems
 * before links are inserted. When a lookup has no match, the reference has
 * no identity, and the file values name the row.
 */
export class InsertFailureNamer {
  /** Module definition systemId → its name and natural ID (SPF and driver). */
  private readonly moduleDefinitions = new Map<number, NamedNaturalId>();
  /** Value definition systemId → its key and value; names a use case GKV. */
  private readonly keyValues = new Map<number, NamedKeyValue>();
  /** Data port systemId → the port and its node; names a data link's ends. */
  private readonly dataEndpoints = new Map<number, KnownEndpoint>();
  /** Control port systemId → the port and its node; names a control link's ends. */
  private readonly controlEndpoints = new Map<number, KnownEndpoint>();
  /** Modules and subsystems whose data ports are not confirmed stored, by systemId. */
  private readonly unconfirmedDataNodes = new Set<number>();
  /** Modules and subsystems whose control ports are not confirmed stored, by systemId. */
  private readonly unconfirmedControlNodes = new Set<number>();

  /** Keeps the names of every key and value, for use case GKVs. */
  addKeyDefinitions(keys: readonly KeyDefinitionRow[]): void {
    for (const key of keys) {
      const keyIdentity = {name: key.name, naturalId: key.naturalId};
      for (const value of key.values) {
        this.keyValues.set(value.systemId, {
          key: keyIdentity,
          value: {name: value.name, naturalId: value.naturalId},
        });
      }
    }
  }

  /** Keeps the name and natural ID of SPF or driver module definitions. */
  addModuleDefinitions(definitions: readonly NamedRow[]): void {
    for (const definition of definitions) {
      this.moduleDefinitions.set(definition.systemId, {
        name: definition.name,
        naturalId: definition.naturalId,
      });
    }
  }

  /** Keeps the ports of SPF modules; call after addModuleDefinitions(). */
  addSpfModules(modules: readonly SpfModuleRow[]): void {
    for (const module of modules) {
      this.addPorts(this.spfModuleRef(module), module.naturalId, module);
    }
  }

  /** Keeps the ports of subsystems. */
  addSubsystems(subsystems: readonly SubsystemRow[]): void {
    for (const subsystem of subsystems) {
      this.addPorts(
        {
          entityType: ENTITY_TYPE.Subsystem,
          systemId: subsystem.systemId,
          identity: {name: subsystem.name, naturalId: subsystem.naturalId},
        },
        subsystem.naturalId,
        subsystem,
      );
    }
  }

  /**
   * Keeps which modules or subsystems the DB refused a row of. Their ports
   * are no longer confirmed stored: all of them when the node's own row was
   * refused, else those of the kind (data or control) of a refused port. A
   * failure does not say which port was refused, so one refused port makes
   * every port of its kind unconfirmed.
   */
  addRefusedNodes(nodes: readonly RefusedNode[]): void {
    for (const node of nodes) {
      const parts = new Set(node.failures.map(failure => failure.part));
      if (!node.parentSaved || parts.has(INSERT_FAILURE_PART.DATA_PORT)) {
        this.unconfirmedDataNodes.add(node.systemId);
      }
      if (!node.parentSaved || parts.has(INSERT_FAILURE_PART.CONTROL_PORT)) {
        this.unconfirmedControlNodes.add(node.systemId);
      }
    }
  }

  /**
   * Names an SPF module: by a reference, and by its alias (else its
   * definition's name) and its instance ID from the file.
   */
  spfModule(module: SpfModuleRow): InsertFailureNaming {
    const name =
      module.alias ??
      this.moduleDefinitions.get(module.definitionSystemId)?.name;
    return {
      reference: this.spfModuleRef(module),
      ...(name !== undefined && {name}),
      naturalId: module.naturalId,
    };
  }

  /** Names a driver module through params, with its definition's name and natural ID. */
  driverModule(driverModule: {
    readonly definitionSystemId: number;
  }): InsertFailureNaming {
    return paramsRow(
      this.moduleDefinitions.get(driverModule.definitionSystemId) ?? {},
    );
  }

  /** Names a data link by the ports at its two ends. */
  dataLink(link: {
    readonly systemId: number;
    readonly sourcePortSystemId: number;
    readonly destinationPortSystemId: number;
  }): DataLinkInsertFailureNaming {
    const source = this.dataEndpoints.get(link.sourcePortSystemId);
    const destination = this.dataEndpoints.get(link.destinationPortSystemId);
    return {
      reference:
        source && destination
          ? {
              entityType: ENTITY_TYPE.DataLink,
              systemId: link.systemId,
              identity: {
                source: source.endpoint,
                destination: destination.endpoint,
              },
            }
          : {entityType: ENTITY_TYPE.DataLink, systemId: link.systemId},
      source: this.dataLinkEnd(link.sourcePortSystemId, source),
      destination: this.dataLinkEnd(link.destinationPortSystemId, destination),
    };
  }

  /** Names a control link by the ports at its two ends. */
  controlLink(link: {
    readonly systemId: number;
    readonly nodeAPortSystemId: number;
    readonly nodeBPortSystemId: number;
  }): ControlLinkInsertFailureNaming {
    const first = this.controlEndpoints.get(link.nodeAPortSystemId);
    const second = this.controlEndpoints.get(link.nodeBPortSystemId);
    return {
      reference:
        first && second
          ? {
              entityType: ENTITY_TYPE.ControlLink,
              systemId: link.systemId,
              identity: {endpoints: [first.endpoint, second.endpoint]},
            }
          : {entityType: ENTITY_TYPE.ControlLink, systemId: link.systemId},
      peer1: this.controlLinkEnd(link.nodeAPortSystemId, first),
      peer2: this.controlLinkEnd(link.nodeBPortSystemId, second),
    };
  }

  /**
   * Names a use case: by a reference with its alias and its GKV, in key
   * vector order, and by its alias from the file. Its GKV values can only
   * be named by references, so they are not file values.
   */
  useCase(usecase: {
    readonly systemId: number;
    readonly alias?: string;
    readonly keyVector: {readonly valueSystemIds: readonly number[]};
  }): InsertFailureNaming {
    const gkv = usecase.keyVector.valueSystemIds.map(id =>
      this.keyValues.get(id),
    );
    const name = usecase.alias !== undefined && {name: usecase.alias};
    if (gkv.includes(undefined)) {
      return {
        reference: {
          entityType: ENTITY_TYPE.UseCase,
          systemId: usecase.systemId,
        },
        ...name,
      };
    }
    return {
      reference: {
        entityType: ENTITY_TYPE.UseCase,
        systemId: usecase.systemId,
        identity: {
          ...(usecase.alias !== undefined && {alias: usecase.alias}),
          gkv: gkv as NamedKeyValue[],
        },
      },
      ...name,
    };
  }

  /** One end of a data link: its port when confirmed stored, else its file IDs. */
  private dataLinkEnd(
    portSystemId: number,
    known: KnownEndpoint | undefined,
  ): InsertFailureLinkEnd<DataPortRef> {
    if (!known) return {};
    if (this.unconfirmedDataNodes.has(known.endpoint.node.systemId)) {
      return fileIds(known);
    }
    return {
      port: {
        entityType: ENTITY_TYPE.DataPort,
        systemId: portSystemId,
        identity: known.endpoint,
      },
    };
  }

  /** One end of a control link: its port when confirmed stored, else its file IDs. */
  private controlLinkEnd(
    portSystemId: number,
    known: KnownEndpoint | undefined,
  ): InsertFailureLinkEnd<ControlPortRef> {
    if (!known) return {};
    if (this.unconfirmedControlNodes.has(known.endpoint.node.systemId)) {
      return fileIds(known);
    }
    return {
      port: {
        entityType: ENTITY_TYPE.ControlPort,
        systemId: portSystemId,
        identity: known.endpoint,
      },
    };
  }

  /** A module reference; it has an identity only when its definition is known. */
  private spfModuleRef(module: SpfModuleRow): EntityRef<'SpfModule'> {
    const definition = this.moduleDefinitions.get(module.definitionSystemId);
    if (!definition) {
      return {entityType: ENTITY_TYPE.SpfModule, systemId: module.systemId};
    }
    return {
      entityType: ENTITY_TYPE.SpfModule,
      systemId: module.systemId,
      identity: {
        ...(module.alias !== undefined && {alias: module.alias}),
        definitionName: definition.name,
        naturalId: module.naturalId,
      },
    };
  }

  private addPorts(
    node: EntityRef<'SpfModule'> | EntityRef<'Subsystem'>,
    nodeNaturalId: number,
    ports: NodePorts,
  ): void {
    for (const port of ports.dataPorts) {
      this.dataEndpoints.set(port.systemId, {
        endpoint: {node, port: portIdentity(port)},
        nodeNaturalId,
      });
    }
    for (const port of ports.controlPorts) {
      this.controlEndpoints.set(port.systemId, {
        endpoint: {node, port: portIdentity(port)},
        nodeNaturalId,
      });
    }
  }
}

/** A port of the upload, with what names it as a link end. */
interface KnownEndpoint {
  /** The port and its module or subsystem. */
  readonly endpoint: LinkEndpoint;
  /** The module's instance ID or the subsystem's ID from the file; set even when the node has no identity. */
  readonly nodeNaturalId: number;
}

/** A link end named by its file IDs. */
function fileIds(known: KnownEndpoint): {
  readonly instanceId: number;
  readonly portId: number;
} {
  return {
    instanceId: known.nodeNaturalId,
    portId: known.endpoint.port.naturalId,
  };
}

/** A port's name (null when it has none) and natural ID. */
function portIdentity(port: PortRow): PortIdentity {
  return {name: port.name ?? null, naturalId: port.naturalId};
}

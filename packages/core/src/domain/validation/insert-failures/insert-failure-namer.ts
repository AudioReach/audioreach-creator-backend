/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {
  EntityRef,
  LinkEndpoint,
  NamedKeyValue,
  NamedNaturalId,
  PortIdentity,
} from '../../identity/entity-identity.js';
import {ENTITY_TYPE} from '../../../shared/entity-type.js';
import type {InsertFailureNaming} from './insert-failure-fact.js';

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

/** The entity types whose identity is their name and natural ID. */
type NamedEntityType =
  | typeof ENTITY_TYPE.KeyDefinition
  | typeof ENTITY_TYPE.TagDefinition
  | typeof ENTITY_TYPE.SpfModuleDefinition
  | typeof ENTITY_TYPE.Subgraph
  | typeof ENTITY_TYPE.Subsystem;

/** Names a row whose identity is its name and natural ID, by a reference. */
export function namedRow(
  entityType: NamedEntityType,
  row: NamedRow,
): InsertFailureNaming {
  const impactedEntity: EntityRef = {
    entityType,
    systemId: row.systemId,
    identity: {name: row.name, naturalId: row.naturalId},
  };
  return {impactedEntity};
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
    impactedEntity: {
      entityType: ENTITY_TYPE.Container,
      systemId: row.systemId,
      identity: {naturalId: row.naturalId},
    },
  };
}

/**
 * Names refused rows whose identity needs other rows of the same upload
 * (Spec gaps 2): a module needs its definition, a link needs the ports at
 * both ends, a use case needs its GKV keys and values.
 *
 * The orchestrator adds each kind of row as it builds it, before the rows
 * that need it are inserted. When a lookup has no match, the reference has
 * no identity, and the renderer writes its systemId fallback.
 */
export class InsertFailureNamer {
  /** Module definition systemId → its name and natural ID (SPF and driver). */
  private readonly moduleDefinitions = new Map<number, NamedNaturalId>();
  /** Value definition systemId → its key and value; names a use case GKV. */
  private readonly keyValues = new Map<number, NamedKeyValue>();
  /** Data port systemId → the port and its node; names a data link's ends. */
  private readonly dataEndpoints = new Map<number, LinkEndpoint>();
  /** Control port systemId → the port and its node; names a control link's ends. */
  private readonly controlEndpoints = new Map<number, LinkEndpoint>();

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
      this.addPorts(this.spfModuleRef(module), module);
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
        subsystem,
      );
    }
  }

  /** Names an SPF module by a reference. */
  spfModule(module: SpfModuleRow): InsertFailureNaming {
    return {impactedEntity: this.spfModuleRef(module)};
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
  }): InsertFailureNaming {
    const source = this.dataEndpoints.get(link.sourcePortSystemId);
    const destination = this.dataEndpoints.get(link.destinationPortSystemId);
    return {
      impactedEntity:
        source && destination
          ? {
              entityType: ENTITY_TYPE.DataLink,
              systemId: link.systemId,
              identity: {source, destination},
            }
          : {entityType: ENTITY_TYPE.DataLink, systemId: link.systemId},
    };
  }

  /** Names a control link by the ports at its two ends. */
  controlLink(link: {
    readonly systemId: number;
    readonly nodeAPortSystemId: number;
    readonly nodeBPortSystemId: number;
  }): InsertFailureNaming {
    const first = this.controlEndpoints.get(link.nodeAPortSystemId);
    const second = this.controlEndpoints.get(link.nodeBPortSystemId);
    return {
      impactedEntity:
        first && second
          ? {
              entityType: ENTITY_TYPE.ControlLink,
              systemId: link.systemId,
              identity: {endpoints: [first, second]},
            }
          : {entityType: ENTITY_TYPE.ControlLink, systemId: link.systemId},
    };
  }

  /** Names a use case by its alias and its GKV, in key vector order. */
  useCase(usecase: {
    readonly systemId: number;
    readonly alias?: string;
    readonly keyVector: {readonly valueSystemIds: readonly number[]};
  }): InsertFailureNaming {
    const gkv = usecase.keyVector.valueSystemIds.map(id =>
      this.keyValues.get(id),
    );
    if (gkv.includes(undefined)) {
      return {
        impactedEntity: {
          entityType: ENTITY_TYPE.UseCase,
          systemId: usecase.systemId,
        },
      };
    }
    return {
      impactedEntity: {
        entityType: ENTITY_TYPE.UseCase,
        systemId: usecase.systemId,
        identity: {
          ...(usecase.alias !== undefined && {alias: usecase.alias}),
          gkv: gkv as NamedKeyValue[],
        },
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
    ports: NodePorts,
  ): void {
    for (const port of ports.dataPorts) {
      this.dataEndpoints.set(port.systemId, {node, port: portIdentity(port)});
    }
    for (const port of ports.controlPorts) {
      this.controlEndpoints.set(port.systemId, {
        node,
        port: portIdentity(port),
      });
    }
  }
}

/** A port's name (null when it has none) and natural ID. */
function portIdentity(port: PortRow): PortIdentity {
  return {name: port.name ?? null, naturalId: port.naturalId};
}

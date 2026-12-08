/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {
  EntityIdentityMap,
  EntityRef,
  IdentifiedEntityRef,
} from '../../domain/identity/entity-identity.js';
import type {EntityType} from '../../shared/entity-type.js';
import type {Logger} from '../../shared/types/logger.interface.js';
import type {BatchRead, FailedEntity} from '../ports/persistence/batch-read.js';
import type {QueryServices} from '../ports/persistence/query-services/query-services.js';
import type {UnitOfWork} from '../ports/persistence/unit-of-work.js';
import {IdentityFormatter} from './identity-formatter.js';

/** Reads the identities of entities of type `E` in one file. */
export type IdentityRead<E extends keyof EntityIdentityMap> = (
  fileSystemId: number,
  systemIds: readonly number[],
) => Promise<BatchRead<IdentifiedEntityRef<E>, E>>;

/**
 * The identity read of each entity type. A type without a read is named by
 * the systemId fallback.
 */
export type IdentityReads = {
  readonly [E in keyof EntityIdentityMap]?: IdentityRead<E>;
};

/**
 * An entity reference as shown to people: `systemId` for machines and one
 * display string, written by `IdentityFormatter` (the natural identity, or
 * the systemId fallback when the identity is unknown).
 */
export interface RenderedEntityRef {
  readonly entityType: EntityType;
  readonly systemId: number;
  readonly displayName: string;
}

/** An identity read with its entity type erased, so it can be looked up by any type. */
type AnyIdentityRead = (
  fileSystemId: number,
  systemIds: readonly number[],
) => Promise<{
  readonly entityType: EntityType;
  readonly items: readonly EntityRef[];
  readonly failed: readonly FailedEntity[];
}>;

/** The identities read, by `refKey`, and the reads that threw. */
interface ReadResult {
  readonly found: ReadonlyMap<string, EntityRef>;
  readonly errors: readonly {entityType: EntityType; error: unknown}[];
}

const formatter = new IdentityFormatter();

/**
 * Turns entity references into the names people see, the same way for issues
 * and logs.
 *
 * A reference without `identity` is read, with one batched read per entity
 * type; a reference with `identity` is named by it, without a read. A
 * deleted entity is named by the identity its read returns with the
 * failure; an entity that is still unknown is named as
 * `<label> with systemId: 0x...`.
 *
 * In a command, name before commit or rollback: the reads see the session
 * only while the unit of work is open. They do not see changes still held in
 * the pending change cache; for an entity the command created or changed
 * through cached edit actions, set `identity` on the reference.
 */
export class EntityNamer {
  constructor(
    private readonly reads: IdentityReads,
    private readonly fileSystemId: number,
    private readonly logger?: Logger,
  ) {}

  /** Reads through the repositories of `uow`; sees the session's changes. */
  static forUnitOfWork(uow: UnitOfWork, logger?: Logger): EntityNamer {
    return new EntityNamer(
      unitOfWorkReads(uow),
      uow.getWriteContext().session.fileSystemId,
      logger,
    );
  }

  /** Reads through the query services, for query handlers. */
  static forQueryServices(
    qs: QueryServices,
    fileSystemId: number,
    logger?: Logger,
  ): EntityNamer {
    return new EntityNamer(queryServiceReads(qs), fileSystemId, logger);
  }

  /**
   * The name of each reference, in the same order. For logs. Never throws:
   * when a read fails, its references get the systemId fallback, and one
   * warning is logged for the call.
   */
  async names(refs: readonly EntityRef[]): Promise<string[]> {
    const {found, errors} = await this.read(refs);
    if (errors.length > 0) this.warnReadFailed(errors);
    return refs.map(ref => nameOf(ref, found));
  }

  /** `names` for one reference. */
  async name(ref: EntityRef): Promise<string> {
    const [name] = await this.names([ref]);
    return name;
  }

  /**
   * The references with `displayName` set, in the same order. For issues:
   * throws the first read error, because an issue is part of the result.
   */
  async resolve(refs: readonly EntityRef[]): Promise<RenderedEntityRef[]> {
    const {found, errors} = await this.read(refs);
    if (errors.length > 0) throw errors[0].error;
    return refs.map(ref => ({
      entityType: ref.entityType,
      systemId: ref.systemId,
      displayName: nameOf(ref, found),
    }));
  }

  /**
   * Reads the identity of every reference without one, with one read per
   * entity type: found entities, and failed ones whose identity is known
   * (deleted entities). A read that throws is reported in `errors`; the
   * other reads still count.
   */
  private async read(refs: readonly EntityRef[]): Promise<ReadResult> {
    const groups = groupByType(refs, this.reads);
    if (groups.size === 0) return {found: new Map(), errors: []};

    // Run the reads of all entity types at the same time. `async` turns a
    // read that throws at once into a rejected promise, so it is collected.
    const entries = [...groups.entries()];
    const settled = await Promise.allSettled(
      entries.map(async ([, {read, ids}]) => read(this.fileSystemId, [...ids])),
    );

    const found = new Map<string, EntityRef>();
    const errors: {entityType: EntityType; error: unknown}[] = [];
    for (const [index, outcome] of settled.entries()) {
      if (outcome.status === 'fulfilled') {
        addIdentities(found, outcome.value);
      } else {
        errors.push({entityType: entries[index][0], error: outcome.reason});
      }
    }
    return {found, errors};
  }

  private warnReadFailed(
    errors: readonly {entityType: EntityType; error: unknown}[],
  ): void {
    const first = errors[0].error;
    this.logger?.logWarn({
      eventName: 'entity.name.failed',
      description: `Could not read the identity of ${errors
        .map(e => e.entityType)
        .join(', ')}; named by systemId.`,
      component: 'EntityNamer',
      tag: 'entity-naming',
      error: first instanceof Error ? first : new Error(String(first)),
    });
  }
}

/**
 * The systemIds of the references without identity, by entity type, with
 * each type's read. The Set drops an ID referenced more than once. A type
 * without a read is skipped; its references get the systemId fallback.
 */
function groupByType(
  refs: readonly EntityRef[],
  identityReads: IdentityReads,
): Map<EntityType, {read: AnyIdentityRead; ids: Set<number>}> {
  // Erase the per-type read signatures so a read can be looked up by a
  // runtime `entityType`. Every read returns the same result shape.
  const reads: Partial<Record<EntityType, AnyIdentityRead>> = identityReads;
  const groups = new Map<
    EntityType,
    {read: AnyIdentityRead; ids: Set<number>}
  >();
  for (const {entityType, systemId, identity} of refs) {
    if (identity !== undefined) continue;
    const read = reads[entityType];
    if (read === undefined) continue;

    let group = groups.get(entityType);
    if (group === undefined) {
      group = {read, ids: new Set<number>()};
      groups.set(entityType, group);
    }
    group.ids.add(systemId);
  }
  return groups;
}

/**
 * Adds every known identity of one read to `found`, by `refKey`: found
 * entities, and failed ones whose identity is known (deleted entities).
 */
function addIdentities(
  found: Map<string, EntityRef>,
  {entityType, items, failed}: Awaited<ReturnType<AnyIdentityRead>>,
): void {
  for (const item of items) {
    found.set(refKey(entityType, item.systemId), item);
  }
  // A deleted entity fails the read but can still return its identity.
  for (const {systemId, identity} of failed) {
    if (identity === undefined) continue;
    found.set(refKey(entityType, systemId), {
      entityType,
      systemId,
      identity,
    } as EntityRef);
  }
}

/** The key of a reference; it includes the type, since types can share a systemId. */
function refKeyOf(ref: EntityRef): string {
  return refKey(ref.entityType, ref.systemId);
}

/** The name of `ref`: its own identity, else the one read, else the fallback. */
function nameOf(ref: EntityRef, found: ReadonlyMap<string, EntityRef>): string {
  if (ref.identity !== undefined) return formatter.format(ref);
  return formatter.format(found.get(refKeyOf(ref)) ?? ref);
}

function refKey(entityType: EntityType, systemId: number): string {
  return `${entityType}:${systemId}`;
}

/** The identity reads of a command's unit of work; they see the session overlay. */
export function unitOfWorkReads(uow: UnitOfWork): IdentityReads {
  return {
    UseCase: (fileId, ids) =>
      uow.getUsecaseRepository().findUseCaseIdentities(fileId, ids),
    Subgraph: (fileId, ids) =>
      uow.getSubgraphRepository().findSubgraphIdentities(fileId, ids),
    SpfModule: (fileId, ids) =>
      uow.getModuleRepository().findSpfModuleIdentities(fileId, ids),
    Container: (fileId, ids) =>
      uow.getContainerRepository().findContainerIdentities(fileId, ids),
    Subsystem: (fileId, ids) =>
      uow.getSubsystemRepository().findSubsystemIdentities(fileId, ids),
    DataPort: (fileId, ids) =>
      uow.getModuleRepository().findDataPortIdentities(fileId, ids),
    ControlPort: (fileId, ids) =>
      uow.getModuleRepository().findControlPortIdentities(fileId, ids),
    DataLink: (fileId, ids) =>
      uow.getDataLinkRepository().findDataLinkIdentities(fileId, ids),
    ControlLink: (fileId, ids) =>
      uow.getControlLinkRepository().findControlLinkIdentities(fileId, ids),
    Ckv: (fileId, ids) =>
      uow.getModuleRepository().findCkvIdentities(fileId, ids),
    Tag: (fileId, ids) =>
      uow.getModuleRepository().findTagIdentities(fileId, ids),
    Tkv: (fileId, ids) =>
      uow.getModuleRepository().findTkvIdentities(fileId, ids),
    KeyDefinition: (fileId, ids) =>
      uow
        .getKeyValueDefinitionRepository()
        .findKeyDefinitionIdentities(fileId, ids),
    ValueDefinition: (fileId, ids) =>
      uow
        .getKeyValueDefinitionRepository()
        .findValueDefinitionIdentities(fileId, ids),
    TagDefinition: (fileId, ids) =>
      uow.getTagDefinitionRepository().findTagDefinitionIdentities(fileId, ids),
    SpfModuleDefinition: (fileId, ids) =>
      uow
        .getModuleDefinitionRepository()
        .findSpfModuleDefinitionIdentities(fileId, ids),
    SpfModuleParameterDefinition: (fileId, ids) =>
      uow
        .getModuleDefinitionRepository()
        .findSpfModuleParameterDefinitionIdentities(fileId, ids),
  };
}

/**
 * The identity reads of the query services, for handlers without a unit of
 * work. They see the active session of the file.
 */
export function queryServiceReads(qs: QueryServices): IdentityReads {
  return {
    UseCase: (fileId, ids) =>
      qs.useCaseQueryService.findUseCaseIdentities(fileId, ids),
    Subgraph: (fileId, ids) =>
      qs.subgraphQueryService.findSubgraphIdentities(fileId, ids),
    SpfModule: (fileId, ids) =>
      qs.nodeQueryService.findSpfModuleIdentities(fileId, ids),
    Subsystem: (fileId, ids) =>
      qs.nodeQueryService.findSubsystemIdentities(fileId, ids),
    Container: (fileId, ids) =>
      qs.containerQueryService.findContainerIdentities(fileId, ids),
    DataPort: (fileId, ids) =>
      qs.nodeQueryService.findDataPortIdentities(fileId, ids),
    ControlPort: (fileId, ids) =>
      qs.nodeQueryService.findControlPortIdentities(fileId, ids),
    DataLink: (fileId, ids) =>
      qs.dataLinkQueryService.findDataLinkIdentities(fileId, ids),
    ControlLink: (fileId, ids) =>
      qs.controlLinkQueryService.findControlLinkIdentities(fileId, ids),
    Ckv: (fileId, ids) =>
      qs.spfModuleQueryService.findCkvIdentities(fileId, ids),
    Tag: (fileId, ids) =>
      qs.spfModuleQueryService.findTagIdentities(fileId, ids),
    Tkv: (fileId, ids) =>
      qs.spfModuleQueryService.findTkvIdentities(fileId, ids),
    KeyDefinition: (fileId, ids) =>
      qs.keyValueDefQueryService.findKeyDefinitionIdentities(fileId, ids),
    ValueDefinition: (fileId, ids) =>
      qs.keyValueDefQueryService.findValueDefinitionIdentities(fileId, ids),
    TagDefinition: (fileId, ids) =>
      qs.tagDefinitionQueryService.findTagDefinitionIdentities(fileId, ids),
    SpfModuleDefinition: (fileId, ids) =>
      qs.spfModuleDefinitionQueryService.findSpfModuleDefinitionIdentities(
        fileId,
        ids,
      ),
    SpfModuleParameterDefinition: (fileId, ids) =>
      qs.spfModuleDefinitionQueryService.findSpfModuleParameterDefinitionIdentities(
        fileId,
        ids,
      ),
  };
}

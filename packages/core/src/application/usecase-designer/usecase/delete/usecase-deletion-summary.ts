/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {DeleteControlLinkResult} from '../../control-links/dto/delete-control-link.dto.js';
import type {DeleteDataLinkResult} from '../../data-links/dto/delete-data-link.dto.js';
import type {DeleteSpfModuleResult} from '../../spf-module/dto/delete-spf-module-result.schema.js';
import type {SubgraphDeletionResult} from '../../subgraph/delete/subgraph-deletion.service.js';
import type {EmptiedSubsystemsDeletion} from '../../subsystem/delete/subsystem-deletion.service.js';
import type {DeleteUsecasesResult} from '../dto/delete-usecases.schema.js';

/** The results of the deletes of one Delete Use Cases request. */
export interface UsecaseDeletionSummaryInput {
  readonly usecaseSystemIds: readonly number[];
  /**
   * Whether the file had subsystems before the request. The subsystem fields
   * appear only then, as in Delete Module.
   */
  readonly hasSubsystems: boolean;
  readonly subgraphs: SubgraphDeletionResult;
  /** The links between surviving subgraphs (FR-DU-03), one result per link. */
  readonly dataLinks: readonly DeleteDataLinkResult[];
  readonly controlLinks: readonly DeleteControlLinkResult[];
  /** The emptied subsystems, and the segments deleted with them. */
  readonly subsystems: EmptiedSubsystemsDeletion;
}

type Id = {systemId: string};
type DeletedLink = DeleteUsecasesResult['deleted']['dataLinks'][number];
type UpdatedSubsystem = NonNullable<
  DeleteUsecasesResult['updated']['subsystems']
>[number];

/** System IDs by owner: the segments of each link, the ports of a subsystem. */
type IdGroups = Map<string, Set<string>>;

function addIds(target: Set<string>, ids: readonly Id[]): void {
  for (const {systemId} of ids) target.add(systemId);
}

function addToGroup(
  groups: IdGroups,
  ownerSystemId: string,
  ids: readonly Id[],
): void {
  const group = groups.get(ownerSystemId) ?? new Set<string>();
  addIds(group, ids);
  groups.set(ownerSystemId, group);
}

const toIds = (systemIds: Iterable<string>): Id[] =>
  [...systemIds].map(systemId => ({systemId}));

/** Collects the results of every delete, each entity once. */
class SummaryBuilder {
  private readonly spfModules = new Set<string>();
  private readonly subgraphs = new Set<string>();
  private readonly deletedContainers = new Set<string>();
  /** The stack size of each updated container, from the last delete in it. */
  private readonly stackSizes = new Map<string, number>();
  private readonly dataLinks: IdGroups = new Map();
  private readonly controlLinks: IdGroups = new Map();
  private readonly unresolvedDataSegments = new Set<string>();
  private readonly unresolvedControlSegments = new Set<string>();
  private readonly clearedPorts: IdGroups = new Map();

  constructor(private readonly input: UsecaseDeletionSummaryInput) {}

  /**
   * Copies every part of a Delete Module result except `updated.usecases`
   * (see `buildUsecaseDeletionSummary`).
   */
  addModuleDelete({deleted, updated}: DeleteSpfModuleResult): void {
    addIds(this.spfModules, deleted.spfModules);
    addIds(this.subgraphs, deleted.subgraphs);
    addIds(this.deletedContainers, deleted.containers);
    for (const {systemId, stackSize} of updated.containers) {
      this.stackSizes.set(systemId, stackSize);
    }
    this.addLinks(this.dataLinks, deleted.dataLinks);
    this.addLinks(this.controlLinks, deleted.controlLinks);
    addIds(
      this.unresolvedDataSegments,
      deleted.unresolvedSubsystemDataLinks ?? [],
    );
    addIds(
      this.unresolvedControlSegments,
      deleted.unresolvedSubsystemControlLinks ?? [],
    );
    this.addClearedPorts(updated.subsystems ?? []);
  }

  /**
   * `deleteBySystemId` deletes one link or one segment, so its result names
   * at most one link. The segments deleted with a link are that link's.
   */
  addDataLinkDelete({deleted}: DeleteDataLinkResult): void {
    const [link] = deleted.dataLinks;
    if (link) {
      this.addLinks(this.dataLinks, [
        {systemId: link.systemId, subsystemLinks: deleted.subsystemDataLinks},
      ]);
    } else {
      addIds(this.unresolvedDataSegments, deleted.subsystemDataLinks);
    }
  }

  /** `addDataLinkDelete` for control links, with the intents it cleared. */
  addControlLinkDelete({deleted, updated}: DeleteControlLinkResult): void {
    const [link] = deleted.controlLinks;
    if (link) {
      this.addLinks(this.controlLinks, [
        {
          systemId: link.systemId,
          subsystemLinks: deleted.subsystemControlLinks,
        },
      ]);
    } else {
      addIds(this.unresolvedControlSegments, deleted.subsystemControlLinks);
    }
    this.addClearedPorts(updated.subsystems);
  }

  build(): DeleteUsecasesResult {
    const {hasSubsystems, subgraphs, subsystems, usecaseSystemIds} = this.input;
    const deletedSubsystems = new Set(
      subsystems.subsystems.map(subsystem => String(subsystem.systemId)),
    );
    const links = (groups: IdGroups): DeletedLink[] =>
      [...groups].map(([systemId, segments]) =>
        hasSubsystems
          ? {systemId, subsystemLinks: toIds(segments)}
          : {systemId},
      );

    return {
      deleted: {
        usecases: toIds(new Set(usecaseSystemIds.map(String))),
        spfModules: toIds(this.spfModules),
        subgraphs: toIds(
          new Set([
            ...this.subgraphs,
            ...subgraphs.emptySubgraphSystemIds.map(String),
          ]),
        ),
        containers: toIds(this.deletedContainers),
        dataLinks: links(this.dataLinks),
        controlLinks: links(this.controlLinks),
        ...(hasSubsystems
          ? {
              subsystems: toIds(deletedSubsystems),
              unresolvedSubsystemDataLinks: toIds(this.unresolvedDataSegments),
              unresolvedSubsystemControlLinks: toIds(
                this.unresolvedControlSegments,
              ),
            }
          : {}),
      },
      updated: {
        containers: [...this.stackSizes]
          .filter(([systemId]) => !this.deletedContainers.has(systemId))
          .map(([systemId, stackSize]) => ({systemId, stackSize})),
        ...(hasSubsystems
          ? {
              subsystems: [...this.clearedPorts]
                .filter(([systemId]) => !deletedSubsystems.has(systemId))
                .map(([systemId, ports]) => ({
                  systemId,
                  intentsClearedControlPorts: toIds(ports),
                })),
            }
          : {}),
      },
    };
  }

  /** Adds each link once, with all its segments. */
  private addLinks(target: IdGroups, links: readonly DeletedLink[]): void {
    for (const link of links) {
      addToGroup(target, link.systemId, link.subsystemLinks ?? []);
    }
  }

  private addClearedPorts(subsystems: readonly UpdatedSubsystem[]): void {
    for (const subsystem of subsystems) {
      addToGroup(
        this.clearedPorts,
        subsystem.systemId,
        subsystem.intentsClearedControlPorts,
      );
    }
  }
}

/**
 * Merges the results of every delete of one Delete Use Cases request into
 * its response (design §4.1):
 * - Like Delete Module, it lists every deleted module and link.
 * - Every array is duplicate-free; the order of its entries is not specified.
 * - A container is deleted or updated, never both. An updated container
 *   appears once, with the stack size from the last delete in it.
 * - A segment deleted with its link is listed under that link, as Delete
 *   Module lists it. A segment deleted on its own is unresolved.
 * - A deleted subsystem is not in `updated.subsystems`.
 * - The subsystem fields appear only for a file that has subsystems.
 * - Delete Module's `updated.usecases` is not copied: the use cases are
 *   deleted before their subgraphs, so no surviving use case loses a member.
 */
export function buildUsecaseDeletionSummary(
  input: UsecaseDeletionSummaryInput,
): DeleteUsecasesResult {
  const summary = new SummaryBuilder(input);
  for (const result of input.subgraphs.moduleResults) {
    summary.addModuleDelete(result);
  }
  for (const result of [...input.dataLinks, ...input.subsystems.dataLinks]) {
    summary.addDataLinkDelete(result);
  }
  for (const result of [
    ...input.controlLinks,
    ...input.subsystems.controlLinks,
  ]) {
    summary.addControlLinkDelete(result);
  }
  return summary.build();
}

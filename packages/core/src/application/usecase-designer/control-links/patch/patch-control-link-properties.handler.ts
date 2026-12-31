/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {CommandHandler} from '../../../orchestration/cqrs/commands/command-handler.js';
import type {UnitOfWork} from '../../../ports/persistence/unit-of-work.js';
import type {IdGenerationPort} from '../../../ports/id-generation/id-generation.port.js';
import type {PatchControlLinkPropertiesCommand} from './patch-control-link-properties.command.js';
import type {ControlLinkDto} from '../../usecase/dto/component-collection-dto.js';
import type {ControlLink} from '../../../../domain/entities/usecase-data/links/control-link.js';
import {DomainRuleViolationException} from '../../../shared/exceptions/index.js';
import {IssueFactory} from '../../../../shared/issues/factories.js';
import {requireOne} from '../../../shared/result/require-one.js';
import {mapControlLink} from '../../usecase/dto/component-collection-dto.js';

export class PatchControlLinkPropertiesHandler implements CommandHandler<
  PatchControlLinkPropertiesCommand,
  ControlLinkDto[]
> {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly idGeneration: IdGenerationPort,
  ) {}

  async handle(
    command: PatchControlLinkPropertiesCommand,
  ): Promise<ControlLinkDto[]> {
    // FR-PCL-01: at least one field must be present
    if (
      command.allocatedIntents === undefined &&
      command.heapId === undefined
    ) {
      throw new DomainRuleViolationException([
        IssueFactory.clInvalidInput(
          'At least one of allocatedIntents or heapId must be provided',
        ),
      ]);
    }

    await this.uow.startTransaction();
    try {
      const result = await this.doHandle(command);
      await this.uow.applyCachedActions();
      await this.uow.commit();
      return result;
    } catch (error) {
      if (this.uow.isInTransaction()) await this.uow.rollback();
      throw error;
    }
  }

  private async doHandle(
    command: PatchControlLinkPropertiesCommand,
  ): Promise<ControlLinkDto[]> {
    const ctx = this.uow.getWriteContext();
    const fileSystemId = ctx.session.fileSystemId;
    const repo = this.uow.getControlLinkRepository();

    // FR-PCL-02: link existence
    const controlLink = requireOne(
      await repo.findControlLinks(fileSystemId, [command.controlLinkSystemId]),
    );

    const modifiedLinks = new Map<number, ControlLinkDto>();

    // FR-PCL-03: update intents via BFS chain traversal
    if (command.allocatedIntents !== undefined) {
      if (command.allocatedIntents.length === 0) {
        throw new DomainRuleViolationException([
          IssueFactory.clInvalidInput('allocatedIntents must not be empty'),
        ]);
      }

      const newIntentIds = [
        ...new Set(command.allocatedIntents.map(intent => intent.id)),
      ];

      const {
        ports: visitedPorts,
        links: connectedLinks,
        portOwners,
      } = await this.collectConnectedRoute(controlLink, fileSystemId);

      await this.validateIntentSupport(newIntentIds, portOwners, fileSystemId);
      await this.applyPortIntents(visitedPorts, newIntentIds, fileSystemId);

      connectedLinks.set(controlLink.systemId, controlLink);
      for (const link of connectedLinks.values()) {
        modifiedLinks.set(link.systemId, mapControlLink(link));
      }
    }

    // FR-PCL-04: update heapId with BFS propagation through subsystem paths
    if (command.heapId !== undefined) {
      if (!Number.isInteger(command.heapId) || command.heapId < 1) {
        throw new DomainRuleViolationException([
          IssueFactory.clInvalidInput('heapId must be a positive integer'),
        ]);
      }
      if (command.heapId !== controlLink.heapId) {
        // Canonical ControlLinks always join the terminal module ports. The
        // directional subsystem route is represented by SCLs, which have no
        // heap field; do not mutate unrelated canonical links in the graph.
        await repo.updateHeapId(controlLink.systemId, command.heapId);
        modifiedLinks.set(controlLink.systemId, mapControlLink(controlLink));
      }
    }

    return [...modifiedLinks.values()];
  }

  private async applyPortIntents(
    visitedPorts: Set<number>,
    newIntentIds: number[],
    fileSystemId: number,
  ): Promise<void> {
    const repo = this.uow.getControlLinkRepository();
    for (const portId of visitedPorts) {
      const existingIntents = await repo.findAllocatedIntents(
        fileSystemId,
        portId,
      );
      const newIntentRows = await Promise.all(
        newIntentIds.map(async intentId => ({
          systemId: await this.idGeneration.getNextId(fileSystemId),
          intentId,
        })),
      );
      await repo.updateIntents(
        portId,
        newIntentRows,
        existingIntents.map(e => e.intentSystemId),
      );
    }
  }

  private async collectConnectedRoute(
    controlLink: ControlLink,
    fileSystemId: number,
  ): Promise<{
    ports: Set<number>;
    links: Map<number, ControlLink>;
    portOwners: Map<number, number>;
  }> {
    const repo = this.uow.getControlLinkRepository();
    const {controlLinks: allControlLinks, unresolvedSubsystemControlLinks} =
      await repo.getAllLinks(fileSystemId);
    const allSegments = [
      ...unresolvedSubsystemControlLinks,
      ...allControlLinks.flatMap(cl => cl.subsystemControlLinks),
    ];
    const portPeers = new Map<number, number[]>();
    // Owners of every segment port in the file. Only ports the walk reaches
    // are copied into portOwners, so validation never checks modules on
    // unrelated paths.
    const segmentPortOwners = new Map<number, number>();
    const portOwners = new Map<number, number>([
      [controlLink.nodeAPortSystemId, controlLink.peerNodeASystemId],
      [controlLink.nodeBPortSystemId, controlLink.peerNodeBSystemId],
    ]);
    const add = (map: Map<number, number[]>, key: number, value: number) => {
      map.set(key, [...(map.get(key) ?? []), value]);
    };
    for (const segment of allSegments) {
      add(portPeers, segment.nodeAPortSystemId, segment.nodeBPortSystemId);
      add(portPeers, segment.nodeBPortSystemId, segment.nodeAPortSystemId);
      segmentPortOwners.set(
        segment.nodeAPortSystemId,
        segment.peerNodeASystemId,
      );
      segmentPortOwners.set(
        segment.nodeBPortSystemId,
        segment.peerNodeBSystemId,
      );
    }

    const ports = new Set<number>([
      controlLink.nodeAPortSystemId,
      controlLink.nodeBPortSystemId,
    ]);
    const links = new Map<number, ControlLink>([
      [controlLink.systemId, controlLink],
    ]);
    const queue = [...ports];
    await this.runPortBfs(
      ports,
      links,
      portOwners,
      segmentPortOwners,
      portPeers,
      queue,
      fileSystemId,
    );

    const segmentParentIds = [
      ...new Set(
        allSegments
          .filter(
            s =>
              s.controlLinkSystemId !== null &&
              (ports.has(s.nodeAPortSystemId) ||
                ports.has(s.nodeBPortSystemId)),
          )
          .map(s => s.controlLinkSystemId as number),
      ),
    ];
    if (segmentParentIds.length > 0) {
      const parentLinks = await repo.findControlLinks(
        fileSystemId,
        segmentParentIds,
      );
      for (const link of parentLinks.items) links.set(link.systemId, link);
    }
    return {ports, links, portOwners};
  }

  private async runPortBfs(
    ports: Set<number>,
    links: Map<number, ControlLink>,
    portOwners: Map<number, number>,
    segmentPortOwners: ReadonlyMap<number, number>,
    portPeers: Map<number, number[]>,
    queue: number[],
    fileSystemId: number,
  ): Promise<void> {
    while (queue.length > 0) {
      const currentPort = queue.shift()!;
      const segmentOwner = segmentPortOwners.get(currentPort);
      if (segmentOwner !== undefined && !portOwners.has(currentPort))
        portOwners.set(currentPort, segmentOwner);
      await this.processLinksForPort(
        currentPort,
        ports,
        links,
        portOwners,
        queue,
        fileSystemId,
      );
      for (const peer of portPeers.get(currentPort) ?? []) {
        if (ports.has(peer)) continue;
        ports.add(peer);
        queue.push(peer);
      }
    }
  }

  private async processLinksForPort(
    currentPort: number,
    ports: Set<number>,
    links: Map<number, ControlLink>,
    portOwners: Map<number, number>,
    queue: number[],
    fileSystemId: number,
  ): Promise<void> {
    const repo = this.uow.getControlLinkRepository();
    const entries = await repo.findLinkIdsByPorts(fileSystemId, [currentPort]);
    const linkIds = [...new Set(entries.map(entry => entry.linkSystemId))];
    if (linkIds.length === 0) return;
    // Entries include subsystem segments; findControlLinks reports those as
    // failed, so only canonical links touching the port are followed here.
    const foundLinks = await repo.findControlLinks(fileSystemId, linkIds);
    for (const link of foundLinks.items) {
      links.set(link.systemId, link);
      portOwners.set(link.nodeAPortSystemId, link.peerNodeASystemId);
      portOwners.set(link.nodeBPortSystemId, link.peerNodeBSystemId);
      for (const port of [link.nodeAPortSystemId, link.nodeBPortSystemId]) {
        if (ports.has(port)) continue;
        ports.add(port);
        queue.push(port);
      }
    }
  }

  private async validateIntentSupport(
    intentIds: number[],
    portOwners: ReadonlyMap<number, number>,
    fileSystemId: number,
  ): Promise<void> {
    const endpoints = new Map<string, {nodeId: number; portId: number}>();
    for (const [portId, nodeId] of portOwners)
      endpoints.set(`${nodeId}:${portId}`, {nodeId, portId});

    for (const {nodeId, portId} of endpoints.values()) {
      const module = await this.uow
        .getModuleRepository()
        .findModuleById(nodeId, fileSystemId);
      if (!module) continue;
      const port = module.controlPorts.find(
        candidate => candidate.systemId === portId,
      );
      if (port === undefined) continue;
      const definition = await this.uow
        .getModuleDefinitionRepository()
        .findBySystemId(module.definitionSystemId, fileSystemId);
      if (!definition) {
        throw new DomainRuleViolationException([
          IssueFactory.clTopologyViolation(
            `Supported intents for module ${nodeId} could not be resolved`,
          ),
        ]);
      }
      const staticPort = definition.staticControlPorts.find(
        candidate => candidate.naturalId === port.naturalId,
      );
      const supported = new Set(
        (staticPort?.staticIntents ?? definition.dynamicIntents).map(
          intent => intent.naturalId,
        ),
      );
      if (intentIds.some(intentId => !supported.has(intentId))) {
        throw new DomainRuleViolationException([
          IssueFactory.clTopologyViolation(
            `Module ${nodeId} does not support every requested control intent`,
          ),
        ]);
      }
    }
  }
}

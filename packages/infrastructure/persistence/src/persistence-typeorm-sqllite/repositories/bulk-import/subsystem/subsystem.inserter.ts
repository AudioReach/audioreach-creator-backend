/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {EntityManager} from 'typeorm';
import type {
  BulkInsertResult,
  DataPort,
  ControlPort,
  IdGenerationPort,
  Subsystem,
} from '@arc/core';
import {INSERT_FAILURE_PART, okBulkInsert} from '@arc/core';
import type {BulkInserter} from '../common/bulk-inserter.interface.js';
import {
  BatchInserter,
  BatchInserterWithoutRetry,
  type InsertRow,
  type RawFailure,
} from '../common/batch-inserter.js';
import {groupRawFailures} from '../common/group-raw-failures.js';
import {emptyStepResult} from '../common/step-result.js';
import type {StepResult} from '../common/step-result.js';
import {
  NodeSchema,
  NODE_TYPE,
  type NodeRow,
} from '../../../entity-schema/usecase-data/node/node.schema.js';
import {DataPortSchema} from '../../../entity-schema/usecase-data/node/data-port-info.schema.js';
import type {DataPortRow} from '../../../entity-schema/usecase-data/node/data-port-info.schema.js';
import {ControlPortSchema} from '../../../entity-schema/usecase-data/node/control-port.js';
import type {ControlPortRow} from '../../../entity-schema/usecase-data/node/control-port.js';
import {
  SubsystemSchema,
  SubsystemFilteredKeySchema,
  type SubsystemFilteredKeyRow,
  type SubsystemRow,
} from '../../../entity-schema/usecase-data/subsystem/subsystem.js';

export class SubsystemInserter implements BulkInserter<Subsystem> {
  constructor(
    private readonly manager: EntityManager,
    private readonly idGeneration: IdGenerationPort,
  ) {}

  public async insert(subsystems: Subsystem[]): Promise<BulkInsertResult> {
    if (subsystems.length === 0) return okBulkInsert();

    const nodeStep = await this.insertNodes(subsystems);
    const activeSubsystems = subsystems.filter(
      s => !nodeStep.failedEntityIds.has(s.systemId),
    );

    const [dataPortsStep, controlPortsStep, subsystemsStep] = await Promise.all(
      [
        this.insertDataPorts(activeSubsystems),
        this.insertControlPorts(activeSubsystems),
        this.insertSubsystemRows(activeSubsystems),
      ],
    );

    const filteredKeysStep = await this.insertFilteredKeys(
      activeSubsystems,
      subsystemsStep.failedEntityIds,
    );

    // The subsystem's own rows (node, subsystem) come first, so that the
    // first failure of a refused subsystem is its own row.
    const allRawFailures: RawFailure[] = [
      ...nodeStep.rawFailures,
      ...subsystemsStep.rawFailures,
      ...dataPortsStep.rawFailures,
      ...controlPortsStep.rawFailures,
      ...filteredKeysStep.rawFailures,
    ];

    return groupRawFailures(
      allRawFailures,
      new Set([...nodeStep.failedEntityIds, ...subsystemsStep.failedEntityIds]),
    );
  }

  // ─── Node ────────────────────────────────────────────────────────────────────

  private async insertNodes(subsystems: Subsystem[]): Promise<StepResult> {
    const rows: InsertRow<NodeRow>[] = subsystems.map(s => ({
      systemId: s.systemId,
      parentSystemId: s.parentSystemId,
      type: NODE_TYPE.Subsystem,
      fileSystemId: s.fileSystemId,
    }));

    const {failedEntities} = await BatchInserter.insert(
      this.manager,
      NodeSchema,
      rows,
    );

    const rawFailures: RawFailure[] = failedEntities.map(error => {
      const subsystem = subsystems.find(s => s.systemId === error.systemId)!;
      const failedRow = rows.find(r => r.systemId === error.systemId);
      return {
        systemId: subsystem.systemId,
        failedRowJson: JSON.stringify(failedRow),
        dbError: error.message,
      };
    });

    return {
      rawFailures,
      failedEntityIds: new Set(failedEntities.map(e => e.systemId)),
    };
  }

  // ─── DataPort ────────────────────────────────────────────────────────────────

  private async insertDataPorts(subsystems: Subsystem[]): Promise<StepResult> {
    const contextByPortSystemId = new Map<
      number,
      {readonly port: DataPort; readonly subsystem: Subsystem}
    >(
      subsystems.flatMap(s =>
        s.dataPorts.map(port => [port.systemId, {port, subsystem: s}] as const),
      ),
    );

    const rows: InsertRow<DataPortRow>[] = subsystems.flatMap(s =>
      s.dataPorts.map(port => ({
        systemId: port.systemId,
        naturalId: port.naturalId,
        portIoType: port.portIoType,
        isStatic: port.isStatic,
        name: port.name,
        nodeSystemId: s.systemId,
      })),
    );

    if (rows.length === 0) return emptyStepResult();

    const {failedEntities} = await BatchInserter.insert(
      this.manager,
      DataPortSchema,
      rows,
    );

    const rawFailures: RawFailure[] = failedEntities.map(error => {
      const ctx = contextByPortSystemId.get(error.systemId)!;
      const failedRow = rows.find(r => r.systemId === error.systemId);
      return {
        systemId: ctx.subsystem.systemId,
        part: INSERT_FAILURE_PART.DATA_PORT,
        failedRowJson: JSON.stringify(failedRow),
        dbError: error.message,
      };
    });

    return {
      rawFailures,
      failedEntityIds: new Set(failedEntities.map(e => e.systemId)),
    };
  }

  // ─── ControlPort ─────────────────────────────────────────────────────────────

  private async insertControlPorts(
    subsystems: Subsystem[],
  ): Promise<StepResult> {
    const contextByPortSystemId = new Map<
      number,
      {readonly port: ControlPort; readonly subsystem: Subsystem}
    >(
      subsystems.flatMap(s =>
        s.controlPorts.map(
          port => [port.systemId, {port, subsystem: s}] as const,
        ),
      ),
    );

    const rows: InsertRow<ControlPortRow>[] = subsystems.flatMap(s =>
      s.controlPorts.map(port => ({
        systemId: port.systemId,
        naturalId: port.naturalId,
        isStatic: port.isStatic,
        name: port.name,
        nodeSystemId: s.systemId,
      })),
    );

    if (rows.length === 0) return emptyStepResult();

    const {failedEntities} = await BatchInserter.insert(
      this.manager,
      ControlPortSchema,
      rows,
    );

    const rawFailures: RawFailure[] = failedEntities.map(error => {
      const ctx = contextByPortSystemId.get(error.systemId)!;
      const failedRow = rows.find(r => r.systemId === error.systemId);
      return {
        systemId: ctx.subsystem.systemId,
        part: INSERT_FAILURE_PART.CONTROL_PORT,
        failedRowJson: JSON.stringify(failedRow),
        dbError: error.message,
      };
    });

    return {
      rawFailures,
      failedEntityIds: new Set(failedEntities.map(e => e.systemId)),
    };
  }

  // ─── Subsystem ───────────────────────────────────────────────────────────────

  private async insertSubsystemRows(
    subsystems: Subsystem[],
  ): Promise<StepResult> {
    const rows: InsertRow<SubsystemRow>[] = subsystems.map(s => ({
      systemId: s.systemId,
      name: s.name,
      ['subsystemId']: s.naturalId,
    }));

    const {failedEntities} = await BatchInserter.insert(
      this.manager,
      SubsystemSchema,
      rows,
    );

    const rawFailures: RawFailure[] = failedEntities.map(error => {
      const subsystem = subsystems.find(s => s.systemId === error.systemId)!;
      const failedRow = rows.find(r => r.systemId === error.systemId);
      return {
        systemId: subsystem.systemId,
        failedRowJson: JSON.stringify(failedRow),
        dbError: error.message,
      };
    });

    return {
      rawFailures,
      failedEntityIds: new Set(failedEntities.map(e => e.systemId)),
    };
  }

  private async insertFilteredKeys(
    subsystems: Subsystem[],
    failedSubsystemIds: Set<number>,
  ): Promise<StepResult> {
    const rows: SubsystemFilteredKeyRow[] = [];
    for (const s of subsystems) {
      if (failedSubsystemIds.has(s.systemId)) continue;
      for (const keySystemId of s.filteredKeySystemIds) {
        rows.push({
          systemId: await this.idGeneration.getNextId(s.fileSystemId),
          subsystemsSystemId: s.systemId,
          keyDefinitionSystemId: keySystemId,
        });
      }
    }
    if (rows.length === 0) return emptyStepResult();

    const {failedRows} = await BatchInserterWithoutRetry.insert(
      this.manager,
      SubsystemFilteredKeySchema,
      rows,
      {ignoreConflicts: true},
    );
    const rawFailures: RawFailure[] = [];
    const failedEntityIds = new Set<number>();
    const subsystemBySystemId = new Map(
      subsystems.map(subsystem => [subsystem.systemId, subsystem]),
    );

    for (const row of failedRows) {
      if (failedEntityIds.has(row.subsystemsSystemId)) continue;
      try {
        await this.manager
          .createQueryBuilder()
          .insert()
          .into(SubsystemFilteredKeySchema)
          .values(row)
          .orIgnore()
          .execute();
      } catch (error) {
        const subsystem = subsystemBySystemId.get(row.subsystemsSystemId)!;
        failedEntityIds.add(subsystem.systemId);
        rawFailures.push({
          systemId: subsystem.systemId,
          part: INSERT_FAILURE_PART.FILTERED_KEY,
          failedRowJson: JSON.stringify(row),
          dbError: error instanceof Error ? error.message : String(error),
        });
      }
    }

    return {rawFailures, failedEntityIds};
  }
}

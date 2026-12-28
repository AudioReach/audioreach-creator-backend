/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {z} from 'zod';
import {
  SpfModuleSummaryDtoSchema,
  type SpfModuleSummaryDto,
  mapDataPort,
  mapControlPort,
} from '../../spf-module/query/spf-module-dto.js';
import {
  SubsystemDataPortDtoSchema,
  mapSubsystemDataPort,
} from '../../subsystem/dto/subsystem-dto.js';
import type {ComponentsReadModel} from '../../../ports/persistence/query-services/usecase/query-models/components-read-model.js';
import type {SpfModuleReadModel} from '../../../ports/persistence/query-services/spf-module/spf-module-read-model.js';
import type {DataLinkReadModel} from '../../../ports/persistence/query-services/link/data-link-read-model.js';
import type {ControlLinkReadModel} from '../../../ports/persistence/query-services/link/control-link-read-model.js';
import type {
  ComponentsWithSubsystemsReadModel,
  SubsystemNodeReadModel,
} from '../get-component-with-subsystem/components-with-subsystems-read-model.js';
import type {SubsystemDataLinkReadModel} from '../../../ports/persistence/query-services/usecase/query-models/subsystem-data-link-read-model.js';

export const DataLinkDtoSchema = z.object({
  systemId: z.string().describe('Data link system ID'),
  sourceSystemId: z.string().describe('Source component system ID'),
  sourcePortSystemId: z.string().describe('Source port system ID'),
  destinationSystemId: z.string().describe('Destination component system ID'),
  destinationPortSystemId: z.string().describe('Destination port system ID'),
  linkType: z.string().describe('Topology classification of the link'),
});

export const ControlLinkDtoSchema = z.object({
  systemId: z.string().describe('Control link system ID'),
  sourceSystemId: z.string().describe('Source (peer A) component system ID'),
  sourcePortSystemId: z.string().describe('Source (peer A) port system ID'),
  destinationSystemId: z
    .string()
    .describe('Destination (peer B) component system ID'),
  destinationPortSystemId: z
    .string()
    .describe('Destination (peer B) port system ID'),
  linkType: z.string().describe('Topology classification of the link'),
});

export type DataLinkDto = z.infer<typeof DataLinkDtoSchema>;
export type ControlLinkDto = z.infer<typeof ControlLinkDtoSchema>;

export const SubsystemDataLinkDtoSchema = z.object({
  systemId: z.string().describe('SLS system ID'),
  sourceNodeSystemId: z.string().describe('Source node system ID'),
  destinationNodeSystemId: z.string().describe('Destination node system ID'),
  sourcePortSystemId: z.string().describe('Source port system ID'),
  destinationPortSystemId: z.string().describe('Destination port system ID'),
  dataLinkSystemId: z
    .string()
    .nullable()
    .describe('Parent DataLink system ID, null if unresolved'),
  linkType: z.string().describe('Topology classification of the link'),
});

export type SubsystemDataLinkDto = z.infer<typeof SubsystemDataLinkDtoSchema>;

export const ComponentCollectionDtoSchema = z.object({
  spfModules: z
    .array(SpfModuleSummaryDtoSchema)
    .describe('SPF modules in the collection'),
  dataLinks: z.array(DataLinkDtoSchema).describe('Data links'),
  controlLinks: z.array(ControlLinkDtoSchema).describe('Control links'),
});

export type ComponentCollectionDto = z.infer<
  typeof ComponentCollectionDtoSchema
>;

// ── Subsystem tree schema ────────────────────────────────────────────────────

const FilteredKeyDtoSchema = z.object({
  systemId: z.string().describe('Key system ID'),
  naturalId: z.number().int().describe('Key definition ID'),
  name: z.string().describe('Key name'),
  description: z.string().optional().describe('Key description'),
});

// Forward-declared type for mutual recursion in the subsystem tree
export type SubsystemComponentsDto = {
  systemId: string;
  naturalId: number;
  name: string;
  dataPorts: z.infer<typeof SubsystemDataPortDtoSchema>[];
  controlPorts: z.infer<typeof SpfModuleSummaryDtoSchema>['controlPorts'];
  filteredKeys: z.infer<typeof FilteredKeyDtoSchema>[];
  children: ComponentCollectionWithSubsystemsDto;
};

export type ComponentCollectionWithSubsystemsDto = ComponentCollectionDto & {
  subsystems: SubsystemComponentsDto[];
};

export const SubsystemComponentsDtoSchema: z.ZodType<SubsystemComponentsDto> =
  z.lazy(() =>
    z.object({
      systemId: z.string().describe('Subsystem system ID'),
      naturalId: z.number().int().describe('Subsystem natural ID'),
      name: z.string().describe('Subsystem name'),
      dataPorts: z
        .array(SubsystemDataPortDtoSchema)
        .describe('Subsystem data ports'),
      controlPorts: SpfModuleSummaryDtoSchema.shape.controlPorts.describe(
        'Subsystem control ports',
      ),
      filteredKeys: z
        .array(FilteredKeyDtoSchema)
        .describe('Keys filtered by this subsystem'),
      children: ComponentCollectionWithSubsystemsDtoSchema,
    }),
  );

export const ComponentCollectionWithSubsystemsDtoSchema: z.ZodType<ComponentCollectionWithSubsystemsDto> =
  z.lazy(() =>
    ComponentCollectionDtoSchema.extend({
      subsystems: z
        .array(SubsystemComponentsDtoSchema)
        .describe('Subsystem hierarchy'),
    }),
  );

// ── Mappers ──────────────────────────────────────────────────────────────────

export function mapSpfModuleForCollection(
  m: SpfModuleReadModel,
): SpfModuleSummaryDto {
  const dataPorts = m.dataPorts.map(p => mapDataPort(p));
  const controlPorts = m.controlPorts.map(p => mapControlPort(p));

  return {
    systemId: String(m.systemId),
    naturalId: m.naturalId,
    moduleDefinitionSystemId: String(m.definitionSystemId),
    name: m.name,
    alias: m.alias,
    parentSystemId:
      m.parentSystemId != null ? String(m.parentSystemId) : undefined,
    subgraphSystemId: String(m.subgraphSystemId),
    containerSystemId: String(m.containerSystemId),
    inputPortCount: dataPorts.filter(p => p.portIoType === 'Input').length,
    outputPortCount: dataPorts.filter(p => p.portIoType === 'Output').length,
    controlPortCount: controlPorts.length,
    dataPorts,
    controlPorts,
  };
}

export function mapDataLink(
  l: DataLinkReadModel,
): z.infer<typeof DataLinkDtoSchema> {
  return {
    systemId: String(l.systemId),
    sourceSystemId: String(l.sourceNodeSystemId),
    sourcePortSystemId: String(l.sourcePortSystemId),
    destinationSystemId: String(l.destinationNodeSystemId),
    destinationPortSystemId: String(l.destinationPortSystemId),
    linkType: l.linkType,
  };
}

export function mapControlLink(
  l: ControlLinkReadModel,
): z.infer<typeof ControlLinkDtoSchema> {
  return {
    systemId: String(l.systemId),
    sourceSystemId: String(l.peerNodeASystemId),
    sourcePortSystemId: String(l.nodeAPortSystemId),
    destinationSystemId: String(l.peerNodeBSystemId),
    destinationPortSystemId: String(l.nodeBPortSystemId),
    linkType: l.linkType,
  };
}

export function mapComponentCollection(
  c: ComponentsReadModel,
): ComponentCollectionDto {
  return {
    spfModules: c.modules.map(m => mapSpfModuleForCollection(m)),
    dataLinks: c.dataLinks.map(l => mapDataLink(l)),
    controlLinks: c.controlLinks.map(l => mapControlLink(l)),
  };
}

function mapSubsystemNode(sub: SubsystemNodeReadModel): SubsystemComponentsDto {
  return {
    systemId: String(sub.systemId),
    naturalId: sub.naturalId,
    name: sub.name,
    dataPorts: sub.dataPorts.map(port => mapSubsystemDataPort(port)),
    controlPorts: sub.controlPorts.map(port => mapControlPort(port)),
    filteredKeys: sub.filteredKeys.map(k => ({
      systemId: String(k.systemId),
      naturalId: k.naturalId,
      name: k.name,
      description: k.description,
    })),
    children: mapComponentCollectionWithSubsystems(sub.children),
  };
}

export function mapComponentCollectionWithSubsystems(
  c: ComponentsWithSubsystemsReadModel,
): ComponentCollectionWithSubsystemsDto {
  return {
    spfModules: c.modules.map(m => mapSpfModuleForCollection(m)),
    dataLinks: [
      ...c.dataLinks.map(l => mapDataLink(l)),
      ...c.subsystemDataLinks.map(sls => mapSlsToDataLinkDto(sls)),
    ],
    controlLinks: c.controlLinks.map(l => mapControlLink(l)),
    subsystems: c.subsystems.map(sub => mapSubsystemNode(sub)),
  };
}

export function mapSlsToDataLinkDto(
  sls: SubsystemDataLinkReadModel,
): z.infer<typeof DataLinkDtoSchema> {
  return {
    systemId: String(sls.systemId),
    sourceSystemId: String(sls.sourceNodeSystemId),
    sourcePortSystemId: String(sls.sourcePortSystemId),
    destinationSystemId: String(sls.destinationNodeSystemId),
    destinationPortSystemId: String(sls.destinationPortSystemId),
    linkType: sls.linkType,
  };
}

export function mapSubsystemDataLink(
  sls: SubsystemDataLinkReadModel,
): z.infer<typeof DataLinkDtoSchema> {
  return mapSlsToDataLinkDto(sls);
}

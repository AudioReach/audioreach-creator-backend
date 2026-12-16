/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {UseCase} from '../../domain/entities/usecase-data/usecase/usecase.js';
import type {SpfModule} from '../../domain/entities/usecase-data/module/spf-module.js';
import type {Subgraph} from '../../domain/entities/usecase-data/subgraph/subgraph.js';
import type {DataLink} from '../../domain/entities/usecase-data/links/data-link.js';
import type {ControlLink} from '../../domain/entities/usecase-data/links/control-link.js';
import type {SpfModuleDefinition} from '../../domain/entities/definitions/spf-module/spf-module-definition.js';
import type {Container} from '../../domain/entities/usecase-data/container/container.js';
import type {PropertyDefinition} from '../../domain/entities/definitions/common/entities/property-definition.js';
import type {FileValidationContext} from '../../domain/validation/validation-context.js';
import type {ValidationPreferences} from '../../domain/validation/validation-preferences.js';
import {EMPTY_PREFERENCES} from '../../domain/validation/validation-preferences.js';
import {ENTITY_TYPE} from '../../shared/entity-type.js';
import type {EntityType} from '../../shared/entity-type.js';
import type {ValidationQueryRepository} from '../ports/persistence/repositories/validation/validation-query.repository.js';

/**
 * Flat entity bag passed to `fromEntities()` — used during file upload
 * when entities are already parsed in memory before DB insert.
 */
export interface FileEntities {
  fileSystemId: number;
  modules: SpfModule[];
  usecases: UseCase[];
  subgraphs: Subgraph[];
  dataLinks: DataLink[];
  controlLinks: ControlLink[];
  definitions: SpfModuleDefinition[];
  /**
   * Optional: CKV systemId → parameter systemIds with a payload. When absent,
   * buildContext() derives it from each CKV's `parameterPayloads`.
   */
  ckvParameterSystemIds?: ReadonlyMap<number, readonly number[]>;
  /** Optional: not populated on the upload path (OQ-002). Defaults to [] in buildContext(). */
  containers?: Container[];
  /** Optional: not populated on the upload path (OQ-002). Defaults to [] in buildContext(). */
  containerPropertyDefinitions?: PropertyDefinition[];
}

/**
 * Builds a FileValidationContext from either in-memory entities (upload path)
 * or from the database (on-demand validate / save path).
 *
 * Both paths produce an identical FileValidationContext with pre-built
 * reverse-index maps for O(1) access inside rules.
 */
export class ValidationContextBuilder {
  constructor(readonly queryRepo: ValidationQueryRepository) {}

  /**
   * Build context from already-parsed in-memory entities (upload path).
   * Preferences are loaded from DB if not provided; falls back to EMPTY_PREFERENCES.
   * Always builds the full context — all entities are already in memory.
   */
  async fromEntities(
    entities: FileEntities,
    preferences?: ValidationPreferences,
  ): Promise<FileValidationContext> {
    const resolvedPrefs =
      preferences ??
      (await this.queryRepo
        .getPreferences(entities.fileSystemId)
        .catch(() => EMPTY_PREFERENCES));
    return buildContext(entities, resolvedPrefs);
  }

  /**
   * Build context by loading entities from DB (on-demand validate / save path).
   *
   * @param fileSystemId - The file to load entities for.
   * @param requiredEntityTypes - The set of entity types to load. Only the
   *   corresponding DB tables are queried. Derived index maps are built only
   *   for loaded entity types. Use `ValidationEngine.getRequiredEntityTypes(group)`
   *   to compute this from the active rule set.
   *
   * Entity type → DB query + derived maps:
   *   SpfModule           → modules + modulesBySystemId + modulesBySubgraphSystemId
   *   DataLink            → dataLinks
   *   ControlLink         → controlLinks
   *   UseCase             → usecases + usecasesByModuleSystemId
   *   Subgraph            → subgraphs + subgraphsBySystemId
   *   SpfModuleDefinition → definitions
   *   Container           → containers + containersBySystemId
   *   ContainerPropertyDefinition → propDefBySystemId
   */
  async fromDb(
    fileSystemId: number,
    requiredEntityTypes: ReadonlySet<EntityType>,
  ): Promise<FileValidationContext> {
    const loadModules = requiredEntityTypes.has(ENTITY_TYPE.SpfModule);
    const [
      modules,
      ckvParameterSystemIds,
      usecases,
      subgraphs,
      dataLinks,
      controlLinks,
      definitions,
      containers,
      containerPropertyDefinitions,
      preferences,
    ] = await Promise.all([
      loadModules
        ? this.queryRepo.findModulesByFile(fileSystemId)
        : Promise.resolve([] as SpfModule[]),
      loadModules
        ? this.queryRepo.findCkvParameterSystemIdsByFile(fileSystemId)
        : Promise.resolve(new Map<number, number[]>()),
      requiredEntityTypes.has(ENTITY_TYPE.UseCase)
        ? this.queryRepo.findUsecasesByFile(fileSystemId)
        : Promise.resolve([] as UseCase[]),
      requiredEntityTypes.has(ENTITY_TYPE.Subgraph)
        ? this.queryRepo.findSubgraphsByFile(fileSystemId)
        : Promise.resolve([] as Subgraph[]),
      requiredEntityTypes.has(ENTITY_TYPE.DataLink)
        ? this.queryRepo.findDataLinksByFile(fileSystemId)
        : Promise.resolve([] as DataLink[]),
      requiredEntityTypes.has(ENTITY_TYPE.ControlLink)
        ? this.queryRepo.findControlLinksByFile(fileSystemId)
        : Promise.resolve([] as ControlLink[]),
      requiredEntityTypes.has(ENTITY_TYPE.SpfModuleDefinition)
        ? this.queryRepo.findDefinitionsByFile(fileSystemId)
        : Promise.resolve([] as SpfModuleDefinition[]),
      requiredEntityTypes.has(ENTITY_TYPE.Container)
        ? this.queryRepo.findContainersByFile(fileSystemId)
        : Promise.resolve([] as Container[]),
      requiredEntityTypes.has(ENTITY_TYPE.ContainerPropertyDefinition)
        ? this.queryRepo.findContainerPropertyDefinitionsByFile(fileSystemId)
        : Promise.resolve([] as PropertyDefinition[]),
      this.queryRepo
        .getPreferences(fileSystemId)
        .catch(() => EMPTY_PREFERENCES),
    ]);

    return buildContext(
      {
        fileSystemId,
        modules,
        ckvParameterSystemIds,
        usecases,
        subgraphs,
        dataLinks,
        controlLinks,
        definitions,
        containers,
        containerPropertyDefinitions,
      },
      preferences,
    );
  }
}

/**
 * Pure helper — builds the context and its reverse-index maps from flat entity arrays.
 * Called by both construction paths.
 */
function buildContext(
  entities: FileEntities,
  preferences: ValidationPreferences,
): FileValidationContext {
  const {
    fileSystemId,
    modules,
    usecases,
    subgraphs,
    dataLinks,
    controlLinks,
    definitions,
  } = entities;

  const modulesBySystemId = new Map(modules.map(m => [m.systemId, m]));
  const subgraphsBySystemId = new Map(subgraphs.map(s => [s.systemId, s]));
  const definitionsMap = new Map(definitions.map(d => [d.systemId, d]));

  const modulesBySubgraphSystemId = new Map<number, SpfModule[]>();
  for (const mod of modules) {
    const list = modulesBySubgraphSystemId.get(mod.subgraphSystemId) ?? [];
    list.push(mod);
    modulesBySubgraphSystemId.set(mod.subgraphSystemId, list);
  }

  const usecasesByModuleSystemId = new Map<number, UseCase[]>();
  for (const uc of usecases) {
    for (const sgId of uc.subgraphSystemIds) {
      const sgModules = modulesBySubgraphSystemId.get(sgId) ?? [];
      for (const mod of sgModules) {
        const list = usecasesByModuleSystemId.get(mod.systemId) ?? [];
        list.push(uc);
        usecasesByModuleSystemId.set(mod.systemId, list);
      }
    }
  }

  const ckvParameterSystemIds =
    entities.ckvParameterSystemIds ?? deriveCkvParameterSystemIds(modules);

  const containers = entities.containers ?? [];
  const containersBySystemId = new Map(containers.map(c => [c.systemId, c]));
  const propDefBySystemId = new Map(
    (entities.containerPropertyDefinitions ?? []).map(d => [d.systemId, d]),
  );

  return {
    fileSystemId,
    preferences,
    dataLinks,
    controlLinks,
    modulesBySystemId,
    ckvParameterSystemIds,
    usecasesByModuleSystemId,
    modules,
    definitions: definitionsMap,
    subgraphs,
    subgraphsBySystemId,
    modulesBySubgraphSystemId,
    usecases,
    containers,
    containersBySystemId,
    propDefBySystemId,
  };
}

/** CKV systemId → parameter systemIds, from the in-memory CKV payloads. */
function deriveCkvParameterSystemIds(
  modules: readonly SpfModule[],
): Map<number, number[]> {
  const result = new Map<number, number[]>();
  for (const module of modules) {
    for (const ckv of module.ckvs) {
      result.set(
        ckv.systemId,
        ckv.parameterPayloads.map(p => p.paramDefintionSystemId),
      );
    }
  }
  return result;
}

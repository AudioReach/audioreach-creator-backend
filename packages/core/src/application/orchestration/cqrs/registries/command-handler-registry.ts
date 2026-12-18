/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

/**
 * Manual Handler Registry for Cross-Platform Compatibility
 *
 * This registry uses explicit manual registration instead of reflection-based
 * automatic discovery to ensure compatibility across all JavaScript environments.
 *
 * WHY MANUAL REGISTRATION:
 *
 * 1. **React Native Compatibility**
 *    - React Native has limited support for reflect-metadata
 *    - Metro bundler doesn't handle reflection metadata reliably
 *    - Manual registration works consistently across all RN versions
 *
 * 2. **TC39 Reflection API Evolution**
 *    - Current reflect-metadata is a polyfill, not a standard
 *    - TC39 is developing new native reflection APIs that may change
 *    - Manual approach avoids dependency on evolving reflection standards
 *
 * 3. **Cross-Platform Reliability**
 *    - Works identically in Node.js, browsers, React Native, and Electron
 *    - No runtime environment-specific polyfills or configurations required
 *    - Consistent behavior across development, testing, and production environments
 *
 * 4. **Zero External Dependencies**
 *    - No need for reflect-metadata package or decorator transforms
 *    - Reduces bundle size and eliminates potential compatibility issues
 *    - Simplifies build configuration across different platforms
 *
 * 5. **Predictable Performance**
 *    - No reflection overhead during handler discovery or instantiation
 *    - Deterministic startup time without metadata scanning
 *    - Optimal performance in resource-constrained environments (mobile)
 *
 * MANUAL REGISTRATION BENEFITS:
 *
 * - **Explicit Control**: Every handler registration is visible and intentional
 * - **Type Safety**: Full TypeScript support without decorator metadata
 * - **Debugging**: Clear stack traces and error messages
 * - **Testing**: Easy to mock and test individual handler registrations
 *
 * This approach prioritizes reliability and cross-platform compatibility over
 * automatic convenience, ensuring the CQRS system works consistently across
 * all target environments including React Native mobile applications.
 */

import type {Command} from '../commands/command.js';
import type {CommandHandler} from '../commands/command-handler.js';
import type {UnitOfWork} from '../../../ports/persistence/unit-of-work.js';
import {CommandHandlerNotFoundException} from '../exceptions/handler-not-found-exception.js';
import {UploadFileCommand} from '../../../file-operations/upload-file/upload-file.command.js';
import {UploadFileHandler} from '../../../file-operations/upload-file/upload-file.handler.js';
import type {FileSystemPort} from '../../../ports/file-system/file-system.port.js';
import type {WorkerPoolPort} from '../../../ports/worker/worker-pool.port.js';
import type {Logger} from '../../../../shared/types/logger.interface.js';
import type {ProfilerPort} from '../../../ports/profiling/profiler.port.js';
import type {IdGenerationPort} from '../../../ports/id-generation/id-generation.port.js';
import type {NaturalIdGenerationPort} from '../../../ports/id-generation/natural-id-generation.port.js';
import {UpdateValidationPreferencesCommand} from '../../../validation/commands/update-validation-preferences.command.js';
import {UpdateValidationPreferencesHandler} from '../../../validation/commands/update-validation-preferences.handler.js';
import {AcknowledgeDataLossCommand} from '../../../validation/commands/acknowledge-data-loss.command.js';
import {AcknowledgeDataLossHandler} from '../../../validation/commands/acknowledge-data-loss.handler.js';
import {StartSessionCommand} from '../../../edit-session/start-session/start-session.command.js';
import {StartSessionHandler} from '../../../edit-session/start-session/start-session.handler.js';
import {EndSessionCommand} from '../../../edit-session/end-session/end-session.command.js';
import {EndSessionHandler} from '../../../edit-session/end-session/end-session.handler.js';
import {ApplyChangesCommand} from '../../../edit-session/apply-changes/apply-changes.command.js';
import {ApplyChangesHandler} from '../../../edit-session/apply-changes/apply-changes.handler.js';
import {DiscardChangesCommand} from '../../../edit-session/discard-changes/discard-changes.command.js';
import {DiscardChangesHandler} from '../../../edit-session/discard-changes/discard-changes.handler.js';
import {StageUsecasesCommand} from '../../../edit-session/stage-usecases/stage-usecases.command.js';
import {StageUsecasesHandler} from '../../../edit-session/stage-usecases/stage-usecases.handler.js';
import {UnstageUsecasesCommand} from '../../../edit-session/unstage-usecases/unstage-usecases.command.js';
import {UnstageUsecasesHandler} from '../../../edit-session/unstage-usecases/unstage-usecases.handler.js';
import {PatchSpfModuleCommand} from '../../../usecase-designer/spf-module/patch/patch-spf-module.command.js';
import {PatchSpfModuleHandler} from '../../../usecase-designer/spf-module/patch/patch-spf-module.handler.js';
import {CreateModuleCommand} from '../../../usecase-designer/spf-module/create-module/create-module.command.js';
import {CreateModuleHandler} from '../../../usecase-designer/spf-module/create-module/create-module.handler.js';
import {SetSubgraphScenarioCommand} from '../../../usecase-designer/subgraph/set-scenario/set-subgraph-scenario.command.js';
import {SetSubgraphScenarioHandler} from '../../../usecase-designer/subgraph/set-scenario/set-subgraph-scenario.handler.js';
import {SetSubgraphVsidCommand} from '../../../usecase-designer/subgraph/set-vsid/set-subgraph-vsid.command.js';
import {SetSubgraphVsidHandler} from '../../../usecase-designer/subgraph/set-vsid/set-subgraph-vsid.handler.js';
import {SetSubgraphCommand} from '../../../usecase-designer/subgraph/set/set-subgraph.command.js';
import {SetSubgraphHandler} from '../../../usecase-designer/subgraph/set/set-subgraph.handler.js';
import {SetSubgraphPropertyCommand} from '../../../usecase-designer/subgraph/set-property/set-subgraph-property.command.js';
import {SetSubgraphPropertyHandler} from '../../../usecase-designer/subgraph/set-property/set-subgraph-property.handler.js';
import {UpdateSubgraphContainerIdCommand} from '../../../usecase-designer/subgraph/update-container-id/update-subgraph-container-id.command.js';
import {UpdateSubgraphContainerIdHandler} from '../../../usecase-designer/subgraph/update-container-id/update-subgraph-container-id.handler.js';
import {CreateVcpmCkvCommand} from '../../../usecase-designer/subgraph/create-vcpm-ckv/create-vcpm-ckv.command.js';
import {CreateVcpmCkvHandler} from '../../../usecase-designer/subgraph/create-vcpm-ckv/create-vcpm-ckv.handler.js';
import {DeleteVcpmCkvCommand} from '../../../usecase-designer/subgraph/delete-vcpm-ckv/delete-vcpm-ckv.command.js';
import {DeleteVcpmCkvHandler} from '../../../usecase-designer/subgraph/delete-vcpm-ckv/delete-vcpm-ckv.handler.js';
import {UpdateVcpmCalDataCommand} from '../../../usecase-designer/subgraph/update-vcpm-cal-data/update-vcpm-cal-data.command.js';
import {UpdateVcpmCalDataHandler} from '../../../usecase-designer/subgraph/update-vcpm-cal-data/update-vcpm-cal-data.handler.js';
import {SetContainerPropertyCommand} from '../../../usecase-designer/container/set-property/set-container-property.command.js';
import {SetContainerPropertyHandler} from '../../../usecase-designer/container/set-property/set-container-property.handler.js';
import {SetContainerHeapIdCommand} from '../../../usecase-designer/container/set-heap-id/set-container-heap-id.command.js';
import {SetContainerHeapIdHandler} from '../../../usecase-designer/container/set-heap-id/set-container-heap-id.handler.js';
import {CreateDataLinkCommand} from '../../../usecase-designer/data-links/create/create-data-link.command.js';
import {CreateDataLinkHandler} from '../../../usecase-designer/data-links/create/create-data-link.handler.js';
import {CreateDataLinkWithSubsystemsCommand} from '../../../usecase-designer/data-links/create/create-data-link-with-subsystems.command.js';
import {CreateDataLinkWithSubsystemsHandler} from '../../../usecase-designer/data-links/create/create-data-link-with-subsystems.handler.js';
import {DeleteDataLinkCommand} from '../../../usecase-designer/data-links/delete/delete-data-link.command.js';
import {DeleteDataLinkHandler} from '../../../usecase-designer/data-links/delete/delete-data-link.handler.js';
import {CreateControlLinkFlatCommand} from '../../../usecase-designer/control-links/create/create-control-link.command.js';
import {CreateControlLinkFlatHandler} from '../../../usecase-designer/control-links/create/create-control-link-flat.handler.js';
import {CreateControlLinkWithSubsystemsCommand} from '../../../usecase-designer/control-links/create/create-control-link-with-subsystems.command.js';
import {CreateControlLinkWithSubsystemsHandler} from '../../../usecase-designer/control-links/create/create-control-link-with-subsystems.handler.js';
import {DeleteControlLinkCommand} from '../../../usecase-designer/control-links/delete/delete-control-link.command.js';
import {DeleteControlLinkHandler} from '../../../usecase-designer/control-links/delete/delete-control-link.handler.js';
import {PatchControlLinkPropertiesCommand} from '../../../usecase-designer/control-links/patch/patch-control-link-properties.command.js';
import {PatchControlLinkPropertiesHandler} from '../../../usecase-designer/control-links/patch/patch-control-link-properties.handler.js';
import {PutCkvCalDataCommand} from '../../../usecase-designer/spf-module/put-cal-data/put-ckv-cal-data.command.js';
import {PutCkvCalDataHandler} from '../../../usecase-designer/spf-module/put-cal-data/put-ckv-cal-data.handler.js';
import {UpdateProjectCommand} from '../../../project/update/update-project.command.js';
import {UpdateProjectHandler} from '../../../project/update/update-project.handler.js';
import {DeleteProjectCommand} from '../../../project/delete/delete-project.command.js';
import {DeleteProjectHandler} from '../../../project/delete/delete-project.handler.js';
import {DeleteSpfModuleCommand} from '../../../usecase-designer/spf-module/delete/delete-spf-module.command.js';
import {DeleteSpfModuleHandler} from '../../../usecase-designer/spf-module/delete/delete-spf-module.handler.js';
import {CreateSubsystemCommand} from '../../../usecase-designer/subsystem/create/create-subsystem.command.js';
import {CreateSubsystemHandler} from '../../../usecase-designer/subsystem/create/create-subsystem.handler.js';
import {DeleteSubsystemCommand} from '../../../usecase-designer/subsystem/delete/delete-subsystem.command.js';
import {DeleteSubsystemHandler} from '../../../usecase-designer/subsystem/delete/delete-subsystem.handler.js';
import {PatchSubsystemCommand} from '../../../usecase-designer/subsystem/patch/patch-subsystem.command.js';
import {PatchSubsystemHandler} from '../../../usecase-designer/subsystem/patch/patch-subsystem.handler.js';
import {SetSubsystemFilteredKeysCommand} from '../../../usecase-designer/subsystem/set-filtered-keys/set-subsystem-filtered-keys.command.js';
import {SetSubsystemFilteredKeysHandler} from '../../../usecase-designer/subsystem/set-filtered-keys/set-subsystem-filtered-keys.handler.js';
import {MoveSubsystemComponentsCommand} from '../../../usecase-designer/subsystem/move/move-subsystem-components.command.js';
import {MoveSubsystemComponentsHandler} from '../../../usecase-designer/subsystem/move/move-subsystem-components.handler.js';
import {UpdateTkvCalDataCommand} from '../../../usecase-designer/spf-module/update-tag-data/update-tkv-cal-data.command.js';
import {UpdateTkvCalDataHandler} from '../../../usecase-designer/spf-module/update-tag-data/update-tkv-cal-data.handler.js';
import {CreateUsecasesCommand} from '../../../usecase-designer/use-case-creator/create-usecases/create-usecases.command.js';
import {CreateUsecasesHandler} from '../../../usecase-designer/use-case-creator/create-usecases/create-usecases.handler.js';
import {CreateManualUsecasesCommand} from '../../../usecase-designer/use-case-creator/create-manual-usecases/create-manual-usecases.command.js';
import {CreateManualUsecasesHandler} from '../../../usecase-designer/use-case-creator/create-manual-usecases/create-manual-usecases.handler.js';
import {DeleteStaleManualUsecaseEditCommand} from '../../../usecase-designer/use-case-creator/delete-stale-manual-usecase-edit/delete-stale-manual-usecase-edit.command.js';
import {DeleteStaleManualUsecaseEditHandler} from '../../../usecase-designer/use-case-creator/delete-stale-manual-usecase-edit/delete-stale-manual-usecase-edit.handler.js';
import {ResolveSameGkvCollisionCommand} from '../../../usecase-designer/use-case-creator/resolve-same-gkv-collision/resolve-same-gkv-collision.command.js';
import {ResolveSameGkvCollisionHandler} from '../../../usecase-designer/use-case-creator/resolve-same-gkv-collision/resolve-same-gkv-collision.handler.js';
import {AddCkvsCommand} from '../../../usecase-designer/spf-module/add-ckvs/add-ckvs.command.js';
import {AddCkvsHandler} from '../../../usecase-designer/spf-module/add-ckvs/add-ckvs.handler.js';
import {RemoveCkvsCommand} from '../../../usecase-designer/spf-module/remove-ckvs/remove-ckvs.command.js';
import {RemoveCkvsHandler} from '../../../usecase-designer/spf-module/remove-ckvs/remove-ckvs.handler.js';
import {AddTagsCommand} from '../../../usecase-designer/spf-module/add-tags/add-tags.command.js';
import {AddTagsHandler} from '../../../usecase-designer/spf-module/add-tags/add-tags.handler.js';
import {RemoveTagsCommand} from '../../../usecase-designer/spf-module/remove-tags/remove-tags.command.js';
import {RemoveTagsHandler} from '../../../usecase-designer/spf-module/remove-tags/remove-tags.handler.js';
import {AddTkvsCommand} from '../../../usecase-designer/spf-module/add-tkvs/add-tkvs.command.js';
import {AddTkvsHandler} from '../../../usecase-designer/spf-module/add-tkvs/add-tkvs.handler.js';
import {RemoveTkvsCommand} from '../../../usecase-designer/spf-module/remove-tkvs/remove-tkvs.command.js';
import {RemoveTkvsHandler} from '../../../usecase-designer/spf-module/remove-tkvs/remove-tkvs.handler.js';
import {AddCkvParametersCommand} from '../../../usecase-designer/spf-module/add-ckv-parameters/add-ckv-parameters.command.js';
import {AddCkvParametersHandler} from '../../../usecase-designer/spf-module/add-ckv-parameters/add-ckv-parameters.handler.js';
import {RemoveCkvParametersCommand} from '../../../usecase-designer/spf-module/remove-ckv-parameters/remove-ckv-parameters.command.js';
import {RemoveCkvParametersHandler} from '../../../usecase-designer/spf-module/remove-ckv-parameters/remove-ckv-parameters.handler.js';
import {AddTkvParametersCommand} from '../../../usecase-designer/spf-module/add-tkv-parameters/add-tkv-parameters.command.js';
import {AddTkvParametersHandler} from '../../../usecase-designer/spf-module/add-tkv-parameters/add-tkv-parameters.handler.js';
import {RemoveTkvParametersCommand} from '../../../usecase-designer/spf-module/remove-tkv-parameters/remove-tkv-parameters.command.js';
import {RemoveTkvParametersHandler} from '../../../usecase-designer/spf-module/remove-tkv-parameters/remove-tkv-parameters.handler.js';
import {FixUploadIssueCommand} from '../../../validation/upload-fix/fix-upload-issue.command.js';
import {FixUploadIssueHandler} from '../../../validation/upload-fix/fix-upload-issue.handler.js';

export interface CommandHandlerDependencies {
  uow: UnitOfWork;
  idGeneration: IdGenerationPort;
  naturalIdGeneration: NaturalIdGenerationPort;
  fileSystem: FileSystemPort;
  workerPool?: WorkerPoolPort;
  logger?: Logger;
  profiler?: ProfilerPort;
  // Event Bus
}

export interface CommandHandlerFactory<THandler> {
  create(dependencies: CommandHandlerDependencies): THandler;
}

type CommandConstructor<T extends Command = Command> = new (
  ...arguments_: any[]
) => T;

export class CommandHandlerRegistry {
  private static instance: CommandHandlerRegistry;

  // This is map holding command constructor function as key and its handler as value
  private commandHandlerFactories: Map<
    CommandConstructor,
    CommandHandlerFactory<CommandHandler<any, any>>
  > = new Map();

  public static get Instance(): CommandHandlerRegistry {
    if (!this.instance) {
      this.instance = new CommandHandlerRegistry();
    }
    return this.instance;
  }

  private constructor() {
    this.registerAllCommandHandlers();
  }

  public getCommandHandlerFactory(
    command: Command,
  ): CommandHandlerFactory<CommandHandler<any, any>> {
    const commandType = command.constructor as CommandConstructor<Command>;
    const handlerFactory = this.commandHandlerFactories.get(commandType);
    if (!handlerFactory) {
      throw new CommandHandlerNotFoundException(commandType.name);
    }
    return handlerFactory;
  }

  private registerAllCommandHandlers(): void {
    this.commandHandlerFactories.set(UploadFileCommand, {
      create: deps =>
        new UploadFileHandler(
          deps.uow,
          deps.fileSystem,
          deps.idGeneration,
          deps.naturalIdGeneration,
          deps.workerPool,
          deps.logger,
          deps.profiler,
        ),
    });

    this.commandHandlerFactories.set(UpdateValidationPreferencesCommand, {
      create: deps => new UpdateValidationPreferencesHandler(deps.uow),
    });

    this.commandHandlerFactories.set(AcknowledgeDataLossCommand, {
      create: deps => new AcknowledgeDataLossHandler(deps.uow),
    });

    this.commandHandlerFactories.set(CreateDataLinkCommand, {
      create: deps => new CreateDataLinkHandler(deps.uow, deps.idGeneration),
    });

    this.commandHandlerFactories.set(CreateDataLinkWithSubsystemsCommand, {
      create: deps =>
        new CreateDataLinkWithSubsystemsHandler(deps.uow, deps.idGeneration),
    });

    this.commandHandlerFactories.set(CreateControlLinkFlatCommand, {
      create: deps =>
        new CreateControlLinkFlatHandler(deps.uow, deps.idGeneration),
    });

    this.commandHandlerFactories.set(CreateControlLinkWithSubsystemsCommand, {
      create: deps =>
        new CreateControlLinkWithSubsystemsHandler(deps.uow, deps.idGeneration),
    });

    this.commandHandlerFactories.set(DeleteDataLinkCommand, {
      create: deps => new DeleteDataLinkHandler(deps.uow),
    });

    this.commandHandlerFactories.set(DeleteControlLinkCommand, {
      create: deps => new DeleteControlLinkHandler(deps.uow),
    });

    this.commandHandlerFactories.set(PatchControlLinkPropertiesCommand, {
      create: deps =>
        new PatchControlLinkPropertiesHandler(deps.uow, deps.idGeneration),
    });

    this.commandHandlerFactories.set(StartSessionCommand, {
      create: deps =>
        new StartSessionHandler(deps.uow, deps.naturalIdGeneration),
    });

    this.commandHandlerFactories.set(EndSessionCommand, {
      create: deps => new EndSessionHandler(deps.uow, deps.naturalIdGeneration),
    });

    this.commandHandlerFactories.set(ApplyChangesCommand, {
      create: deps =>
        new ApplyChangesHandler(deps.uow, deps.idGeneration, deps.logger),
    });

    this.commandHandlerFactories.set(DiscardChangesCommand, {
      create: deps => new DiscardChangesHandler(deps.uow),
    });

    this.commandHandlerFactories.set(StageUsecasesCommand, {
      create: deps => new StageUsecasesHandler(deps.uow),
    });

    this.commandHandlerFactories.set(UnstageUsecasesCommand, {
      create: deps => new UnstageUsecasesHandler(deps.uow),
    });

    this.commandHandlerFactories.set(PatchSpfModuleCommand, {
      create: deps => new PatchSpfModuleHandler(deps.uow, deps.idGeneration),
    });

    this.commandHandlerFactories.set(CreateModuleCommand, {
      create: deps =>
        new CreateModuleHandler(
          deps.uow,
          deps.idGeneration,
          deps.naturalIdGeneration,
          deps.logger,
        ),
    });

    this.commandHandlerFactories.set(SetSubgraphScenarioCommand, {
      create: deps =>
        new SetSubgraphScenarioHandler(
          deps.uow,
          deps.idGeneration,
          deps.logger,
        ),
    });

    this.commandHandlerFactories.set(SetSubgraphVsidCommand, {
      create: deps => new SetSubgraphVsidHandler(deps.uow),
    });

    this.commandHandlerFactories.set(SetSubgraphCommand, {
      create: deps => new SetSubgraphHandler(deps.uow),
    });

    this.commandHandlerFactories.set(SetSubgraphPropertyCommand, {
      create: deps => new SetSubgraphPropertyHandler(deps.uow),
    });

    this.commandHandlerFactories.set(UpdateSubgraphContainerIdCommand, {
      create: deps => new UpdateSubgraphContainerIdHandler(deps.uow),
    });

    this.commandHandlerFactories.set(CreateVcpmCkvCommand, {
      create: deps => new CreateVcpmCkvHandler(deps.uow),
    });

    this.commandHandlerFactories.set(DeleteVcpmCkvCommand, {
      create: deps => new DeleteVcpmCkvHandler(deps.uow),
    });

    this.commandHandlerFactories.set(UpdateVcpmCalDataCommand, {
      create: deps => new UpdateVcpmCalDataHandler(deps.uow),
    });

    this.commandHandlerFactories.set(SetContainerPropertyCommand, {
      create: deps => new SetContainerPropertyHandler(deps.uow),
    });

    this.commandHandlerFactories.set(SetContainerHeapIdCommand, {
      create: deps => new SetContainerHeapIdHandler(deps.uow),
    });

    this.commandHandlerFactories.set(PutCkvCalDataCommand, {
      create: deps => new PutCkvCalDataHandler(deps.uow, deps.logger),
    });

    this.commandHandlerFactories.set(UpdateProjectCommand, {
      create: deps => new UpdateProjectHandler(deps.uow),
    });

    this.commandHandlerFactories.set(DeleteProjectCommand, {
      create: deps => new DeleteProjectHandler(deps.uow),
    });
    this.commandHandlerFactories.set(DeleteSpfModuleCommand, {
      create: deps => new DeleteSpfModuleHandler(deps.uow, deps.logger),
    });

    this.commandHandlerFactories.set(UpdateTkvCalDataCommand, {
      create: deps => new UpdateTkvCalDataHandler(deps.uow, deps.logger),
    });
    this.commandHandlerFactories.set(CreateUsecasesCommand, {
      create: deps => new CreateUsecasesHandler(deps.uow, deps.idGeneration),
    });

    this.commandHandlerFactories.set(CreateManualUsecasesCommand, {
      create: deps =>
        new CreateManualUsecasesHandler(deps.uow, deps.idGeneration),
    });

    this.commandHandlerFactories.set(DeleteStaleManualUsecaseEditCommand, {
      create: deps => new DeleteStaleManualUsecaseEditHandler(deps.uow),
    });

    this.commandHandlerFactories.set(ResolveSameGkvCollisionCommand, {
      create: deps =>
        new ResolveSameGkvCollisionHandler(deps.uow, deps.idGeneration),
    });
    this.commandHandlerFactories.set(CreateSubsystemCommand, {
      create: deps =>
        new CreateSubsystemHandler(
          deps.uow,
          deps.idGeneration,
          deps.naturalIdGeneration,
        ),
    });
    this.commandHandlerFactories.set(DeleteSubsystemCommand, {
      create: deps => new DeleteSubsystemHandler(deps.uow),
    });
    this.commandHandlerFactories.set(PatchSubsystemCommand, {
      create: deps => new PatchSubsystemHandler(deps.uow, deps.idGeneration),
    });
    this.commandHandlerFactories.set(SetSubsystemFilteredKeysCommand, {
      create: deps => new SetSubsystemFilteredKeysHandler(deps.uow),
    });
    this.commandHandlerFactories.set(MoveSubsystemComponentsCommand, {
      create: deps =>
        new MoveSubsystemComponentsHandler(deps.uow, deps.idGeneration),
    });
    this.commandHandlerFactories.set(AddCkvsCommand, {
      create: deps =>
        new AddCkvsHandler(deps.uow, deps.idGeneration, deps.logger),
    });
    this.commandHandlerFactories.set(RemoveCkvsCommand, {
      create: deps =>
        new RemoveCkvsHandler(deps.uow, deps.idGeneration, deps.logger),
    });
    this.commandHandlerFactories.set(AddTagsCommand, {
      create: deps => new AddTagsHandler(deps.uow, deps.idGeneration),
    });
    this.commandHandlerFactories.set(RemoveTagsCommand, {
      create: deps => new RemoveTagsHandler(deps.uow),
    });
    this.commandHandlerFactories.set(AddTkvsCommand, {
      create: deps =>
        new AddTkvsHandler(deps.uow, deps.idGeneration, deps.logger),
    });
    this.commandHandlerFactories.set(RemoveTkvsCommand, {
      create: deps => new RemoveTkvsHandler(deps.uow),
    });
    this.commandHandlerFactories.set(AddCkvParametersCommand, {
      create: deps =>
        new AddCkvParametersHandler(deps.uow, deps.idGeneration, deps.logger),
    });
    this.commandHandlerFactories.set(RemoveCkvParametersCommand, {
      create: deps =>
        new RemoveCkvParametersHandler(
          deps.uow,
          deps.idGeneration,
          deps.logger,
        ),
    });
    this.commandHandlerFactories.set(AddTkvParametersCommand, {
      create: deps => new AddTkvParametersHandler(deps.uow, deps.logger),
    });
    this.commandHandlerFactories.set(RemoveTkvParametersCommand, {
      create: deps => new RemoveTkvParametersHandler(deps.uow),
    });

    this.commandHandlerFactories.set(FixUploadIssueCommand, {
      create: deps =>
        new FixUploadIssueHandler(
          deps.uow,
          deps.idGeneration,
          deps.naturalIdGeneration,
          deps.logger,
        ),
    });
  }
}

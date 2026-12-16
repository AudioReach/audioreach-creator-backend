/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {CommandHandler} from '../../orchestration/cqrs/commands/command-handler.js';
import type {ActiveSession} from '../../orchestration/cqrs/active-session.js';
import type {UnitOfWork} from '../../ports/persistence/unit-of-work.js';
import type {IdGenerationPort} from '../../ports/id-generation/id-generation.port.js';
import type {NaturalIdGenerationPort} from '../../ports/id-generation/natural-id-generation.port.js';
import type {Logger} from '../../../shared/types/logger.interface.js';
import {generateUuid} from '../../../shared/utilities/uuid.js';
import {Result, RESULT_KIND} from '../../shared/result/result.js';
import {SESSION_MODE} from '../../shared/change-vocabulary.js';
import {ConflictException} from '../../shared/exceptions/conflict.exception.js';
import {InvalidInputException} from '../../shared/exceptions/invalid-input.exception.js';
import {ResourceNotFoundException} from '../../shared/exceptions/resource-not-found.exception.js';
import {withTransaction} from '../../shared/transaction/with-transaction.js';
import {FIX_COMMAND_TYPE} from '../../../domain/validation/fix-command-types.js';
import {
  CLIENT_INPUT_TYPE,
  type ClientInputSpec,
  type ClientInputType,
} from '../../../shared/issues/fix-option.js';
import {StartSessionCommand} from '../../edit-session/start-session/start-session.command.js';
import {StartSessionHandler} from '../../edit-session/start-session/start-session.handler.js';
import {ApplyChangesCommand} from '../../edit-session/apply-changes/apply-changes.command.js';
import {ApplyChangesHandler} from '../../edit-session/apply-changes/apply-changes.handler.js';
import {EndSessionCommand} from '../../edit-session/end-session/end-session.command.js';
import {EndSessionHandler} from '../../edit-session/end-session/end-session.handler.js';
import {CreateDataLinkCommand} from '../../usecase-designer/data-links/create/create-data-link.command.js';
import {CreateDataLinkHandler} from '../../usecase-designer/data-links/create/create-data-link.handler.js';
import {CreateControlLinkFlatCommand} from '../../usecase-designer/control-links/create/create-control-link.command.js';
import {CreateControlLinkFlatHandler} from '../../usecase-designer/control-links/create/create-control-link-flat.handler.js';
import type {FixUploadIssueCommand} from './fix-upload-issue.command.js';

/** Shape of a fix option stored inside a rendered upload issue. */
interface StoredFixOption {
  /** Matches the `fixOptionId` sent by the client. */
  readonly id: string;
  /** The command to dispatch. */
  readonly commandType: string;
  /** Fields passed to the command constructor; IDs are strings. */
  readonly commandPayload: Readonly<Record<string, unknown>>;
  /** Inputs the client must supply in `clientInputs`, by `field`; empty when none required. */
  readonly requiredClientInputs?: readonly ClientInputSpec[];
}

/**
 * Runs one stored upload issue fix per call.
 *
 * Accept fix (commandType ResolveUploadIssue):
 *   Removes the stored issue in one transaction with no session.
 *   Works even when an edit session is already open for the project.
 *
 * Insert fix (commandType CreateDataLink or CreateControlLink), all in one
 * transaction that this handler owns:
 *   1. 409 if an edit session is already open for the project.
 *   2. Start a DESIGNER session and stamp it on the UoW.
 *   3. Run the create handler — 422 on any check failure.
 *   4. Apply changes — runs the commit checks and writes the link.
 *   5. Remove the stored issue.
 *   6. End the session.
 *   Any failure rolls back all six steps: no link, the issue stays, no session.
 *
 * Any other commandType stored in a fix option gives 400.
 */
export class FixUploadIssueHandler implements CommandHandler<
  FixUploadIssueCommand,
  Result<Record<string, never>>
> {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly idGeneration: IdGenerationPort,
    private readonly naturalIdGeneration: NaturalIdGenerationPort,
    private readonly logger?: Logger,
  ) {}

  async handle(
    command: FixUploadIssueCommand,
  ): Promise<Result<Record<string, never>>> {
    // 1. Look up fileSystemId from projectId using the session repository.
    const fileSystemId = await this.resolveFileSystemId(command.projectId);

    // 2. Load stored upload issues for the file.
    const stored = await this.uow
      .getValidationQueryService()
      .findStoredUploadIssues(fileSystemId);

    // 3. Find the stored issue by uploadIssueKey → 404 if not present.
    const issue = stored.find(i => issueKey(i) === command.uploadIssueKey);
    if (!issue) {
      throw new ResourceNotFoundException(
        `Upload issue ${command.uploadIssueKey} not found`,
      );
    }

    // 4. Find the fix option by fixOptionId → 400 if not present.
    const fixOptions: StoredFixOption[] =
      (issue as {fixOptions?: StoredFixOption[]}).fixOptions ?? [];
    const fixOption = fixOptions.find(o => o.id === command.fixOptionId);
    if (!fixOption) {
      throw new InvalidInputException(
        `Fix option ${command.fixOptionId} not found on issue ${command.uploadIssueKey}`,
      );
    }

    // 5. Validate clientInputs against requiredClientInputs → 400 on mismatch.
    validateClientInputs(fixOption, command.clientInputs);

    // 6. Merged payload: stored commandPayload overridden / extended by clientInputs.
    const mergedPayload: Record<string, unknown> = {
      ...fixOption.commandPayload,
      ...command.clientInputs,
    };

    // 7. Dispatch by commandType.
    if (fixOption.commandType === FIX_COMMAND_TYPE.ResolveUploadIssue) {
      return this.runAcceptFix(fileSystemId, command.uploadIssueKey);
    }
    if (
      fixOption.commandType === FIX_COMMAND_TYPE.CreateDataLink ||
      fixOption.commandType === FIX_COMMAND_TYPE.CreateControlLink
    ) {
      return this.runInsertFix(
        command.projectId,
        fileSystemId,
        command.uploadIssueKey,
        fixOption.commandType,
        mergedPayload,
      );
    }
    throw new InvalidInputException(
      `Unsupported fix command type: ${fixOption.commandType}`,
    );
  }

  /**
   * Accept fix: remove the stored issue in one transaction; no session needed.
   * Works while an edit session is open.
   */
  private async runAcceptFix(
    fileSystemId: number,
    uploadIssueKey: string,
  ): Promise<Result<Record<string, never>>> {
    await withTransaction(this.uow, () =>
      this.uow
        .getProjectRepository()
        .removeUploadIssue(fileSystemId, uploadIssueKey),
    );
    return Result.ok({});
  }

  /**
   * Insert fix: one transaction owned here. The session, create, apply and
   * end-session handlers join it, so the link, the issue removal and the
   * temporary session are saved together or rolled back together.
   */
  private async runInsertFix(
    projectId: string,
    fileSystemId: number,
    uploadIssueKey: string,
    commandType: string,
    mergedPayload: Record<string, unknown>,
  ): Promise<Result<Record<string, never>>> {
    let sessionStarted = false;
    try {
      await withTransaction(this.uow, async () => {
        // StartSessionHandler reports an open session as 400; this endpoint returns 409.
        const open = await this.uow
          .getSessionRepository()
          .findActiveSessionByFileSystemId(fileSystemId);
        if (open !== null) {
          throw new ConflictException(
            `An edit session is already open for project ${projectId} (sessionId ${open.sessionId}). End it before applying an insert fix.`,
          );
        }

        // Start the session and stamp it, as CommandBus does for session commands.
        const started = await new StartSessionHandler(
          this.uow,
          this.naturalIdGeneration,
        ).handle(new StartSessionCommand(projectId, SESSION_MODE.Designer));
        if (started.kind === RESULT_KIND.Fail) {
          throw new Error(`Could not start a session for project ${projectId}`);
        }
        sessionStarted = true;
        const session: ActiveSession = {
          sessionId: started.data.sessionId,
          mode: started.data.sessionMode,
          fileSystemId,
          projectId,
        };
        this.uow.setWriteContext({session, groupId: generateUuid()});

        if (commandType === FIX_COMMAND_TYPE.CreateDataLink) {
          await new CreateDataLinkHandler(this.uow, this.idGeneration).handle(
            CreateDataLinkCommand.fromPayload(mergedPayload),
          );
        } else {
          await new CreateControlLinkFlatHandler(
            this.uow,
            this.idGeneration,
          ).handle(CreateControlLinkFlatCommand.fromPayload(mergedPayload));
        }

        // The same handler as POST /commit-changes, so the commit checks run.
        await new ApplyChangesHandler(
          this.uow,
          this.idGeneration,
          this.logger,
        ).handle(new ApplyChangesCommand(projectId));

        await this.uow
          .getProjectRepository()
          .removeUploadIssue(fileSystemId, uploadIssueKey);

        await new EndSessionHandler(this.uow, this.naturalIdGeneration).handle(
          new EndSessionCommand(projectId),
        );
      });
    } catch (error) {
      // The rollback removed the session row; drop its in-memory natural IDs too.
      if (sessionStarted) this.naturalIdGeneration.clear(fileSystemId);
      throw error;
    }
    return Result.ok({});
  }

  /** Resolve fileSystemId from projectId using the session repository. */
  private async resolveFileSystemId(projectId: string): Promise<number> {
    const fileSystemId = await this.uow
      .getSessionRepository()
      .findFileSystemIdByProjectId(projectId);
    if (fileSystemId === null) {
      throw new ResourceNotFoundException(
        `Project '${projectId}' not found or has no associated file.`,
      );
    }
    return fileSystemId;
  }
}

/** Extract the uploadIssueKey from a stored issue's params, or undefined. */
function issueKey(issue: unknown): string | undefined {
  const params = (issue as {params?: {uploadIssueKey?: unknown}}).params;
  return typeof params?.uploadIssueKey === 'string'
    ? params.uploadIssueKey
    : undefined;
}

/**
 * Checks that clientInputs has exactly the `field`s in requiredClientInputs,
 * and that each value is text that matches its spec's type. Missing or extra
 * keys, and wrong values, throw InvalidInputException (HTTP 400).
 */
function validateClientInputs(
  fixOption: StoredFixOption,
  clientInputs: Readonly<Record<string, unknown>>,
): void {
  const specs = fixOption.requiredClientInputs ?? [];
  const required = new Set(specs.map(spec => spec.field));
  const supplied = new Set(Object.keys(clientInputs));

  for (const field of required) {
    if (!supplied.has(field)) {
      throw new InvalidInputException(
        `clientInputs missing required key: ${field}`,
      );
    }
  }
  for (const field of supplied) {
    if (!required.has(field)) {
      throw new InvalidInputException(
        `clientInputs has unexpected key: ${field}`,
      );
    }
  }
  for (const spec of specs) {
    const value = clientInputs[spec.field];
    if (typeof value !== 'string' || !matchesInputType(value, spec.type)) {
      throw new InvalidInputException(
        `clientInputs.${spec.field} must be a ${spec.type} value as text`,
      );
    }
  }
}

/** True when `value` is text the create commands can read as `type`. */
function matchesInputType(value: string, type: ClientInputType): boolean {
  switch (type) {
    case CLIENT_INPUT_TYPE.Number:
      return value.trim() !== '' && Number.isFinite(Number(value));
    case CLIENT_INPUT_TYPE.Boolean:
      return value === 'true' || value === 'false';
    case CLIENT_INPUT_TYPE.String:
      return true;
  }
}

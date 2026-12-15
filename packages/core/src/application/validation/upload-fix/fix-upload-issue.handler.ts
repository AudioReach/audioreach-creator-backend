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
import {FIX_COMMAND_TYPE} from '../../../domain/validation/fix-command-types.js';
import {StartSessionCommand} from '../../edit-session/start-session/start-session.command.js';
import {StartSessionHandler} from '../../edit-session/start-session/start-session.handler.js';
import {ApplyChangesCommand} from '../../edit-session/apply-changes/apply-changes.command.js';
import {ApplyChangesHandler} from '../../edit-session/apply-changes/apply-changes.handler.js';
import {DiscardChangesCommand} from '../../edit-session/discard-changes/discard-changes.command.js';
import {DiscardChangesHandler} from '../../edit-session/discard-changes/discard-changes.handler.js';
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
  /** The command to dispatch (§5.9.7, §12). */
  readonly commandType: string;
  /** Fields passed to the command constructor; IDs are strings. */
  readonly commandPayload: Readonly<Record<string, unknown>>;
  /** Keys the client must supply in `clientInputs`; empty when none required. */
  readonly requiredClientInputs?: readonly string[];
}

/**
 * Runs one stored upload issue fix per call (FR-REST-006, §5.9.7).
 *
 * Accept fix (commandType ResolveUploadIssue):
 *   Removes the stored issue in a direct transaction with no session.
 *   Works even when an edit session is already open for the project.
 *
 * Insert fix (commandType CreateDataLink or CreateControlLink):
 *   1. 409 if an edit session is already open for the project.
 *   2. Start a DESIGNER session (§5.9.7 step 3a) and stamp it on the UoW.
 *   3. Run the create handler (§5.9.7 step 3b) — 422 on any check failure.
 *   4. Apply changes (§5.9.7 step 3c) — runs the commit checks and writes
 *      the link to the DB.
 *   5. End the session (§5.9.7 step 3d); retry once if it fails (spec gap 6).
 *   6. Remove the stored issue in a plain transaction after the session ends.
 *      Atomicity note: steps 4 and 6 are separate transactions (spec gap 5).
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

    // 2. Load stored upload issues for the file (§5.9.3).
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
   * Accept fix: remove the stored issue in a plain transaction; no session needed.
   * Works while an edit session is open (§5.9.7 step 2).
   */
  private async runAcceptFix(
    fileSystemId: number,
    uploadIssueKey: string,
  ): Promise<Result<Record<string, never>>> {
    await this.uow.startTransaction();
    try {
      await this.uow
        .getProjectRepository()
        .removeUploadIssue(fileSystemId, uploadIssueKey);
      await this.uow.commit();
      return Result.ok({});
    } catch (error) {
      if (this.uow.isInTransaction()) await this.uow.rollback();
      throw error;
    }
  }

  /**
   * Insert fix: start a session, run the create command, apply changes, end the
   * session, then remove the stored issue in a follow-on transaction (§5.9.7 step 3).
   */
  private async runInsertFix(
    projectId: string,
    fileSystemId: number,
    uploadIssueKey: string,
    commandType: string,
    mergedPayload: Record<string, unknown>,
  ): Promise<Result<Record<string, never>>> {
    // StartSessionHandler reports an open session as 400; §5.9.7 requires 409.
    const open = await this.uow
      .getSessionRepository()
      .findActiveSessionByFileSystemId(fileSystemId);
    if (open !== null) {
      throw new ConflictException(
        `An edit session is already open for project ${projectId} (sessionId ${open.sessionId}). End it before applying an insert fix.`,
      );
    }

    // Step 3a: start the session and stamp it, as CommandBus does for session commands.
    const started = await new StartSessionHandler(
      this.uow,
      this.naturalIdGeneration,
    ).handle(new StartSessionCommand(projectId, SESSION_MODE.Designer));
    if (started.kind === RESULT_KIND.Fail) {
      throw new Error(`Could not start a session for project ${projectId}`);
    }
    const session: ActiveSession = {
      sessionId: started.data.sessionId,
      mode: started.data.sessionMode,
      fileSystemId,
      projectId,
    };
    this.uow.setWriteContext({session, groupId: generateUuid()});

    let committed = false;
    try {
      // Step 3b: build and run the create command.
      if (commandType === FIX_COMMAND_TYPE.CreateDataLink) {
        const createCmd = CreateDataLinkCommand.fromPayload(mergedPayload);
        await new CreateDataLinkHandler(this.uow, this.idGeneration).handle(
          createCmd,
        );
      } else {
        const createCmd =
          CreateControlLinkFlatCommand.fromPayload(mergedPayload);
        await new CreateControlLinkFlatHandler(
          this.uow,
          this.idGeneration,
        ).handle(createCmd);
      }

      // Step 3c: apply changes through the same handler as POST /commit-changes.
      await new ApplyChangesHandler(
        this.uow,
        this.idGeneration,
        this.logger,
      ).handle(new ApplyChangesCommand(projectId));

      committed = true;

      // Step 3d: end the session; retry once if it fails (spec gap 6).
      await this.endSessionWithRetry(projectId);
    } catch (error) {
      if (!committed) {
        // Create or apply-changes failed: discard and end before propagating.
        await this.discardAndEnd(projectId);
      }
      throw error;
    }

    // Step 6: remove the stored issue in a plain transaction after the session ends.
    return this.runAcceptFix(fileSystemId, uploadIssueKey);
  }

  /** End the session, retrying once on failure (§5.9.7, spec gap 6). */
  private async endSessionWithRetry(projectId: string): Promise<void> {
    try {
      await this.endSession(projectId);
    } catch (firstError) {
      this.logger?.logError({
        eventName: 'upload.fix.end_session_failed',
        description: 'EndSession failed after commit; retrying',
        component: 'FixUploadIssueHandler',
        tag: 'upload-fix',
        error:
          firstError instanceof Error
            ? firstError
            : new Error(String(firstError)),
      });
      try {
        await this.endSession(projectId);
      } catch (retryError) {
        this.logger?.logError({
          eventName: 'upload.fix.end_session_retry_failed',
          description:
            'EndSession retry also failed; session may still be open',
          component: 'FixUploadIssueHandler',
          tag: 'upload-fix',
          error:
            retryError instanceof Error
              ? retryError
              : new Error(String(retryError)),
        });
        // Return success: the data was saved; session teardown is best-effort.
      }
    }
  }

  /** Discard staged changes and end the session before propagating an error. */
  private async discardAndEnd(projectId: string): Promise<void> {
    try {
      await new DiscardChangesHandler(this.uow).handle(
        new DiscardChangesCommand(projectId),
      );
    } catch (discardError) {
      this.logCleanupFailure('upload.fix.discard_failed', discardError);
    }
    try {
      await this.endSession(projectId);
    } catch (endError) {
      this.logCleanupFailure('upload.fix.end_session_failed', endError);
    }
  }

  private endSession(projectId: string): Promise<unknown> {
    return new EndSessionHandler(this.uow, this.naturalIdGeneration).handle(
      new EndSessionCommand(projectId),
    );
  }

  /** Cleanup after a failed fix is best effort: the original error is what the client sees. */
  private logCleanupFailure(eventName: string, error: unknown): void {
    this.logger?.logError({
      eventName,
      description: 'Cleanup after a failed insert fix did not complete',
      component: 'FixUploadIssueHandler',
      tag: 'upload-fix',
      error: error instanceof Error ? error : new Error(String(error)),
    });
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
 * Checks that clientInputs has exactly the keys in requiredClientInputs.
 * Missing or extra keys throw InvalidInputException (HTTP 400).
 */
function validateClientInputs(
  fixOption: StoredFixOption,
  clientInputs: Readonly<Record<string, string>>,
): void {
  const required = new Set(fixOption.requiredClientInputs ?? []);
  const supplied = new Set(Object.keys(clientInputs));

  for (const key of required) {
    if (!supplied.has(key)) {
      throw new InvalidInputException(
        `clientInputs missing required key: ${key}`,
      );
    }
  }
  for (const key of supplied) {
    if (!required.has(key)) {
      throw new InvalidInputException(
        `clientInputs has unexpected key: ${key}`,
      );
    }
  }
}

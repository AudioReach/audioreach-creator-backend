/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {CommandHandler} from '../../orchestration/cqrs/commands/command-handler.js';
import type {UnitOfWork} from '../../ports/persistence/unit-of-work.js';
import type {EndSessionCommand} from './end-session.command.js';
import type {Result} from '../../shared/result/result.js';
import {Result as ResultFactory} from '../../shared/result/result.js';
import type {SessionResult} from '../session-types.js';
import {StagedChangesExistException} from '../../shared/exceptions/staged-changes-exist.exception.js';
import type {NaturalIdGenerationPort} from '../../ports/id-generation/natural-id-generation.port.js';
import {SESSION_MODE} from '../../shared/change-vocabulary.js';
import {withTransaction} from '../../shared/transaction/with-transaction.js';

/**
 * Implements REQ-SESS-09 (wipe UNSTAGED) and REQ-SESS-10 (retain as audit). (§7b.2)
 *
 * Rejects with StagedChangesExistException (422) if any STAGED changes remain —
 * the client must commit or discard them before ending the session.
 */
export class EndSessionHandler implements CommandHandler<
  EndSessionCommand,
  Result<SessionResult>
> {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly naturalIdGeneration: NaturalIdGenerationPort,
  ) {}

  async handle(_cmd: EndSessionCommand): Promise<Result<SessionResult>> {
    const session = this.uow.getWriteContext().session;
    const sessionRepo = this.uow.getSessionRepository();

    const {wipedCount, commitCount} = await withTransaction(
      this.uow,
      async () => {
        const stagedCount = await sessionRepo.countStagedChangesForSession(
          session.sessionId,
        );
        if (stagedCount > 0) {
          throw new StagedChangesExistException(stagedCount);
        }

        const wiped = await sessionRepo.wipeUnstagedForSession(
          session.sessionId,
        );

        const commits = await sessionRepo.countCommitsForSession(
          session.sessionId,
        );
        if (commits === 0) {
          await sessionRepo.deleteSession(session.sessionId);
        } else {
          await sessionRepo.markSessionEnded(session.sessionId);
        }
        return {wipedCount: wiped, commitCount: commits};
      },
    );

    this.naturalIdGeneration.clear(session.fileSystemId);
    const activeSession = await sessionRepo.findActiveSessionByFileSystemId(
      session.fileSystemId,
    );
    const currentMode = activeSession?.mode ?? SESSION_MODE.ReadOnly;
    return ResultFactory.ok<SessionResult>({
      sessionId: session.sessionId,
      projectId: session.projectId,
      sessionMode: currentMode,
      summary:
        commitCount > 0
          ? `Session ended with ${commitCount} commit(s). ${wipedCount} unstaged change(s) discarded. Session retained as audit history.`
          : `Session ended with no commits. ${wipedCount} unstaged change(s) discarded. Session record removed.`,
    });
  }
}

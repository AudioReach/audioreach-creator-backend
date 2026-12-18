/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {afterEach, beforeEach, describe, expect, it, jest} from '@jest/globals';
import {ISSUE_CODE} from '../../../../../src/shared/issues/operational-codes.js';
import {FixUploadIssueCommand} from '../../../../../src/application/validation/upload-fix/fix-upload-issue.command.js';
import {FixUploadIssueHandler} from '../../../../../src/application/validation/upload-fix/fix-upload-issue.handler.js';
import {
  Result,
  RESULT_KIND,
} from '../../../../../src/application/shared/result/result.js';
import {ConflictException} from '../../../../../src/application/shared/exceptions/conflict.exception.js';
import {InvalidInputException} from '../../../../../src/application/shared/exceptions/invalid-input.exception.js';
import {ResourceNotFoundException} from '../../../../../src/application/shared/exceptions/resource-not-found.exception.js';
import {DomainRuleViolationException} from '../../../../../src/application/shared/exceptions/domain-rule-violation.exception.js';
import {StartSessionHandler} from '../../../../../src/application/edit-session/start-session/start-session.handler.js';
import {ApplyChangesHandler} from '../../../../../src/application/edit-session/apply-changes/apply-changes.handler.js';
import {EndSessionHandler} from '../../../../../src/application/edit-session/end-session/end-session.handler.js';
import {FIX_COMMAND_TYPE} from '../../../../../src/domain/validation/fix-command-types.js';
import {
  CLIENT_INPUT_TYPE,
  type ClientInputType,
} from '../../../../../src/shared/issues/fix-option.js';
import {IssueSeverity} from '../../../../../src/shared/issues/index.js';
import type {UnitOfWork} from '../../../../../src/application/ports/persistence/unit-of-work.js';
import type {IdGenerationPort} from '../../../../../src/application/ports/id-generation/id-generation.port.js';
import type {NaturalIdGenerationPort} from '../../../../../src/application/ports/id-generation/natural-id-generation.port.js';
import type {Logger} from '../../../../../src/shared/types/logger.interface.js';
import {
  createMockLogger,
  createMockTransaction,
} from '../../../../helpers/index.js';

const PROJECT_ID = '42';
const FILE_ID = 7;
const SESSION_ID = 1;
const KEY = `${ISSUE_CODE.LINK_DATA_DUPLICATE}:0x000000C9:0x0000012D->0x000000CA:0x0000012E`;
const FIX_OPTION_ID = 'insert-link-once';
const RESOLVE_FIX_OPTION_ID = 'dont-load-dangling-link';

const DATA_LINK_PAYLOAD = {
  linkType: 'NORMAL',
  sourceModuleSystemId: '201',
  sourcePortSystemId: '301',
  destinationModuleSystemId: '202',
  destinationPortSystemId: '302',
};

/** A stored issue whose insert fix uses CreateDataLinkCommand. */
function insertDataLinkIssue() {
  return {
    code: ISSUE_CODE.LINK_DATA_DUPLICATE,
    params: {uploadIssueKey: KEY},
    fixOptions: [
      {
        id: FIX_OPTION_ID,
        commandType: FIX_COMMAND_TYPE.CreateDataLink,
        commandPayload: {...DATA_LINK_PAYLOAD},
        requiredClientInputs: [],
      },
    ],
  };
}

/** A stored issue whose only fix uses ResolveUploadIssueCommand (DONT_LOAD). */
function dontLoadIssue() {
  return {
    code: ISSUE_CODE.LINK_DANGLING_MISSING_COPY,
    params: {uploadIssueKey: KEY},
    fixOptions: [
      {
        id: RESOLVE_FIX_OPTION_ID,
        commandType: FIX_COMMAND_TYPE.ResolveUploadIssue,
        commandPayload: {uploadIssueKey: KEY},
        requiredClientInputs: [],
      },
    ],
  };
}

function makeIdGen(): IdGenerationPort {
  let n = 500;
  return {getNextId: jest.fn().mockImplementation(() => Promise.resolve(n++))};
}

/**
 * Builds a UoW mock with only methods the UnitOfWork port has.
 * `storedIssues` goes into `findStoredUploadIssues`; `sessionOpen` makes
 * `findActiveSessionByFileSystemId` return a session; `createDataLinkError`
 * lets the data-link create step throw; `removeUploadIssueError` lets the
 * issue removal throw.
 */
function makeUow(
  options: {
    storedIssues?: unknown[];
    sessionOpen?: boolean;
    createDataLinkError?: Error;
    removeUploadIssueError?: Error;
  } = {},
) {
  const {storedIssues = [insertDataLinkIssue()], sessionOpen = false} = options;

  const tx = createMockTransaction();
  const removeUploadIssue = options.removeUploadIssueError
    ? jest.fn().mockRejectedValue(options.removeUploadIssueError as never)
    : jest.fn().mockResolvedValue(undefined as never);
  const setWriteContext = jest.fn();
  const createDataLink = options.createDataLinkError
    ? jest.fn().mockRejectedValue(options.createDataLinkError as never)
    : jest.fn().mockResolvedValue(undefined as never);

  const uow = {
    ...tx,
    setWriteContext,
    getWriteContext: jest.fn().mockReturnValue({
      session: {
        sessionId: SESSION_ID,
        fileSystemId: FILE_ID,
        mode: 'DESIGNER',
        projectId: PROJECT_ID,
      },
      groupId: 'group-1',
    }),
    getSessionRepository: jest.fn().mockReturnValue({
      findFileSystemIdByProjectId: jest
        .fn()
        .mockResolvedValue(FILE_ID as never),
      findActiveSessionByFileSystemId: jest
        .fn()
        .mockResolvedValue(
          (sessionOpen ? {sessionId: 99, mode: 'DESIGNER'} : null) as never,
        ),
    }),
    getProjectRepository: jest.fn().mockReturnValue({removeUploadIssue}),
    getValidationQueryService: jest.fn().mockReturnValue({
      findStoredUploadIssues: jest
        .fn()
        .mockResolvedValue(storedIssues as never),
    }),
    getDataLinkRepository: jest.fn().mockReturnValue({
      createDataLink,
      findByPortPair: jest.fn().mockResolvedValue(null as never),
    }),
    getModuleRepository: jest.fn().mockReturnValue({
      findModulePortsForLink: jest
        .fn()
        .mockImplementation(async (id: unknown) => {
          if (id === 201)
            return {
              subgraphSystemId: 11,
              ports: [{systemId: 301, portIoType: 'OUTPUT'}],
            };
          if (id === 202)
            return {
              subgraphSystemId: 22,
              ports: [{systemId: 302, portIoType: 'INPUT'}],
            };
          return null;
        }),
    }),
    getSubsystemRepository: jest.fn().mockReturnValue({
      subsystemExists: jest.fn().mockResolvedValue(false as never),
      portExists: jest.fn().mockResolvedValue(true as never),
      getAllNodesWithParents: jest.fn().mockResolvedValue([
        {systemId: 201, parentSystemId: null, type: 'module'},
        {systemId: 202, parentSystemId: null, type: 'module'},
      ] as never),
    }),
    getUsecaseRepository: jest.fn().mockReturnValue({
      findUseCasesBySubgraphs: jest
        .fn()
        .mockResolvedValue([{subgraphSystemIds: [11, 22]}] as never),
    }),
  } as unknown as UnitOfWork;

  return {uow, tx, removeUploadIssue, setWriteContext, createDataLink};
}

const order = (mock: {mock: {invocationCallOrder: number[]}}) =>
  mock.mock.invocationCallOrder[0];

function command(
  fixOptionId = FIX_OPTION_ID,
  clientInputs: Record<string, string> = {},
): FixUploadIssueCommand {
  return new FixUploadIssueCommand(PROJECT_ID, KEY, fixOptionId, clientInputs);
}

describe('FixUploadIssueHandler', () => {
  let logger: jest.Mocked<Logger>;
  let startSession: jest.SpiedFunction<StartSessionHandler['handle']>;
  let applyChanges: jest.SpiedFunction<ApplyChangesHandler['handle']>;
  let endSession: jest.SpiedFunction<EndSessionHandler['handle']>;
  let naturalIdGen: NaturalIdGenerationPort;
  let clearNaturalIds: jest.Mock;

  const handler = (uow: UnitOfWork) =>
    new FixUploadIssueHandler(uow, makeIdGen(), naturalIdGen, logger);

  beforeEach(() => {
    logger = createMockLogger();
    clearNaturalIds = jest.fn();
    naturalIdGen = {
      clear: clearNaturalIds,
    } as unknown as NaturalIdGenerationPort;
    startSession = jest
      .spyOn(StartSessionHandler.prototype, 'handle')
      .mockResolvedValue(
        Result.ok({
          sessionId: SESSION_ID,
          projectId: PROJECT_ID,
          sessionMode: 'DESIGNER',
          summary: 'Session started.',
        }),
      );
    applyChanges = jest
      .spyOn(ApplyChangesHandler.prototype, 'handle')
      .mockResolvedValue(Result.ok({}));
    endSession = jest
      .spyOn(EndSessionHandler.prototype, 'handle')
      .mockResolvedValue(
        Result.ok({
          sessionId: SESSION_ID,
          projectId: PROJECT_ID,
          sessionMode: 'READONLY',
          summary: 'Session ended.',
        }),
      );
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('accept fix (DONT_LOAD — ResolveUploadIssue commandType)', () => {
    it('removes the stored issue in a transaction without starting a session', async () => {
      const {uow, tx, removeUploadIssue, setWriteContext} = makeUow({
        storedIssues: [dontLoadIssue()],
      });

      const result = await handler(uow).handle(command(RESOLVE_FIX_OPTION_ID));

      expect(removeUploadIssue).toHaveBeenCalledWith(FILE_ID, KEY);
      expect(tx.startTransaction).toHaveBeenCalledTimes(1);
      expect(order(removeUploadIssue)).toBeLessThan(order(tx.commit));
      expect(startSession).not.toHaveBeenCalled();
      expect(setWriteContext).not.toHaveBeenCalled();
      expect(result.kind).toBe(RESULT_KIND.Ok);
    });

    it('works while an edit session is open', async () => {
      const {uow, removeUploadIssue} = makeUow({
        storedIssues: [dontLoadIssue()],
        sessionOpen: true,
      });

      const result = await handler(uow).handle(command(RESOLVE_FIX_OPTION_ID));

      expect(removeUploadIssue).toHaveBeenCalledWith(FILE_ID, KEY);
      expect(result.kind).toBe(RESULT_KIND.Ok);
    });
  });

  describe('insert fix (CreateDataLink commandType)', () => {
    it('starts a session, creates the link, applies, removes the issue and ends the session in one transaction', async () => {
      const {uow, tx, removeUploadIssue, setWriteContext, createDataLink} =
        makeUow();

      const result = await handler(uow).handle(command());

      // One transaction: the real create handler joins it instead of starting its own.
      expect(tx.startTransaction).toHaveBeenCalledTimes(1);
      expect(tx.commit).toHaveBeenCalledTimes(1);
      expect(tx.rollback).not.toHaveBeenCalled();
      expect(startSession).toHaveBeenCalledWith(
        expect.objectContaining({projectId: PROJECT_ID, mode: 'DESIGNER'}),
      );
      expect(setWriteContext).toHaveBeenCalledWith({
        session: {
          sessionId: SESSION_ID,
          mode: 'DESIGNER',
          fileSystemId: FILE_ID,
          projectId: PROJECT_ID,
        },
        groupId: expect.any(String),
      });
      expect(createDataLink).toHaveBeenCalledTimes(1);
      expect(applyChanges).toHaveBeenCalledTimes(1);
      expect(endSession).toHaveBeenCalledTimes(1);
      expect(removeUploadIssue).toHaveBeenCalledWith(FILE_ID, KEY);

      expect(order(tx.startTransaction)).toBeLessThan(order(startSession));
      expect(order(setWriteContext)).toBeLessThan(order(createDataLink));
      expect(order(createDataLink)).toBeLessThan(order(applyChanges));
      expect(order(applyChanges)).toBeLessThan(order(removeUploadIssue));
      expect(order(removeUploadIssue)).toBeLessThan(order(endSession));
      expect(order(endSession)).toBeLessThan(order(tx.commit));
      expect(clearNaturalIds).not.toHaveBeenCalled();
      expect(result.kind).toBe(RESULT_KIND.Ok);
    });

    it('throws ConflictException (409) and changes nothing when an edit session is already open', async () => {
      const {uow, tx, removeUploadIssue, createDataLink} = makeUow({
        sessionOpen: true,
      });

      await expect(handler(uow).handle(command())).rejects.toThrow(
        ConflictException,
      );
      expect(startSession).not.toHaveBeenCalled();
      expect(createDataLink).not.toHaveBeenCalled();
      expect(removeUploadIssue).not.toHaveBeenCalled();
      expect(tx.commit).not.toHaveBeenCalled();
      expect(tx.rollback).toHaveBeenCalledTimes(1);
      expect(clearNaturalIds).not.toHaveBeenCalled();
    });

    it('rolls back everything and keeps the issue when the create check fails (422 path)', async () => {
      const createError = new DomainRuleViolationException([
        {
          code: 'TEST',
          message: 'source and destination must differ',
          severity: IssueSeverity.Error,
        },
      ]);
      const {uow, tx, removeUploadIssue} = makeUow({
        createDataLinkError: createError,
      });

      await expect(handler(uow).handle(command())).rejects.toThrow(
        'source and destination must differ',
      );
      expect(applyChanges).not.toHaveBeenCalled();
      expect(removeUploadIssue).not.toHaveBeenCalled();
      expect(endSession).not.toHaveBeenCalled();
      expect(tx.commit).not.toHaveBeenCalled();
      expect(tx.rollback).toHaveBeenCalledTimes(1);
      expect(clearNaturalIds).toHaveBeenCalledWith(FILE_ID);
    });

    it('rolls back everything and keeps the issue when the commit checks fail', async () => {
      applyChanges.mockRejectedValue(new Error('Commit blocked'));
      const {uow, tx, removeUploadIssue} = makeUow();

      await expect(handler(uow).handle(command())).rejects.toThrow(
        'Commit blocked',
      );
      expect(removeUploadIssue).not.toHaveBeenCalled();
      expect(endSession).not.toHaveBeenCalled();
      expect(tx.commit).not.toHaveBeenCalled();
      expect(tx.rollback).toHaveBeenCalledTimes(1);
      expect(clearNaturalIds).toHaveBeenCalledWith(FILE_ID);
    });

    it('rolls back the saved link and the session when removing the issue fails', async () => {
      const {uow, tx, createDataLink} = makeUow({
        removeUploadIssueError: new Error('remove failed'),
      });

      await expect(handler(uow).handle(command())).rejects.toThrow(
        'remove failed',
      );
      expect(createDataLink).toHaveBeenCalledTimes(1);
      expect(applyChanges).toHaveBeenCalledTimes(1);
      expect(endSession).not.toHaveBeenCalled();
      expect(tx.commit).not.toHaveBeenCalled();
      expect(tx.rollback).toHaveBeenCalledTimes(1);
      expect(clearNaturalIds).toHaveBeenCalledWith(FILE_ID);
    });

    it('rolls back the saved link and the issue removal when ending the session fails', async () => {
      endSession.mockRejectedValue(new Error('end failed'));
      const {uow, tx, removeUploadIssue} = makeUow();

      await expect(handler(uow).handle(command())).rejects.toThrow(
        'end failed',
      );
      expect(removeUploadIssue).toHaveBeenCalledTimes(1);
      expect(endSession).toHaveBeenCalledTimes(1);
      expect(tx.commit).not.toHaveBeenCalled();
      expect(tx.rollback).toHaveBeenCalledTimes(1);
      expect(clearNaturalIds).toHaveBeenCalledWith(FILE_ID);
    });
  });

  describe('request validation', () => {
    it('throws ResourceNotFoundException when no stored issue has the key (404)', async () => {
      const {uow} = makeUow({
        storedIssues: [
          {
            code: ISSUE_CODE.LINK_DANGLING_AND_SG_PAIR,
            params: {uploadIssueKey: 'other:key'},
          },
        ],
      });

      await expect(handler(uow).handle(command())).rejects.toThrow(
        ResourceNotFoundException,
      );
    });

    it('throws InvalidInputException when the fix option id is unknown (400)', async () => {
      const {uow} = makeUow();

      await expect(
        handler(uow).handle(command('nonexistent-option-id')),
      ).rejects.toThrow(InvalidInputException);
    });

    it('throws InvalidInputException when clientInputs has an extra key (400)', async () => {
      const {uow} = makeUow();

      await expect(
        handler(uow).handle(command(FIX_OPTION_ID, {unexpectedKey: 'value'})),
      ).rejects.toThrow(InvalidInputException);
    });
  });

  describe('client inputs declared by the fix option', () => {
    /** The insert issue, with the destination port asked from the client. */
    function issueAskingFor(type: ClientInputType) {
      const issue = insertDataLinkIssue();
      const option = issue.fixOptions[0];
      return {
        ...issue,
        fixOptions: [
          {
            ...option,
            commandPayload: {
              ...option.commandPayload,
              destinationPortSystemId: null,
            },
            requiredClientInputs: [
              {field: 'destinationPortSystemId', label: 'Port', type},
            ],
          },
        ],
      };
    }

    it('accepts the declared field and passes its value to the command', async () => {
      const {uow, createDataLink} = makeUow({
        storedIssues: [issueAskingFor(CLIENT_INPUT_TYPE.Number)],
      });

      const result = await handler(uow).handle(
        command(FIX_OPTION_ID, {destinationPortSystemId: '302'}),
      );

      expect(result.kind).toBe(RESULT_KIND.Ok);
      expect(createDataLink).toHaveBeenCalledWith(
        expect.objectContaining({destinationPortSystemId: 302}),
        expect.anything(),
      );
    });

    it('names the missing field in the 400 error', async () => {
      const {uow, createDataLink} = makeUow({
        storedIssues: [issueAskingFor(CLIENT_INPUT_TYPE.Number)],
      });

      await expect(handler(uow).handle(command())).rejects.toThrow(
        'clientInputs missing required key: destinationPortSystemId',
      );
      expect(createDataLink).not.toHaveBeenCalled();
    });

    it('rejects an undeclared field, so it cannot replace a stored payload value', async () => {
      const {uow, createDataLink} = makeUow({
        storedIssues: [issueAskingFor(CLIENT_INPUT_TYPE.Number)],
      });

      await expect(
        handler(uow).handle(
          command(FIX_OPTION_ID, {
            destinationPortSystemId: '302',
            sourceModuleSystemId: '999',
          }),
        ),
      ).rejects.toThrow(
        'clientInputs has unexpected key: sourceModuleSystemId',
      );
      expect(createDataLink).not.toHaveBeenCalled();
    });

    it.each([
      [CLIENT_INPUT_TYPE.Number, 'abc'],
      [CLIENT_INPUT_TYPE.Number, ''],
      [CLIENT_INPUT_TYPE.Boolean, 'yes'],
    ])(
      'rejects a %s input with value %j before running the command',
      async (type, value) => {
        const {uow, tx, createDataLink} = makeUow({
          storedIssues: [issueAskingFor(type)],
        });

        await expect(
          handler(uow).handle(
            command(FIX_OPTION_ID, {destinationPortSystemId: value}),
          ),
        ).rejects.toThrow(InvalidInputException);
        expect(tx.startTransaction).not.toHaveBeenCalled();
        expect(createDataLink).not.toHaveBeenCalled();
      },
    );

    it('rejects a value that is not text', async () => {
      const {uow} = makeUow({
        storedIssues: [issueAskingFor(CLIENT_INPUT_TYPE.Number)],
      });
      const inputs = {destinationPortSystemId: 302} as unknown as Record<
        string,
        string
      >;

      await expect(
        handler(uow).handle(command(FIX_OPTION_ID, inputs)),
      ).rejects.toThrow(InvalidInputException);
    });
  });
});

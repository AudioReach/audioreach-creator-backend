/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {describe, it, expect, jest} from '@jest/globals';
import {ENTITY_TYPE, type SubgraphRepository, type UnitOfWork} from '@arc/core';
import {ResourceNotFoundException} from '../../../../../../src/application/shared/exceptions/index.js';
import {DeleteVcpmCkvHandler} from '../../../../../../src/application/usecase-designer/subgraph/delete-vcpm-ckv/delete-vcpm-ckv.handler.js';
import {DeleteVcpmCkvCommand} from '../../../../../../src/application/usecase-designer/subgraph/delete-vcpm-ckv/delete-vcpm-ckv.command.js';
import {FAILED_ENTITY_REASON} from '../../../../../../src/application/ports/persistence/batch-read.js';

const FILE_ID = 10;
const SUBGRAPH_ID = 20;
const VCPM_INSTANCE_ID = 21;
const CKV_ID = 30;
const SUBGRAPH_READ_MODEL = {
  systemId: SUBGRAPH_ID,
  naturalId: 1,
  name: 'Input',
  isImported: false,
  sgkvs: [],
};

function makeRepo(
  overrides: Partial<SubgraphRepository> = {},
): jest.Mocked<SubgraphRepository> {
  return {
    findSubgraphs: jest.fn().mockResolvedValue({
      entityType: ENTITY_TYPE.Subgraph,
      items: [SUBGRAPH_READ_MODEL],
      failed: [],
    }),
    findVcpmInstance: jest.fn().mockResolvedValue({
      systemId: VCPM_INSTANCE_ID,
      subgraphSystemId: SUBGRAPH_ID,
      vcpmModuleDefinitionSystemId: 999,
    }),
    getAllVcpmCkvs: jest.fn().mockResolvedValue([
      {
        systemId: CKV_ID,
        vcpmInstanceSystemId: VCPM_INSTANCE_ID,
        valueDefinitionSystemIds: [],
      },
    ]),
    deleteVcpmCkv: jest.fn().mockResolvedValue(undefined),
    createSubgraph: jest.fn(),
    ...overrides,
  } as unknown as jest.Mocked<SubgraphRepository>;
}

function makeUow(
  repo: jest.Mocked<SubgraphRepository>,
): jest.Mocked<UnitOfWork> {
  return {
    getWriteContext: jest.fn().mockReturnValue({
      session: {sessionId: 7, fileSystemId: FILE_ID},
      groupId: 'group-abc',
    }),
    getSubgraphRepository: jest.fn().mockReturnValue(repo),
    startTransaction: jest.fn().mockResolvedValue(undefined),
    commit: jest.fn().mockResolvedValue(undefined),
    rollback: jest.fn().mockResolvedValue(undefined),
    isInTransaction: jest.fn().mockReturnValue(true),
  } as unknown as jest.Mocked<UnitOfWork>;
}

function command(): DeleteVcpmCkvCommand {
  return new DeleteVcpmCkvCommand(SUBGRAPH_ID, CKV_ID);
}

describe('DeleteVcpmCkvHandler', () => {
  it('throws when the subgraph is not found', async () => {
    const repo = makeRepo({
      findSubgraphs: jest.fn().mockResolvedValue({
        entityType: ENTITY_TYPE.Subgraph,
        items: [],
        failed: [
          {systemId: SUBGRAPH_ID, reason: FAILED_ENTITY_REASON.NotFound},
        ],
      }),
    });
    await expect(
      new DeleteVcpmCkvHandler(makeUow(repo)).handle(command()),
    ).rejects.toThrow(ResourceNotFoundException);
    expect(repo.findVcpmInstance).not.toHaveBeenCalled();
  });

  it('throws when the VCPM instance is not found', async () => {
    const repo = makeRepo({
      findVcpmInstance: jest.fn().mockResolvedValue(null),
    });
    await expect(
      new DeleteVcpmCkvHandler(makeUow(repo)).handle(command()),
    ).rejects.toThrow(
      "VCPM instance not found for Subgraph 'Input' (0x00000001)",
    );
    expect(repo.getAllVcpmCkvs).not.toHaveBeenCalled();
  });

  it('throws when the CKV is not found', async () => {
    const repo = makeRepo({
      getAllVcpmCkvs: jest.fn().mockResolvedValue([]),
    });
    await expect(
      new DeleteVcpmCkvHandler(makeUow(repo)).handle(command()),
    ).rejects.toThrow("VCPM CKV not found for Subgraph 'Input' (0x00000001)");
  });

  it('deletes an existing CKV', async () => {
    const repo = makeRepo();
    const uow = makeUow(repo);
    await new DeleteVcpmCkvHandler(uow).handle(command());
    expect(repo.deleteVcpmCkv).toHaveBeenCalledWith(
      CKV_ID,
      VCPM_INSTANCE_ID,
      SUBGRAPH_ID,
    );
    expect(uow.startTransaction).toHaveBeenCalledTimes(1);
    expect(uow.commit).toHaveBeenCalledTimes(1);
  });

  it('rolls back when deletion fails', async () => {
    const error = new Error('delete failed');
    const repo = makeRepo({
      deleteVcpmCkv: jest.fn().mockRejectedValue(error),
    });
    const uow = makeUow(repo);

    await expect(
      new DeleteVcpmCkvHandler(uow).handle(command()),
    ).rejects.toThrow(error);

    expect(uow.rollback).toHaveBeenCalledTimes(1);
  });
});

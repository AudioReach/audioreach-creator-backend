/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {jest} from '@jest/globals';
import {EntityBuilderService} from '../../../../../../src/application/file-operations/upload-file/services/entity-builder-service.js';
import {ParsedAcdb} from '../../../../../../src/application/file-operations/upload-file/models/parsed-acdb.js';
import {PARSED_CHUNK_TYPES} from '../../../../../../src/application/file-operations/shared/constants/chunk-types.js';
import type {ActiveControlPortInfo} from '../../../../../../src/application/file-operations/upload-file/services/entity-builders/spf-module-builder.js';
import type {NaturalIdGenerationPort} from '../../../../../../src/application/ports/id-generation/natural-id-generation.port.js';
import {
  createMockLogger,
  createMockIdGenerator,
  createMockForeignKeyMapper,
} from '../../../../../helpers/index.js';

const INTENT_A = 0x080011c9;
const INTENT_B = 0x08001202;

function link(
  peer1InstanceId: number,
  peer1PortId: number,
  peer2InstanceId: number,
  peer2PortId: number,
  intents: number[],
) {
  return {
    peer1InstanceId,
    peer1PortId,
    peer2InstanceId,
    peer2PortId,
    isInterGraph: false,
    heapId: 1,
    intents,
  };
}

describe('EntityBuilderService - control port intents from ACDB links', () => {
  it('passes the union of link intents per port, from SG and SG-pair links', async () => {
    const service = new EntityBuilderService(
      createMockIdGenerator(),
      {
        registerBatch: jest.fn(),
        getNextId: jest.fn(),
      } as unknown as NaturalIdGenerationPort,
      createMockForeignKeyMapper(),
      undefined,
      createMockLogger(),
    );
    const captured: ActiveControlPortInfo[] = [];
    const inner = (
      service as unknown as {
        spfModuleBuilder: {buildSpfModules: (...args: unknown[]) => unknown};
      }
    ).spfModuleBuilder;
    jest
      .spyOn(inner, 'buildSpfModules')
      .mockImplementation(async (...args: unknown[]) => {
        captured.push(args[7] as ActiveControlPortInfo);
        return {entities: [], issues: []};
      });

    const parsedAcdb = new ParsedAcdb();
    parsedAcdb.addChunk(PARSED_CHUNK_TYPES.SUBGRAPH_DATA, {
      getAllModules: () => [{subgraphId: 1, containerId: 2, spfModules: []}],
      getAllModuleProperties: () => [],
      getAllControlLinks: () => [link(10, 1, 20, 2, [INTENT_B])],
      getAllDataLinks: () => [],
    } as never);
    parsedAcdb.addChunk(PARSED_CHUNK_TYPES.SUBGRAPH_PAIR_DATA, {
      subgraphPairs: [{controlLinks: [link(10, 1, 30, 3, [INTENT_A])]}],
      getAllDataLinks: () => [],
    } as never);
    const parsedAwsp = {
      getSpfModuleDefinitions: () => [],
      getTagDefinitions: () => [],
      getConfiguration: () => ({portStrategy: 'INPUT_EVEN_OUTPUT_ODD'}),
      getUiMetadata: () => undefined,
    };

    await service.buildSpfModules(parsedAcdb, 1, parsedAwsp as never);

    const intents = captured[0].linkIntentsPerPort;
    expect([...intents.get(10)!.get(1)!]).toEqual([INTENT_B, INTENT_A]);
    expect([...intents.get(20)!.get(2)!]).toEqual([INTENT_B]);
    expect([...intents.get(30)!.get(3)!]).toEqual([INTENT_A]);
  });
});

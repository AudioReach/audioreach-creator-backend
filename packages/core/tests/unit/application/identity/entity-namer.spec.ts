/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {describe, it, expect, jest} from '@jest/globals';
import {
  EntityNamer,
  type IdentityRead,
} from '../../../../src/application/identity/entity-namer.js';
import {FAILED_ENTITY_REASON} from '../../../../src/application/ports/persistence/batch-read.js';
import type {QueryServices} from '../../../../src/application/ports/persistence/query-services/query-services.js';
import type {EntityRef} from '../../../../src/domain/identity/entity-identity.js';
import type {Logger} from '../../../../src/shared/types/logger.interface.js';

const FILE_ID = 42;

function subgraph(systemId: number, name?: string): EntityRef<'Subgraph'> {
  return name === undefined
    ? {entityType: 'Subgraph', systemId}
    : {entityType: 'Subgraph', systemId, identity: {name, naturalId: systemId}};
}

/** A subgraph read that finds the given subgraphs by systemId. */
function subgraphRead(names: Record<number, string>) {
  return jest.fn<IdentityRead<'Subgraph'>>(async (_fileId, systemIds) => ({
    entityType: 'Subgraph',
    items: systemIds
      .filter(id => names[id] !== undefined)
      .map(id => ({
        entityType: 'Subgraph',
        systemId: id,
        identity: {name: names[id], naturalId: id},
      })),
    failed: systemIds
      .filter(id => names[id] === undefined)
      .map(id => ({systemId: id, reason: FAILED_ENTITY_REASON.NotFound})),
  }));
}

function failingRead() {
  return jest.fn<IdentityRead<'Subgraph'>>(async () => {
    throw new Error('database is locked');
  });
}

function mockLogger(): jest.Mocked<Logger> {
  return {
    logVerbose: jest.fn(),
    logDebug: jest.fn(),
    logInfo: jest.fn(),
    logWarn: jest.fn(),
    logError: jest.fn(),
    logCritical: jest.fn(),
  };
}

describe('EntityNamer', () => {
  describe('names', () => {
    it('names each reference in the order given', async () => {
      const namer = new EntityNamer(
        {Subgraph: subgraphRead({5: 'Mic in', 6: 'Speaker out'})},
        FILE_ID,
      );

      const names = await namer.names([subgraph(6), subgraph(5)]);

      expect(names).toEqual([
        "Subgraph 'Speaker out' (0x00000006)",
        "Subgraph 'Mic in' (0x00000005)",
      ]);
    });

    it('reads each entity type once, without repeating IDs', async () => {
      const read = subgraphRead({5: 'A', 6: 'B'});
      const namer = new EntityNamer({Subgraph: read}, FILE_ID);

      await namer.names([subgraph(5), subgraph(6), subgraph(5)]);

      expect(read).toHaveBeenCalledTimes(1);
      expect(read).toHaveBeenCalledWith(FILE_ID, [5, 6]);
    });

    it('does not read a reference that has an identity', async () => {
      const read = subgraphRead({5: 'Read name'});
      const namer = new EntityNamer({Subgraph: read}, FILE_ID);

      const names = await namer.names([subgraph(5, 'Given name')]);

      expect(read).not.toHaveBeenCalled();
      expect(names).toEqual(["Subgraph 'Given name' (0x00000005)"]);
    });

    it('names a deleted entity by the identity its failed read returns', async () => {
      const read = jest.fn<IdentityRead<'Subgraph'>>(async () => ({
        entityType: 'Subgraph',
        items: [],
        failed: [
          {
            systemId: 6,
            reason: FAILED_ENTITY_REASON.NotFound,
            identity: {name: 'Removed', naturalId: 6},
          },
        ],
      }));
      const namer = new EntityNamer({Subgraph: read}, FILE_ID);

      expect(await namer.name(subgraph(6))).toBe(
        "Subgraph 'Removed' (0x00000006)",
      );
    });

    it('falls back to the systemId for an unknown entity, without a warning', async () => {
      const logger = mockLogger();
      const namer = new EntityNamer(
        {Subgraph: subgraphRead({})},
        FILE_ID,
        logger,
      );

      expect(await namer.name(subgraph(6))).toBe(
        'Subgraph with systemId: 0x00000006',
      );
      expect(logger.logWarn).not.toHaveBeenCalled();
    });

    it('falls back to the systemId for a type without a read', async () => {
      const namer = new EntityNamer({}, FILE_ID);

      expect(await namer.name({entityType: 'SpfModule', systemId: 2})).toBe(
        'Module with systemId: 0x00000002',
      );
    });

    it('does not throw when a read fails; logs one warning', async () => {
      const logger = mockLogger();
      const namer = new EntityNamer(
        {
          Subgraph: failingRead(),
          SpfModule: jest.fn<IdentityRead<'SpfModule'>>(async () => {
            throw new Error('also failed');
          }),
        },
        FILE_ID,
        logger,
      );

      const names = await namer.names([
        subgraph(5),
        {entityType: 'SpfModule', systemId: 2},
      ]);

      expect(names).toEqual([
        'Subgraph with systemId: 0x00000005',
        'Module with systemId: 0x00000002',
      ]);
      expect(logger.logWarn).toHaveBeenCalledTimes(1);
      expect(logger.logWarn).toHaveBeenCalledWith(
        expect.objectContaining({
          eventName: 'entity.name.failed',
          component: 'EntityNamer',
          error: expect.any(Error),
        }),
      );
    });

    it('keeps the names of the reads that succeeded when another fails', async () => {
      const namer = new EntityNamer(
        {
          Subgraph: subgraphRead({5: 'Mic in'}),
          SpfModule: jest.fn<IdentityRead<'SpfModule'>>(() => {
            throw new Error('thrown at once');
          }),
        },
        FILE_ID,
      );

      const names = await namer.names([
        subgraph(5),
        {entityType: 'SpfModule', systemId: 2},
      ]);

      expect(names).toEqual([
        "Subgraph 'Mic in' (0x00000005)",
        'Module with systemId: 0x00000002',
      ]);
    });

    it('returns an empty list for no references, without reading', async () => {
      const read = subgraphRead({});
      const namer = new EntityNamer({Subgraph: read}, FILE_ID);

      expect(await namer.names([])).toEqual([]);
      expect(read).not.toHaveBeenCalled();
    });
  });

  describe('resolve', () => {
    it('returns the references with their display names', async () => {
      const namer = new EntityNamer(
        {Subgraph: subgraphRead({6: 'Speaker out'})},
        FILE_ID,
      );

      expect(await namer.resolve([subgraph(6)])).toEqual([
        {
          entityType: 'Subgraph',
          systemId: 6,
          displayName: "Subgraph 'Speaker out' (0x00000006)",
        },
      ]);
    });

    it('throws when a read fails, and logs nothing', async () => {
      const logger = mockLogger();
      const namer = new EntityNamer({Subgraph: failingRead()}, FILE_ID, logger);

      await expect(namer.resolve([subgraph(5)])).rejects.toThrow(
        'database is locked',
      );
      expect(logger.logWarn).not.toHaveBeenCalled();
    });
  });

  describe('forQueryServices', () => {
    /** Query services whose node service finds one module and one subsystem. */
    function nodeQueryServices() {
      const findSpfModuleIdentities = jest.fn<
        QueryServices['nodeQueryService']['findSpfModuleIdentities']
      >(async () => ({
        entityType: 'SpfModule',
        items: [
          {
            entityType: 'SpfModule',
            systemId: 0x2a,
            identity: {alias: 'RX MFC', definitionName: 'MFC', naturalId: 1},
          },
        ],
        failed: [],
      }));
      const findSubsystemIdentities = jest.fn<
        QueryServices['nodeQueryService']['findSubsystemIdentities']
      >(async () => ({
        entityType: 'Subsystem',
        items: [
          {
            entityType: 'Subsystem',
            systemId: 0x2b,
            identity: {name: 'boundary', naturalId: 0xf0100001},
          },
        ],
        failed: [],
      }));
      const qs = {
        nodeQueryService: {findSpfModuleIdentities, findSubsystemIdentities},
      } as unknown as QueryServices;
      return {qs, findSpfModuleIdentities, findSubsystemIdentities};
    }

    it('reads modules and subsystems through nodeQueryService', async () => {
      const {qs, findSpfModuleIdentities, findSubsystemIdentities} =
        nodeQueryServices();

      await EntityNamer.forQueryServices(qs, FILE_ID).names([
        {entityType: 'SpfModule', systemId: 0x2a},
        {entityType: 'Subsystem', systemId: 0x2b},
      ]);

      expect(findSpfModuleIdentities).toHaveBeenCalledWith(FILE_ID, [0x2a]);
      expect(findSubsystemIdentities).toHaveBeenCalledWith(FILE_ID, [0x2b]);
    });

    it('names a module and a subsystem by their read identities', async () => {
      const {qs} = nodeQueryServices();

      const names = await EntityNamer.forQueryServices(qs, FILE_ID).names([
        {entityType: 'SpfModule', systemId: 0x2a},
        {entityType: 'Subsystem', systemId: 0x2b},
      ]);

      expect(names).toEqual([
        "Module 'RX MFC' (0x00000001)",
        "Subsystem 'boundary' (0xF0100001)",
      ]);
    });
  });
});

/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */
import {describe, it, expect, jest} from '@jest/globals';
import {buildSubgraphWithDefaults} from '../../../../../src/application/usecase-designer/subgraph/build-subgraph-with-defaults.js';
import {SUB_GRAPH_DRIVER_PROP_ID_SG_PROP} from '../../../../../src/domain/entities/definitions/subgraph/subgraph-ids.js';
import type {SubgraphPropertyDefinitionRecord} from '../../../../../src/application/ports/persistence/repositories/property-definitions/property-definitions.repository.js';

const VALID_DEF: SubgraphPropertyDefinitionRecord = {
  systemId: 10,
  elementsStructure: JSON.stringify([
    {
      elementType: 'ConfigElement',
      name: 'v',
      dataType: 'UInt32',
      defaultValue: '5',
    },
  ]),
};

const BAD_DEF: SubgraphPropertyDefinitionRecord = {
  systemId: 11,
  elementsStructure: 'not-json',
};

describe('buildSubgraphWithDefaults', () => {
  it('sets a non-null Uint8Array payload for a valid elementsStructure', () => {
    const sg = buildSubgraphWithDefaults(
      {
        systemId: 1,
        subgraphNaturalId: 100,
        name: 'test',
        fileSystemId: 7,
        procDomainNaturalId: 2,
      },
      [VALID_DEF],
    );
    const prop = sg.properties[0];
    expect(prop).toBeDefined();
    expect(prop.getPayloadCopy()).not.toBeNull();
  });

  it('throws when elementsStructure is malformed', () => {
    expect(() =>
      buildSubgraphWithDefaults(
        {
          systemId: 2,
          subgraphNaturalId: 101,
          name: 'bad',
          fileSystemId: 7,
          procDomainNaturalId: 2,
        },
        [BAD_DEF],
      ),
    ).toThrow(/Failed to serialize default data/);
  });

  it('succeeds and clamps defaultValue below min, logging a warning', () => {
    const defWithBadDefault: SubgraphPropertyDefinitionRecord = {
      systemId: 5913968643,
      elementsStructure: JSON.stringify([
        {
          elementType: 'ConfigElement',
          name: 'Perf_Mode',
          dataType: 'UInt32',
          defaultValue: '0',
          min: '0x00000001',
          max: '0x00000002',
        },
      ]),
    };
    const logWarnSpy = jest.fn();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const logger = {logWarn: logWarnSpy} as any;

    const sg = buildSubgraphWithDefaults(
      {
        systemId: 3,
        subgraphNaturalId: 102,
        name: 'clamped',
        fileSystemId: 7,
        procDomainNaturalId: 2,
      },
      [defWithBadDefault],
      logger,
    );

    expect(sg.properties[0]).toBeDefined();
    expect(sg.properties[0].getPayloadCopy()).not.toBeNull();
    expect(logWarnSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        description: expect.stringContaining('clamped to 1'),
      }),
    );
  });
  describe('SG_Prop driver property', () => {
    const SG_PROP_DEF = {
      systemId: 20,
      naturalId: SUB_GRAPH_DRIVER_PROP_ID_SG_PROP,
      elementsStructure: JSON.stringify([
        {
          elementType: 'ConfigElement',
          name: 'Routingid',
          dataType: 'UInt32',
          defaultValue: '2',
          min: '0x00000000',
          max: '0x00000000',
          rangeList: [
            {name: 'MDSP', value: '1'},
            {name: 'ADSP', value: '2'},
            {name: 'SDSP', value: '4'},
            {name: 'CDSP', value: '5'},
          ],
        },
        {
          elementType: 'ConfigElement',
          name: 'Other',
          dataType: 'UInt32',
          defaultValue: '7',
        },
      ]),
    } as unknown as SubgraphPropertyDefinitionRecord;

    const routingIdOf = (procDomainNaturalId: number) => {
      const sg = buildSubgraphWithDefaults(
        {
          systemId: 4,
          subgraphNaturalId: 103,
          name: 'sg',
          fileSystemId: 7,
          procDomainNaturalId,
        },
        [SG_PROP_DEF],
      );
      const payload = sg.properties[0].getPayloadCopy();
      const view = new DataView(payload.buffer, payload.byteOffset);
      return {
        routingId: view.getUint32(0, true),
        other: view.getUint32(4, true),
      };
    };

    it('writes the processor natural ID into Routingid', () => {
      expect(routingIdOf(1).routingId).toBe(1);
      expect(routingIdOf(5).routingId).toBe(5);
    });

    it('keeps the remaining SG_Prop elements at their defaults', () => {
      expect(routingIdOf(1).other).toBe(7);
    });
  });
});

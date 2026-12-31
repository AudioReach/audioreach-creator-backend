/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {describe, it, expect} from '@jest/globals';
import {ControlLinksProperty} from '../../../../../../../src/application/file-operations/shared/acdb-chunks/spf-properties/control-links-property.js';
import {SubgraphPairDataChunkSerializer} from '../../../../../../../src/application/file-operations/download-file/services/chunk-serializers/subgraph-pair-data-chunk-serializer.js';
import {duplicateControlLinkPropertyIssues} from '../../../../../../../src/application/file-operations/upload-file/services/control-link-duplicate-property-issues.js';
import {
  MODULE_PROP_ID_CTRL_HEAP_ID,
  MODULE_PROP_ID_CTRL_LINK_INTENTS,
} from '../../../../../../../src/domain/entities/definitions/spf-ids.js';
import {IssueSeverity} from '../../../../../../../src/shared/issues/index.js';
import {ENTITY_TYPE} from '../../../../../../../src/shared/entity-type.js';

const u32 = (v: number): number[] => {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, v, true);
  return [...b];
};

const heap = (heapId: number): number[] => [
  ...u32(MODULE_PROP_ID_CTRL_HEAP_ID),
  ...u32(4),
  ...u32(heapId),
];

const intents = (ids: number[]): number[] => [
  ...u32(MODULE_PROP_ID_CTRL_LINK_INTENTS),
  ...u32(4 * (1 + ids.length)),
  ...u32(ids.length),
  ...ids.flatMap(u32),
];

/** One control link 0x10:1 <-> 0x20:2 with the given property TLVs. */
function payloadWith(...props: number[][]): Uint8Array {
  return new Uint8Array([
    ...u32(1), // link count
    ...u32(0x10),
    ...u32(1),
    ...u32(0x20),
    ...u32(2),
    ...u32(props.length),
    ...props.flat(),
  ]);
}

describe('ControlLinksProperty', () => {
  it('parses heap and intents with no duplicates', () => {
    const parsed = ControlLinksProperty.fromPayload(
      payloadWith(heap(3), intents([7, 8])),
    );

    expect(parsed.controlLinks).toHaveLength(1);
    expect(parsed.controlLinks[0]).toMatchObject({heapId: 3, intents: [7, 8]});
    expect(parsed.duplicateProperties).toEqual([]);
  });

  it('keeps the last occurrence of a duplicate property and records the duplicate', () => {
    const parsed = ControlLinksProperty.fromPayload(
      payloadWith(heap(3), intents([]), heap(5)),
    );

    expect(parsed.controlLinks[0]?.heapId).toBe(5);
    expect(parsed.duplicateProperties).toHaveLength(1);
    expect(parsed.duplicateProperties[0]).toMatchObject({
      link: {
        peer1InstanceId: 0x10,
        peer1PortId: 1,
        peer2InstanceId: 0x20,
        peer2PortId: 2,
      },
      propertyId: MODULE_PROP_ID_CTRL_HEAP_ID,
    });
    expect(parsed.duplicateProperties[0]?.link).toBe(parsed.controlLinks[0]);
  });

  it('records each extra occurrence', () => {
    const parsed = ControlLinksProperty.fromPayload(
      payloadWith(heap(1), heap(2), heap(3), intents([])),
    );

    expect(parsed.duplicateProperties).toHaveLength(2);
  });

  it('accepts an intents property with count 0', () => {
    const parsed = ControlLinksProperty.fromPayload(
      payloadWith(heap(3), intents([])),
    );

    expect(parsed.controlLinks[0]?.intents).toEqual([]);
  });

  it('fails when the intents property is missing', () => {
    expect(() =>
      ControlLinksProperty.fromPayload(payloadWith(heap(3))),
    ).toThrow(
      /Control link 0x10:1 <-> 0x20:2: Control link has no intents property/,
    );
  });

  it('fails when the heap property is missing', () => {
    expect(() =>
      ControlLinksProperty.fromPayload(payloadWith(intents([1]))),
    ).toThrow(/no heap property/);
  });
});

describe('SubgraphPairDataChunkSerializer control link round trip', () => {
  const serialize = (intentIds: number[]): Uint8Array => {
    const link = (
      new SubgraphPairDataChunkSerializer() as any
    ).serializeSingleControlLink({
      peer1InstanceId: 0x10,
      peer1PortId: 1,
      peer2InstanceId: 0x20,
      peer2PortId: 2,
      isInterGraph: false,
      heapId: 4,
      intents: intentIds,
    }) as Uint8Array;
    return new Uint8Array([...u32(1), ...link]);
  };

  it('fails for a link with no intents', () => {
    expect(() => serialize([])).toThrow(
      'SG pair control link 0x00000010:1 <-> 0x00000020:2 has no intents',
    );
  });

  it('round-trips intents', () => {
    const parsed = ControlLinksProperty.fromPayload(serialize([9, 10]));

    expect(parsed.controlLinks[0]?.intents).toEqual([9, 10]);
  });
});

describe('duplicateControlLinkPropertyIssues', () => {
  it('reports one WARNING per duplicate, naming the link and property', () => {
    const issues = duplicateControlLinkPropertyIssues('Subgraph 0xB0000001', [
      {
        link: {
          peer1InstanceId: 0x10,
          peer1PortId: 1,
          peer2InstanceId: 0x20,
          peer2PortId: 2,
          isInterGraph: false,
          heapId: 5,
          intents: [],
        },
        propertyId: MODULE_PROP_ID_CTRL_HEAP_ID,
      },
    ]);

    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({
      code: 'ARC-INSERT-CTLLINK-003',
      severity: IssueSeverity.Warning,
      defaultSeverity: IssueSeverity.Warning,
      impactedEntity: {entityType: ENTITY_TYPE.ControlLink, systemId: 0x10},
    });
    expect(issues[0]?.message).toBe(
      'Duplicate Control Link Property Not Kept: Subgraph 0xB0000001: control ' +
        'link 0x00000010:1 <-> 0x00000020:2 has duplicate property 0x0800136F; only ' +
        'the last occurrence is kept',
    );
  });

  it('returns nothing without duplicates', () => {
    expect(duplicateControlLinkPropertyIssues('Subgraph 0x1', [])).toEqual([]);
  });
});

/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */
import {describe, it, expect} from '@jest/globals';
import {serializeDefaultParameterData} from '../../../../../src/application/usecase-designer/shared/serialize-elements.js';
import {parseParameterData} from '../../../../../src/application/usecase-designer/shared/parse-elements.js';

const UINT32_DEF = {
  systemId: 1,
  elementsStructure: JSON.stringify([
    {
      elementType: 'ConfigElement',
      name: 'val',
      dataType: 'UInt32',
      defaultValue: '42',
    },
  ]),
};

const UINT32_DEF_NO_DEFAULT = {
  systemId: 2,
  elementsStructure: JSON.stringify([
    {elementType: 'ConfigElement', name: 'val', dataType: 'UInt32'},
  ]),
};

const STRUCT_DEF = {
  systemId: 3,
  elementsStructure: JSON.stringify([
    {
      elementType: 'Struct',
      name: 's',
      structureType: 'MyStruct',
      elements: [
        {
          elementType: 'ConfigElement',
          name: 'a',
          dataType: 'UInt16',
          defaultValue: '7',
        },
      ],
    },
  ]),
};

const ARRAY_DEF = {
  systemId: 4,
  elementsStructure: JSON.stringify([
    {
      elementType: 'ElementArray',
      name: 'arr',
      arrayLength: 3,
      template: {
        elementType: 'ConfigElement',
        name: 'item',
        dataType: 'UInt8',
        defaultValue: '1',
      },
    },
  ]),
};

const FORMULA_ARRAY_DEF = {
  systemId: 5,
  elementsStructure: JSON.stringify([
    {
      elementType: 'ConfigElement',
      name: 'count',
      dataType: 'UInt8',
      defaultValue: '3',
    },
    {
      elementType: 'ElementArray',
      name: 'arr',
      arrayLength: 0,
      arrayLenFormulaStr: 'count',
      template: {
        elementType: 'ConfigElement',
        name: 'item',
        dataType: 'UInt8',
        defaultValue: '1',
      },
    },
  ]),
};

const BAD_DEF = {systemId: 6, elementsStructure: 'not-json'};

function scenarioDef(defaultValue: string, withRangeList: boolean) {
  return {
    systemId: 7,
    elementsStructure: JSON.stringify([
      {
        elementType: 'ConfigElement',
        name: 'Scenario',
        dataType: 'UInt32',
        defaultValue,
        min: '0x00000001',
        max: '0x00000003',
        ...(withRangeList && {
          rangeList: [
            {name: 'Dont_Care', value: '0xFFFFFFFF'},
            {name: 'AudioPlayback', value: '0x1'},
            {name: 'AudioRecord', value: '0x2'},
            {name: 'VoiceCall', value: '0x3'},
          ],
        }),
      },
    ]),
  };
}

/** MFC-style: int16 num_channels (-1 = native) drives channel_type[num_channels]. */
function nativeChannelsDef(
  arrayType: 'ElementArray' | 'StructArray',
  numChannelsDefault = '-1',
) {
  const template =
    arrayType === 'ElementArray'
      ? {
          elementType: 'ConfigElement',
          name: 'channel_type',
          dataType: 'UInt16',
          defaultValue: '1',
        }
      : {
          elementType: 'Struct',
          name: 'ch',
          structureType: 'Ch',
          elements: [
            {
              elementType: 'ConfigElement',
              name: 'channel_type',
              dataType: 'UInt16',
              defaultValue: '1',
            },
          ],
        };
  return {
    systemId: 10,
    elementsStructure: JSON.stringify([
      {
        elementType: 'ConfigElement',
        name: 'num_channels',
        dataType: 'Int16',
        defaultValue: numChannelsDefault,
      },
      {
        elementType: arrayType,
        name: 'channel_type',
        arrayLength: 8,
        arrayLenFormulaStr: 'num_channels',
        template,
      },
    ]),
  };
}

describe('serializeDefaultParameterData', () => {
  it('serializes a single UInt32 ConfigElement using its defaultValue', () => {
    const result = serializeDefaultParameterData(UINT32_DEF);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    // 42 as UInt32 LE = [0x2A, 0x00, 0x00, 0x00], aligned to 8 bytes
    expect(result.value[0]).toBe(0x2a);
    expect(result.value[1]).toBe(0x00);
  });

  it('returns ok:false when defaultValue is absent', () => {
    const result = serializeDefaultParameterData(UINT32_DEF_NO_DEFAULT);
    expect(result).toEqual({
      ok: false,
      error: 'Missing defaultValue for element "val"',
    });
  });

  it('recurses into Struct children', () => {
    const result = serializeDefaultParameterData(STRUCT_DEF);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    // UInt16 value 7 = [0x07, 0x00]
    expect(result.value[0]).toBe(0x07);
  });

  it('repeats the template for each array slot', () => {
    const result = serializeDefaultParameterData(ARRAY_DEF);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    // 3 UInt8 bytes each = 1
    expect(result.value[0]).toBe(1);
    expect(result.value[1]).toBe(1);
    expect(result.value[2]).toBe(1);
  });

  it('uses preceding config defaults to resolve formula-sized arrays', () => {
    const result = serializeDefaultParameterData(FORMULA_ARRAY_DEF);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect([...result.value.slice(0, 4)]).toEqual([3, 1, 1, 1]);
  });

  it('keeps a rangeList default that lies outside [min, max] (Dont_Care)', () => {
    const result = serializeDefaultParameterData(
      scenarioDef('4294967295', true),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect([...result.value.slice(0, 4)]).toEqual([0xff, 0xff, 0xff, 0xff]);
    expect(result.warnings).toEqual([]);
  });

  it('still clamps to max when no rangeList is present', () => {
    const result = serializeDefaultParameterData(
      scenarioDef('4294967295', false),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect([...result.value.slice(0, 4)]).toEqual([3, 0, 0, 0]);
    expect(result.warnings).toHaveLength(1);
  });

  it('falls back to clamping when default is not in rangeList (above max)', () => {
    const result = serializeDefaultParameterData(scenarioDef('5', true));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect([...result.value.slice(0, 4)]).toEqual([3, 0, 0, 0]);
    expect(result.warnings).toHaveLength(1);
  });

  it('falls back to clamping when default is not in rangeList (below min)', () => {
    const result = serializeDefaultParameterData(scenarioDef('0', true));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect([...result.value.slice(0, 4)]).toEqual([1, 0, 0, 0]);
    expect(result.warnings).toHaveLength(1);
  });

  it.each(['ElementArray', 'StructArray'] as const)(
    'keeps num_channels = -1 (0xFFFF) and emits an empty %s',
    arrayType => {
      const def = nativeChannelsDef(arrayType);
      const result = serializeDefaultParameterData(def);
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect([...result.value.slice(0, 2)]).toEqual([0xff, 0xff]);
      // Only the int16 header; array not expanded to arrayLength (8).
      expect(result.value.slice(2).every(b => b === 0)).toBe(true);
      expect(result.value.length).toBeLessThanOrEqual(8);

      const parsed = parseParameterData(result.value, def.elementsStructure);
      expect(parsed[0]).toMatchObject({name: 'num_channels', value: '-1'});
      expect(parsed[1]).toMatchObject({name: 'channel_type', value: []});
    },
  );

  it('does not expand to arrayLength when the formula evaluates to 0', () => {
    const result = serializeDefaultParameterData(
      nativeChannelsDef('ElementArray', '0'),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.length).toBeLessThanOrEqual(8);
  });

  it('returns ok:false for malformed elementsStructure', () => {
    const result = serializeDefaultParameterData(BAD_DEF);
    expect(result.ok).toBe(false);
  });
});

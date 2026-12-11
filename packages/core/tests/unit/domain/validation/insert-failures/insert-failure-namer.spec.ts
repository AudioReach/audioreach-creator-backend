/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {describe, expect, it} from '@jest/globals';
import {
  InsertFailureNamer,
  containerRow,
  namedRow,
  paramsRow,
} from '../../../../../src/domain/validation/insert-failures/insert-failure-namer.js';
import {ENTITY_TYPE} from '../../../../../src/shared/entity-type.js';

const DEFINITION = {systemId: 0x70, name: 'DEC', naturalId: 0x7001};
const MODULE = {
  systemId: 0x50,
  naturalId: 0x4001,
  alias: 'Decoder',
  definitionSystemId: 0x70,
  dataPorts: [{systemId: 0x51, naturalId: 1, name: 'out'}],
  controlPorts: [{systemId: 0x52, naturalId: 0x20}],
};
const SUBSYSTEM = {
  systemId: 0x60,
  naturalId: 2,
  name: 'ADSP',
  dataPorts: [{systemId: 0x61, naturalId: 2, name: null}],
  controlPorts: [{systemId: 0x62, naturalId: 0x10, name: 'ctl'}],
};
const MODULE_REF = {
  entityType: 'SpfModule',
  systemId: 0x50,
  identity: {alias: 'Decoder', definitionName: 'DEC', naturalId: 0x4001},
};
const SUBSYSTEM_REF = {
  entityType: 'Subsystem',
  systemId: 0x60,
  identity: {name: 'ADSP', naturalId: 2},
};

function namerWithNodes(): InsertFailureNamer {
  const namer = new InsertFailureNamer();
  namer.addModuleDefinitions([DEFINITION]);
  namer.addSpfModules([MODULE]);
  namer.addSubsystems([SUBSYSTEM]);
  return namer;
}

describe('insert failure naming', () => {
  it('names a row whose identity is its name and natural ID by a reference', () => {
    const subgraph = {systemId: 9, name: 'Playback', naturalId: 1};
    expect(namedRow(ENTITY_TYPE.Subgraph, subgraph)).toEqual({
      impactedEntity: {
        entityType: 'Subgraph',
        systemId: 9,
        identity: {name: 'Playback', naturalId: 1},
      },
    });
  });

  it('names a row without an identity type by its name and natural ID', () => {
    const processor = {systemId: 3, name: 'ADSP', naturalId: 2};
    expect(paramsRow(processor)).toEqual({name: 'ADSP', naturalId: 2});
  });

  it('leaves out a natural ID the row does not have', () => {
    const containerType = {systemId: 4, name: 'GEN_CNTR'};
    expect(paramsRow(containerType)).toEqual({name: 'GEN_CNTR'});
  });

  it('names a container by its natural ID', () => {
    const container = {systemId: 1, naturalId: 0x3e8};
    expect(containerRow(container)).toEqual({
      impactedEntity: {
        entityType: 'Container',
        systemId: 1,
        identity: {naturalId: 0x3e8},
      },
    });
  });

  it('names a module by its alias, its definition name and its natural ID', () => {
    expect(namerWithNodes().spfModule(MODULE)).toEqual({
      impactedEntity: MODULE_REF,
    });
  });

  it('gives a module no identity when its definition is unknown', () => {
    expect(new InsertFailureNamer().spfModule(MODULE)).toEqual({
      impactedEntity: {entityType: 'SpfModule', systemId: 0x50},
    });
  });

  it('names a driver module by its definition', () => {
    const namer = new InsertFailureNamer();
    namer.addModuleDefinitions([
      {systemId: 0x80, name: 'I2S', naturalId: 0x10},
    ]);
    expect(namer.driverModule({definitionSystemId: 0x80})).toEqual({
      name: 'I2S',
      naturalId: 0x10,
    });
    expect(namer.driverModule({definitionSystemId: 0x81})).toEqual({});
  });

  it('names a data link by the module and subsystem ports it connects', () => {
    const link = {
      systemId: 0x90,
      sourcePortSystemId: 0x51,
      destinationPortSystemId: 0x61,
    };
    expect(namerWithNodes().dataLink(link)).toEqual({
      impactedEntity: {
        entityType: 'DataLink',
        systemId: 0x90,
        identity: {
          source: {node: MODULE_REF, port: {name: 'out', naturalId: 1}},
          destination: {node: SUBSYSTEM_REF, port: {name: null, naturalId: 2}},
        },
      },
    });
  });

  it('gives a data link no identity when one of its ports is unknown', () => {
    const link = {
      systemId: 0x90,
      sourcePortSystemId: 0x51,
      destinationPortSystemId: 0x99,
    };
    expect(namerWithNodes().dataLink(link)).toEqual({
      impactedEntity: {entityType: 'DataLink', systemId: 0x90},
    });
  });

  it('names a control link by its two ports', () => {
    const link = {
      systemId: 0x91,
      nodeAPortSystemId: 0x52,
      nodeBPortSystemId: 0x62,
    };
    expect(namerWithNodes().controlLink(link)).toEqual({
      impactedEntity: {
        entityType: 'ControlLink',
        systemId: 0x91,
        identity: {
          endpoints: [
            {node: MODULE_REF, port: {name: null, naturalId: 0x20}},
            {node: SUBSYSTEM_REF, port: {name: 'ctl', naturalId: 0x10}},
          ],
        },
      },
    });
  });

  it('names a use case by its alias and its GKV', () => {
    const namer = new InsertFailureNamer();
    namer.addKeyDefinitions([
      {
        systemId: 0xa0,
        name: 'Direction',
        naturalId: 0xa,
        values: [{systemId: 0xa1, name: 'Rx', naturalId: 0}],
      },
    ]);
    const usecase = {
      systemId: 0xb0,
      alias: 'Playback',
      keyVector: {valueSystemIds: [0xa1]},
    };
    expect(namer.useCase(usecase)).toEqual({
      impactedEntity: {
        entityType: 'UseCase',
        systemId: 0xb0,
        identity: {
          alias: 'Playback',
          gkv: [
            {
              key: {name: 'Direction', naturalId: 0xa},
              value: {name: 'Rx', naturalId: 0},
            },
          ],
        },
      },
    });
  });

  it('gives a use case no identity when one of its values is unknown', () => {
    const usecase = {systemId: 0xb0, keyVector: {valueSystemIds: [0xa1]}};
    expect(new InsertFailureNamer().useCase(usecase)).toEqual({
      impactedEntity: {entityType: 'UseCase', systemId: 0xb0},
    });
  });
});

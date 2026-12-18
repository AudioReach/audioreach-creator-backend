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
import {INSERT_FAILURE_PART} from '../../../../../src/domain/validation/insert-failures/insert-failure-reason.js';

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

const DATA_PORT_REF = {
  entityType: 'DataPort',
  systemId: 0x51,
  identity: {node: MODULE_REF, port: {name: 'out', naturalId: 1}},
};
const SUBSYSTEM_DATA_PORT_REF = {
  entityType: 'DataPort',
  systemId: 0x61,
  identity: {node: SUBSYSTEM_REF, port: {name: null, naturalId: 2}},
};
const DATA_LINK = {
  systemId: 0x90,
  sourcePortSystemId: 0x51,
  destinationPortSystemId: 0x61,
};
const CONTROL_LINK = {
  systemId: 0x91,
  nodeAPortSystemId: 0x52,
  nodeBPortSystemId: 0x62,
};

describe('insert failure naming', () => {
  it('names a row whose identity is its name and natural ID by a reference and its file values', () => {
    const subgraph = {systemId: 9, name: 'Playback', naturalId: 1};
    expect(namedRow(ENTITY_TYPE.Subgraph, subgraph)).toEqual({
      reference: {
        entityType: 'Subgraph',
        systemId: 9,
        identity: {name: 'Playback', naturalId: 1},
      },
      name: 'Playback',
      naturalId: 1,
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
      reference: {
        entityType: 'Container',
        systemId: 1,
        identity: {naturalId: 0x3e8},
      },
      naturalId: 0x3e8,
    });
  });

  it('names a module by its alias, its definition name and its natural ID', () => {
    expect(namerWithNodes().spfModule(MODULE)).toEqual({
      reference: MODULE_REF,
      name: 'Decoder',
      naturalId: 0x4001,
    });
  });

  it("names a module without an alias by its definition's name", () => {
    const {alias: _alias, ...withoutAlias} = MODULE;
    expect(namerWithNodes().spfModule(withoutAlias)).toMatchObject({
      name: 'DEC',
      naturalId: 0x4001,
    });
  });

  it('gives a module no identity and no name when its definition is unknown', () => {
    const {alias: _alias, ...withoutAlias} = MODULE;
    expect(new InsertFailureNamer().spfModule(withoutAlias)).toEqual({
      reference: {entityType: 'SpfModule', systemId: 0x50},
      naturalId: 0x4001,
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

  it('names a data link by the stored ports it connects', () => {
    expect(namerWithNodes().dataLink(DATA_LINK)).toEqual({
      reference: {
        entityType: 'DataLink',
        systemId: 0x90,
        identity: {
          source: DATA_PORT_REF.identity,
          destination: SUBSYSTEM_DATA_PORT_REF.identity,
        },
      },
      source: {port: DATA_PORT_REF},
      destination: {port: SUBSYSTEM_DATA_PORT_REF},
    });
  });

  it('leaves an end it does not know empty, and gives the link no identity', () => {
    const link = {...DATA_LINK, destinationPortSystemId: 0x99};
    expect(namerWithNodes().dataLink(link)).toEqual({
      reference: {entityType: 'DataLink', systemId: 0x90},
      source: {port: DATA_PORT_REF},
      destination: {},
    });
  });

  it('names the ends on a refused module by their file IDs', () => {
    const namer = namerWithNodes();
    namer.addRefusedNodes([
      {systemId: 0x50, parentSaved: false, failures: [{}]},
    ]);
    expect(namer.dataLink(DATA_LINK)).toMatchObject({
      source: {instanceId: 0x4001, portId: 1},
      destination: {port: SUBSYSTEM_DATA_PORT_REF},
    });
    expect(namer.controlLink(CONTROL_LINK)).toMatchObject({
      peer1: {instanceId: 0x4001, portId: 0x20},
    });
  });

  it('names only the ports of the refused port kind by their file IDs on a stored module', () => {
    const namer = namerWithNodes();
    namer.addRefusedNodes([
      {
        systemId: 0x50,
        parentSaved: true,
        failures: [{part: INSERT_FAILURE_PART.DATA_PORT}],
      },
    ]);
    expect(namer.dataLink(DATA_LINK).source).toEqual({
      instanceId: 0x4001,
      portId: 1,
    });
    expect(namer.controlLink(CONTROL_LINK).peer1).toEqual({
      port: {
        entityType: 'ControlPort',
        systemId: 0x52,
        identity: {node: MODULE_REF, port: {name: null, naturalId: 0x20}},
      },
    });
  });

  it('keeps the ends of a stored module confirmed when only other child rows were refused', () => {
    const namer = namerWithNodes();
    namer.addRefusedNodes([
      {
        systemId: 0x50,
        parentSaved: true,
        failures: [{part: INSERT_FAILURE_PART.CKV}],
      },
    ]);
    expect(namer.dataLink(DATA_LINK).source).toEqual({port: DATA_PORT_REF});
  });

  it('names a control link by its two ports', () => {
    expect(namerWithNodes().controlLink(CONTROL_LINK)).toEqual({
      reference: {
        entityType: 'ControlLink',
        systemId: 0x91,
        identity: {
          endpoints: [
            {node: MODULE_REF, port: {name: null, naturalId: 0x20}},
            {node: SUBSYSTEM_REF, port: {name: 'ctl', naturalId: 0x10}},
          ],
        },
      },
      peer1: {
        port: {
          entityType: 'ControlPort',
          systemId: 0x52,
          identity: {node: MODULE_REF, port: {name: null, naturalId: 0x20}},
        },
      },
      peer2: {
        port: {
          entityType: 'ControlPort',
          systemId: 0x62,
          identity: {node: SUBSYSTEM_REF, port: {name: 'ctl', naturalId: 0x10}},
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
      reference: {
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
      name: 'Playback',
    });
  });

  it('gives a use case no identity and no name when it has no alias and a value is unknown', () => {
    const usecase = {systemId: 0xb0, keyVector: {valueSystemIds: [0xa1]}};
    expect(new InsertFailureNamer().useCase(usecase)).toEqual({
      reference: {entityType: 'UseCase', systemId: 0xb0},
    });
  });
});

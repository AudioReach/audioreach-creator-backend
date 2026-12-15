/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {describe, expect, it} from '@jest/globals';
import {FIX_COMMAND_TYPE} from '../../../../../src/domain/validation/fix-command-types.js';
import type {EntityRef} from '../../../../../src/domain/identity/entity-identity.js';
import {
  CONTROL_LINK_ENDPOINT_PART,
  DATA_LINK_ENDPOINT_PART,
  newControlLinkEndpointNotFoundIssue,
  newDataLinkEndpointNotFoundIssue,
  newModuleDefinitionNotFoundIssue,
} from '../../../../../src/domain/validation/upload/upload-build-issue.factory.js';
import {ISSUE_CODE} from '../../../../../src/shared/issues/operational-codes.js';
import {
  IssueCategory,
  IssueSeverity,
} from '../../../../../src/shared/issues/severity.js';

// Upload issue facts for entities that cannot be found: no impactedEntity, what was not
// found is named by the file's IDs in params, what was found is a reference
// in relatedEntities, and one RESOLVE fix carries the key.

describe('newModuleDefinitionNotFoundIssue', () => {
  const fact = newModuleDefinitionNotFoundIssue(
    {instanceId: 0x1001, moduleId: 0x7001000},
    0x1,
  );

  it('is a blocking error with no impacted entity', () => {
    expect(fact.code).toBe(ISSUE_CODE.MOD_DEFINITION_NOT_FOUND);
    expect(fact.severity).toBe(IssueSeverity.Error);
    expect(fact.category).toBe(IssueCategory.Blocking);
    expect(fact.impactedEntity).toBeUndefined();
  });

  it('names the module instance by its file IDs and keys it by its instance ID', () => {
    expect(fact.params).toEqual({
      instanceId: 0x1001,
      moduleId: 0x7001000,
      processorId: 0x1,
      uploadIssueKey: `${ISSUE_CODE.MOD_DEFINITION_NOT_FOUND}:0x00001001`,
    });
  });

  it('offers one resolve fix that carries the same key', () => {
    expect(fact.fixOptions).toEqual([
      {
        id: 'resolve-upload-issue',
        kind: 'RESOLVE',
        commandType: FIX_COMMAND_TYPE.ResolveUploadIssue,
        commandPayload: {
          uploadIssueKey: `${ISSUE_CODE.MOD_DEFINITION_NOT_FOUND}:0x00001001`,
        },
        requiredClientInputs: [],
      },
    ]);
  });
});

describe('newDataLinkEndpointNotFoundIssue', () => {
  const fileIds = {
    sourceInstanceId: 0x1001,
    sourcePortId: 0x2,
    destinationInstanceId: 0x1002,
    destinationPortId: 0x1,
  };
  const sourceModule: EntityRef<'SpfModule'> = {
    entityType: 'SpfModule',
    systemId: 0x5001,
    identity: {alias: 'Mixer', definitionName: 'MFC', naturalId: 0x1001},
  };
  const sourcePort: EntityRef<'DataPort'> = {
    entityType: 'DataPort',
    systemId: 0x6001,
    identity: {node: sourceModule, port: {name: 'out', naturalId: 0x2}},
  };
  const destinationModule: EntityRef<'SpfModule'> = {
    entityType: 'SpfModule',
    systemId: 0x5002,
    identity: {definitionName: 'Gain', naturalId: 0x1002},
  };
  const destinationPort: EntityRef<'DataPort'> = {
    entityType: 'DataPort',
    systemId: 0x6002,
    identity: {node: destinationModule, port: {name: null, naturalId: 0x1}},
  };
  const key = `${ISSUE_CODE.LINK_DATA_ENDPOINT_NOT_FOUND}:0x00001001:0x00000002->0x00001002:0x00000001`;
  const words = (...parts: string[]): string => parts.join(',');

  it('is a blocking error with no impacted entity', () => {
    const fact = newDataLinkEndpointNotFoundIssue(
      fileIds,
      words(DATA_LINK_ENDPOINT_PART.SourceModule),
      {},
    );
    expect(fact.code).toBe(ISSUE_CODE.LINK_DATA_ENDPOINT_NOT_FOUND);
    expect(fact.severity).toBe(IssueSeverity.Error);
    expect(fact.category).toBe(IssueCategory.Blocking);
    expect(fact.impactedEntity).toBeUndefined();
  });

  it('source port found, destination port not found: source named by its port, destination by its module and port ID', () => {
    const fact = newDataLinkEndpointNotFoundIssue(
      fileIds,
      words(DATA_LINK_ENDPOINT_PART.DestinationPort),
      {
        sourceModuleRef: sourceModule,
        sourcePortRef: sourcePort,
        destModuleRef: destinationModule,
      },
    );
    expect(fact.relatedEntities).toEqual({
      sourcePort,
      destinationModule,
    });
    expect(fact.params).toEqual({
      destinationPortId: 0x1,
      missing: 'DESTINATION_PORT',
      uploadIssueKey: key,
    });
  });

  it('source port not found, destination module not found: source named by its module and port ID, destination by its instance ID only', () => {
    const fact = newDataLinkEndpointNotFoundIssue(
      fileIds,
      words(
        DATA_LINK_ENDPOINT_PART.DestinationModule,
        DATA_LINK_ENDPOINT_PART.SourcePort,
      ),
      {sourceModuleRef: sourceModule},
    );
    expect(fact.relatedEntities).toEqual({sourceModule});
    expect(fact.params).toEqual({
      sourcePortId: 0x2,
      destinationInstanceId: 0x1002,
      missing: 'DESTINATION_MODULE,SOURCE_PORT',
      uploadIssueKey: key,
    });
  });

  it('source module not found, destination port found: source named by its instance ID only, destination by its port', () => {
    const fact = newDataLinkEndpointNotFoundIssue(
      fileIds,
      words(DATA_LINK_ENDPOINT_PART.SourceModule),
      {destModuleRef: destinationModule, destPortRef: destinationPort},
    );
    expect(fact.relatedEntities).toEqual({destinationPort});
    expect(fact.params).toEqual({
      sourceInstanceId: 0x1001,
      missing: 'SOURCE_MODULE',
      uploadIssueKey: key,
    });
  });

  it('names an end by its module, not its port, when its subgraph is missing', () => {
    const fact = newDataLinkEndpointNotFoundIssue(
      fileIds,
      words(DATA_LINK_ENDPOINT_PART.SourceSubgraph),
      {
        sourceModuleRef: sourceModule,
        sourcePortRef: sourcePort,
        destModuleRef: destinationModule,
        destPortRef: destinationPort,
      },
    );
    expect(fact.relatedEntities).toEqual({sourceModule, destinationPort});
    expect(fact.params).toEqual({
      sourcePortId: 0x2,
      missing: 'SOURCE_SUBGRAPH',
      uploadIssueKey: key,
    });
  });

  it('offers one resolve fix that carries the same key', () => {
    const fact = newDataLinkEndpointNotFoundIssue(
      fileIds,
      words(DATA_LINK_ENDPOINT_PART.SourceModule),
      {},
    );
    expect(fact.fixOptions).toEqual([
      {
        id: 'resolve-upload-issue',
        kind: 'RESOLVE',
        commandType: FIX_COMMAND_TYPE.ResolveUploadIssue,
        commandPayload: {uploadIssueKey: key},
        requiredClientInputs: [],
      },
    ]);
  });
});

describe('newControlLinkEndpointNotFoundIssue', () => {
  const fileIds = {
    peer1InstanceId: 0x2001,
    peer1PortId: 0x3,
    peer2InstanceId: 0x2002,
    peer2PortId: 0x4,
  };
  const peer1Module: EntityRef<'SpfModule'> = {
    entityType: 'SpfModule',
    systemId: 0x7001,
    identity: {alias: 'Volume', definitionName: 'Gain', naturalId: 0x2001},
  };
  const peer1Port: EntityRef<'ControlPort'> = {
    entityType: 'ControlPort',
    systemId: 0x8001,
    identity: {node: peer1Module, port: {name: 'ctrl_out', naturalId: 0x3}},
  };
  const peer2Module: EntityRef<'SpfModule'> = {
    entityType: 'SpfModule',
    systemId: 0x7002,
    identity: {definitionName: 'Limiter', naturalId: 0x2002},
  };
  const peer2Port: EntityRef<'ControlPort'> = {
    entityType: 'ControlPort',
    systemId: 0x8002,
    identity: {node: peer2Module, port: {name: null, naturalId: 0x4}},
  };
  const key = `${ISSUE_CODE.LINK_CONTROL_ENDPOINT_NOT_FOUND}:0x00002001:0x00000003<->0x00002002:0x00000004`;
  const words = (...parts: string[]): string => parts.join(',');

  it('is a blocking error with no impacted entity', () => {
    const fact = newControlLinkEndpointNotFoundIssue(
      fileIds,
      words(CONTROL_LINK_ENDPOINT_PART.Peer1Module),
      {},
    );
    expect(fact.code).toBe(ISSUE_CODE.LINK_CONTROL_ENDPOINT_NOT_FOUND);
    expect(fact.severity).toBe(IssueSeverity.Error);
    expect(fact.category).toBe(IssueCategory.Blocking);
    expect(fact.impactedEntity).toBeUndefined();
  });

  it('peer 1 port found, peer 2 port not found: peer 1 named by its port, peer 2 by its module and port ID', () => {
    const fact = newControlLinkEndpointNotFoundIssue(
      fileIds,
      words(CONTROL_LINK_ENDPOINT_PART.Peer2Port),
      {
        peer1ModuleRef: peer1Module,
        peer1PortRef: peer1Port,
        peer2ModuleRef: peer2Module,
      },
    );
    expect(fact.relatedEntities).toEqual({peer1Port, peer2Module});
    expect(fact.params).toEqual({
      peer2PortId: 0x4,
      missing: 'PEER2_PORT',
      uploadIssueKey: key,
    });
  });

  it('peer 1 port not found, peer 2 module not found: peer 1 named by its module and port ID, peer 2 by its instance ID only', () => {
    const fact = newControlLinkEndpointNotFoundIssue(
      fileIds,
      words(
        CONTROL_LINK_ENDPOINT_PART.Peer2Module,
        CONTROL_LINK_ENDPOINT_PART.Peer1Port,
      ),
      {peer1ModuleRef: peer1Module},
    );
    expect(fact.relatedEntities).toEqual({peer1Module});
    expect(fact.params).toEqual({
      peer1PortId: 0x3,
      peer2InstanceId: 0x2002,
      missing: 'PEER2_MODULE,PEER1_PORT',
      uploadIssueKey: key,
    });
  });

  it('peer 1 module not found, peer 2 port found: peer 1 named by its instance ID only, peer 2 by its port', () => {
    const fact = newControlLinkEndpointNotFoundIssue(
      fileIds,
      words(CONTROL_LINK_ENDPOINT_PART.Peer1Module),
      {peer2ModuleRef: peer2Module, peer2PortRef: peer2Port},
    );
    expect(fact.relatedEntities).toEqual({peer2Port});
    expect(fact.params).toEqual({
      peer1InstanceId: 0x2001,
      missing: 'PEER1_MODULE',
      uploadIssueKey: key,
    });
  });

  it('names a peer by its module, not its port, when its subgraph is missing', () => {
    const fact = newControlLinkEndpointNotFoundIssue(
      fileIds,
      words(CONTROL_LINK_ENDPOINT_PART.Peer2Subgraph),
      {
        peer1ModuleRef: peer1Module,
        peer1PortRef: peer1Port,
        peer2ModuleRef: peer2Module,
        peer2PortRef: peer2Port,
      },
    );
    expect(fact.relatedEntities).toEqual({peer1Port, peer2Module});
    expect(fact.params).toEqual({
      peer2PortId: 0x4,
      missing: 'PEER2_SUBGRAPH',
      uploadIssueKey: key,
    });
  });

  it('keeps the peers as the file gives them and keys the link order-independently', () => {
    // Peer 1 has the larger instance ID, so the key puts peer 2 first.
    const swapped = {
      peer1InstanceId: 0x2002,
      peer1PortId: 0x4,
      peer2InstanceId: 0x2001,
      peer2PortId: 0x3,
    };
    const fact = newControlLinkEndpointNotFoundIssue(
      swapped,
      words(
        CONTROL_LINK_ENDPOINT_PART.Peer1Module,
        CONTROL_LINK_ENDPOINT_PART.Peer2Module,
      ),
      {},
    );
    expect(fact.relatedEntities).toEqual({});
    expect(fact.params).toEqual({
      peer1InstanceId: 0x2002,
      peer2InstanceId: 0x2001,
      missing: 'PEER1_MODULE,PEER2_MODULE',
      uploadIssueKey: key,
    });
  });

  it('offers one resolve fix that carries the same key', () => {
    const fact = newControlLinkEndpointNotFoundIssue(
      fileIds,
      words(CONTROL_LINK_ENDPOINT_PART.Peer1Module),
      {},
    );
    expect(fact.fixOptions).toEqual([
      {
        id: 'resolve-upload-issue',
        kind: 'RESOLVE',
        commandType: FIX_COMMAND_TYPE.ResolveUploadIssue,
        commandPayload: {uploadIssueKey: key},
        requiredClientInputs: [],
      },
    ]);
  });
});

/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {describe, expect, it} from '@jest/globals';
import {IssueRenderer} from '../../../../src/application/issues/issue-renderer.js';
import type {EntityRef} from '../../../../src/domain/identity/entity-identity.js';
import {
  CONTROL_LINK_ENDPOINT_PART,
  type ControlLinkEndpointRefs,
  DATA_LINK_ENDPOINT_PART,
  type DataLinkEndpointRefs,
  newControlLinkEndpointNotFoundIssue,
  newDataLinkEndpointNotFoundIssue,
  newModuleDefinitionNotFoundIssue,
} from '../../../../src/domain/validation/upload/upload-build-issue.factory.js';

import {ISSUE_CODE} from '../../../../src/shared/issues/operational-codes.js';
// Template tests for the type 1 upload codes (design §5.9.4, §7.1, §9.1,
// §9.3). The facts come from the real factories and are rendered without
// reads, as the upload does.

describe('upload build issue templates', () => {
  describe(ISSUE_CODE.MOD_DEFINITION_NOT_FOUND, () => {
    const [issue] = IssueRenderer.renderWithoutReads([
      newModuleDefinitionNotFoundIssue(
        {instanceId: 0x1001, moduleId: 0x7001000},
        0x1,
      ),
    ]);

    it('names the module instance, its module ID and the processor', () => {
      expect(issue.message).toBe(
        'Module instance 0x00001001 (module ID 0x07001000) was not loaded: ' +
          'its module definition cannot be found for processor 0x00000001.',
      );
    });

    it('describes the resolve fix', () => {
      expect(issue.fixOptions?.map(option => option.description)).toEqual([
        'Accept that this module is not loaded and remove the issue.',
      ]);
    });

    it('keeps the upload issue key in params', () => {
      expect(issue.params?.uploadIssueKey).toBe(
        `${ISSUE_CODE.MOD_DEFINITION_NOT_FOUND}:0x00001001`,
      );
    });
  });

  describe(ISSUE_CODE.LINK_DATA_ENDPOINT_NOT_FOUND, () => {
    const fileIds = {
      sourceInstanceId: 0x1001,
      sourcePortId: 0x2,
      destinationInstanceId: 0x1002,
      destinationPortId: 0x1,
    };
    // Rendered: Module 'Mixer' (0x00001001)
    const sourceModule: EntityRef<'SpfModule'> = {
      entityType: 'SpfModule',
      systemId: 0x5001,
      identity: {alias: 'Mixer', definitionName: 'MFC', naturalId: 0x1001},
    };
    // Rendered: Module 'Mixer' (0x00001001) / out
    const sourcePort: EntityRef<'DataPort'> = {
      entityType: 'DataPort',
      systemId: 0x6001,
      identity: {node: sourceModule, port: {name: 'out', naturalId: 0x2}},
    };
    // Rendered: Module 'Gain' (0x00001002)
    const destinationModule: EntityRef<'SpfModule'> = {
      entityType: 'SpfModule',
      systemId: 0x5002,
      identity: {definitionName: 'Gain', naturalId: 0x1002},
    };
    // Rendered: Module 'Gain' (0x00001002) / port 1
    const destinationPort: EntityRef<'DataPort'> = {
      entityType: 'DataPort',
      systemId: 0x6002,
      identity: {node: destinationModule, port: {name: null, naturalId: 0x1}},
    };
    const render = (refs: DataLinkEndpointRefs, ...parts: string[]) =>
      IssueRenderer.renderWithoutReads([
        newDataLinkEndpointNotFoundIssue(fileIds, parts.join(','), refs),
      ])[0];

    it('names an end by its port when found, and a missing port on a found module', () => {
      expect(
        render(
          {
            sourceModuleRef: sourceModule,
            sourcePortRef: sourcePort,
            destModuleRef: destinationModule,
          },
          DATA_LINK_ENDPOINT_PART.DestinationPort,
        ).message,
      ).toBe(
        "Data link from Module 'Mixer' (0x00001001) / out to Module 'Gain' " +
          '(0x00001002) port 0x00000001 was not loaded: port 0x00000001 on ' +
          "Module 'Gain' (0x00001002) cannot be found.",
      );
    });

    it('names an end by its module and port ID, and a missing module by its instance ID', () => {
      expect(
        render(
          {sourceModuleRef: sourceModule},
          DATA_LINK_ENDPOINT_PART.DestinationModule,
          DATA_LINK_ENDPOINT_PART.SourcePort,
        ).message,
      ).toBe(
        "Data link from Module 'Mixer' (0x00001001) port 0x00000002 to module " +
          'instance 0x00001002 was not loaded: module instance 0x00001002 and ' +
          "port 0x00000002 on Module 'Mixer' (0x00001001) cannot be found.",
      );
    });

    it('names a missing source module by its instance ID and a found destination by its port', () => {
      expect(
        render(
          {destModuleRef: destinationModule, destPortRef: destinationPort},
          DATA_LINK_ENDPOINT_PART.SourceModule,
        ).message,
      ).toBe(
        'Data link from module instance 0x00001001 to Module ' +
          "'Gain' (0x00001002) / port 1 was not loaded: module instance " +
          '0x00001001 cannot be found.',
      );
    });

    it('names a missing subgraph by its module', () => {
      expect(
        render(
          {
            sourceModuleRef: sourceModule,
            sourcePortRef: sourcePort,
            destModuleRef: destinationModule,
            destPortRef: destinationPort,
          },
          DATA_LINK_ENDPOINT_PART.SourceSubgraph,
        ).message,
      ).toBe(
        "Data link from Module 'Mixer' (0x00001001) port 0x00000002 to Module " +
          "'Gain' (0x00001002) / port 1 was not loaded: subgraph of Module " +
          "'Mixer' (0x00001001) cannot be found.",
      );
    });

    it('lists three missing parts with commas and "and"', () => {
      expect(
        render(
          {sourceModuleRef: sourceModule, destModuleRef: destinationModule},
          DATA_LINK_ENDPOINT_PART.SourcePort,
          DATA_LINK_ENDPOINT_PART.DestinationPort,
          DATA_LINK_ENDPOINT_PART.DestinationSubgraph,
        ).message,
      ).toBe(
        "Data link from Module 'Mixer' (0x00001001) port 0x00000002 to Module " +
          "'Gain' (0x00001002) port 0x00000001 was not loaded: port 0x00000002 " +
          "on Module 'Mixer' (0x00001001), port 0x00000001 on Module 'Gain' " +
          "(0x00001002) and subgraph of Module 'Gain' (0x00001002) cannot be " +
          'found.',
      );
    });

    it('describes the resolve fix', () => {
      expect(
        render({}, DATA_LINK_ENDPOINT_PART.SourceModule).fixOptions?.map(
          option => option.description,
        ),
      ).toEqual([
        'Accept that this data link is not loaded and remove the issue.',
      ]);
    });
  });

  describe(ISSUE_CODE.LINK_CONTROL_ENDPOINT_NOT_FOUND, () => {
    const fileIds = {
      peer1InstanceId: 0x2001,
      peer1PortId: 0x3,
      peer2InstanceId: 0x2002,
      peer2PortId: 0x4,
    };
    // Rendered: Module 'Volume' (0x00002001)
    const peer1Module: EntityRef<'SpfModule'> = {
      entityType: 'SpfModule',
      systemId: 0x7001,
      identity: {alias: 'Volume', definitionName: 'Gain', naturalId: 0x2001},
    };
    // Rendered: Module 'Volume' (0x00002001) / ctrl_out
    const peer1Port: EntityRef<'ControlPort'> = {
      entityType: 'ControlPort',
      systemId: 0x8001,
      identity: {node: peer1Module, port: {name: 'ctrl_out', naturalId: 0x3}},
    };
    // Rendered: Module 'Limiter' (0x00002002)
    const peer2Module: EntityRef<'SpfModule'> = {
      entityType: 'SpfModule',
      systemId: 0x7002,
      identity: {definitionName: 'Limiter', naturalId: 0x2002},
    };
    // Rendered: Module 'Limiter' (0x00002002) / port 0x00000004
    const peer2Port: EntityRef<'ControlPort'> = {
      entityType: 'ControlPort',
      systemId: 0x8002,
      identity: {node: peer2Module, port: {name: null, naturalId: 0x4}},
    };
    const render = (refs: ControlLinkEndpointRefs, ...parts: string[]) =>
      IssueRenderer.renderWithoutReads([
        newControlLinkEndpointNotFoundIssue(fileIds, parts.join(','), refs),
      ])[0];

    it('names a peer by its port when found, and a missing port on a found module', () => {
      expect(
        render(
          {
            peer1ModuleRef: peer1Module,
            peer1PortRef: peer1Port,
            peer2ModuleRef: peer2Module,
          },
          CONTROL_LINK_ENDPOINT_PART.Peer2Port,
        ).message,
      ).toBe(
        "Control link between Module 'Volume' (0x00002001) / ctrl_out and " +
          "Module 'Limiter' (0x00002002) port 0x00000004 was not loaded: port " +
          "0x00000004 on Module 'Limiter' (0x00002002) cannot be found.",
      );
    });

    it('names a peer by its module and port ID, and a missing module by its instance ID', () => {
      expect(
        render(
          {peer1ModuleRef: peer1Module},
          CONTROL_LINK_ENDPOINT_PART.Peer2Module,
          CONTROL_LINK_ENDPOINT_PART.Peer1Port,
        ).message,
      ).toBe(
        "Control link between Module 'Volume' (0x00002001) port 0x00000003 and " +
          'module instance 0x00002002 was not loaded: module instance ' +
          "0x00002002 and port 0x00000003 on Module 'Volume' (0x00002001) " +
          'cannot be found.',
      );
    });

    it('names a missing peer 1 module by its instance ID and a found peer 2 by its port', () => {
      expect(
        render(
          {peer2ModuleRef: peer2Module, peer2PortRef: peer2Port},
          CONTROL_LINK_ENDPOINT_PART.Peer1Module,
        ).message,
      ).toBe(
        'Control link between module instance 0x00002001 and ' +
          "Module 'Limiter' (0x00002002) / port 0x00000004 was not loaded: " +
          'module instance 0x00002001 cannot be found.',
      );
    });

    it('names a missing subgraph by its module', () => {
      expect(
        render(
          {
            peer1ModuleRef: peer1Module,
            peer1PortRef: peer1Port,
            peer2ModuleRef: peer2Module,
            peer2PortRef: peer2Port,
          },
          CONTROL_LINK_ENDPOINT_PART.Peer2Subgraph,
        ).message,
      ).toBe(
        "Control link between Module 'Volume' (0x00002001) / ctrl_out and " +
          "Module 'Limiter' (0x00002002) port 0x00000004 was not loaded: " +
          "subgraph of Module 'Limiter' (0x00002002) cannot be found.",
      );
    });

    it('describes the resolve fix', () => {
      expect(
        render({}, CONTROL_LINK_ENDPOINT_PART.Peer1Module).fixOptions?.map(
          option => option.description,
        ),
      ).toEqual([
        'Accept that this control link is not loaded and remove the issue.',
      ]);
    });
  });
});

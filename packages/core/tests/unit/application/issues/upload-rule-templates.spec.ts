/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {describe, expect, it} from '@jest/globals';
import {IssueRenderer} from '../../../../src/application/issues/issue-renderer.js';
import type {EntityRef} from '../../../../src/domain/identity/entity-identity.js';
import type {IssueFact} from '../../../../src/domain/issues/issue-fact.js';
import {FIX_COMMAND_TYPE} from '../../../../src/domain/validation/fix-command-types.js';
import {LINK_RECORD_ORIGIN} from '../../../../src/domain/validation/upload/upload-link-candidate.js';
import {
  LINK_KIND,
  type LinkKind,
} from '../../../../src/domain/validation/upload/upload-link-issue-words.js';
import {ISSUE_CODE} from '../../../../src/shared/issues/operational-codes.js';
import {
  IssueCategory,
  IssueSeverity,
} from '../../../../src/shared/issues/severity.js';

// Template tests for the type 2 upload codes (design §5.9.5, §9.2, §9.5,
// §9.6, §9.8). The facts are written by hand and rendered without reads,
// as the upload does. The link is named by its two port references.

const MIXER: EntityRef<'SpfModule'> = {
  entityType: 'SpfModule',
  systemId: 501,
  identity: {alias: 'Mixer', definitionName: 'MFC', naturalId: 0x1001},
};
const GAIN: EntityRef<'SpfModule'> = {
  entityType: 'SpfModule',
  systemId: 502,
  identity: {definitionName: 'Gain', naturalId: 0x1002},
};
const VOLUME: EntityRef<'SpfModule'> = {
  entityType: 'SpfModule',
  systemId: 701,
  identity: {alias: 'Volume', definitionName: 'Gain', naturalId: 0x2001},
};
const LIMITER: EntityRef<'SpfModule'> = {
  entityType: 'SpfModule',
  systemId: 702,
  identity: {definitionName: 'Limiter', naturalId: 0x2002},
};
// Rendered: Module 'Mixer' (0x00001001) / out
const SOURCE_PORT: EntityRef<'DataPort'> = {
  entityType: 'DataPort',
  systemId: 601,
  identity: {node: MIXER, port: {name: 'out', naturalId: 0x2}},
};
// Rendered: Module 'Gain' (0x00001002) / in
const DESTINATION_PORT: EntityRef<'DataPort'> = {
  entityType: 'DataPort',
  systemId: 602,
  identity: {node: GAIN, port: {name: 'in', naturalId: 0x1}},
};
// Rendered: Module 'Volume' (0x00002001) / ctrl_out
const PEER1_PORT: EntityRef<'ControlPort'> = {
  entityType: 'ControlPort',
  systemId: 801,
  identity: {node: VOLUME, port: {name: 'ctrl_out', naturalId: 0x3}},
};
// Rendered: Module 'Limiter' (0x00002002) / ctrl_in
const PEER2_PORT: EntityRef<'ControlPort'> = {
  entityType: 'ControlPort',
  systemId: 802,
  identity: {node: LIMITER, port: {name: 'ctrl_in', naturalId: 0x4}},
};
const DATA_PORTS = {sourcePort: SOURCE_PORT, destinationPort: DESTINATION_PORT};
const CONTROL_PORTS = {peer1Port: PEER1_PORT, peer2Port: PEER2_PORT};
const DATA_LINK_TEXT =
  "Data link from Module 'Mixer' (0x00001001) / out to Module 'Gain' " +
  '(0x00001002) / in';
const CONTROL_LINK_TEXT =
  "Control link between Module 'Volume' (0x00002001) / ctrl_out and " +
  "Module 'Limiter' (0x00002002) / ctrl_in";
const PLAYBACK: EntityRef<'Subgraph'> = {
  entityType: 'Subgraph',
  systemId: 10,
  identity: {name: 'Playback', naturalId: 0x10001},
};
const SPEAKER: EntityRef<'Subgraph'> = {
  entityType: 'Subgraph',
  systemId: 20,
  identity: {name: 'Speaker', naturalId: 0x10002},
};

describe('upload rule templates', () => {
  describe(ISSUE_CODE.LINK_DANGLING_AND_SG_PAIR, () => {
    function sgPairFact(
      linkKind: LinkKind,
      ports: typeof DATA_PORTS | typeof CONTROL_PORTS,
    ): IssueFact<typeof ISSUE_CODE.LINK_DANGLING_AND_SG_PAIR> {
      return {
        code: ISSUE_CODE.LINK_DANGLING_AND_SG_PAIR,
        severity: IssueSeverity.Error,
        category: IssueCategory.Blocking,
        relatedEntities: ports,
        params: {
          linkKind,
          uploadIssueKey: `${ISSUE_CODE.LINK_DANGLING_AND_SG_PAIR}:key`,
        },
        fixOptions: [
          {
            id: 'keep-as-dangling-link',
            kind: 'KEEP_AS_DANGLING',
            commandType: FIX_COMMAND_TYPE.CreateDataLink,
            commandPayload: {},
            requiredClientInputs: [],
          },
          {
            id: 'keep-as-sg-pair-link',
            kind: 'KEEP_AS_SG_PAIR',
            commandType: FIX_COMMAND_TYPE.CreateDataLink,
            commandPayload: {},
            requiredClientInputs: [],
          },
        ],
      };
    }

    it('names a data link by its two ports and asks which copy to keep', () => {
      const [issue] = IssueRenderer.renderWithoutReads([
        sgPairFact(LINK_KIND.Data, DATA_PORTS),
      ]);
      expect(issue.message).toBe(
        `${DATA_LINK_TEXT} was not loaded: the file stores it both as a ` +
          'dangling link and as an SG-pair link. Choose which one to keep.',
      );
    });

    it('names a control link by its two peer ports', () => {
      const [issue] = IssueRenderer.renderWithoutReads([
        sgPairFact(LINK_KIND.Control, CONTROL_PORTS),
      ]);
      expect(issue.message).toBe(
        `${CONTROL_LINK_TEXT} was not loaded: the file stores it both as a ` +
          'dangling link and as an SG-pair link. Choose which one to keep.',
      );
    });

    it('describes the two fixes', () => {
      const [issue] = IssueRenderer.renderWithoutReads([
        sgPairFact(LINK_KIND.Data, DATA_PORTS),
      ]);
      expect(issue.fixOptions?.map(option => option.description)).toEqual([
        'Keep it as a dangling link (subgraph level).',
        'Keep it as an SG-pair link (use-case level).',
      ]);
    });
  });

  describe(ISSUE_CODE.LINK_DATA_DUPLICATE, () => {
    function duplicateFact(
      placeKind: 'SUBGRAPH' | 'SUBGRAPH_PAIR',
      placeSubgraphs: EntityRef<'Subgraph'>[],
      copyCount: number,
    ): IssueFact<typeof ISSUE_CODE.LINK_DATA_DUPLICATE> {
      return {
        code: ISSUE_CODE.LINK_DATA_DUPLICATE,
        severity: IssueSeverity.Error,
        category: IssueCategory.Blocking,
        relatedEntities: {...DATA_PORTS, placeSubgraphs},
        params: {
          copyCount,
          placeKind,
          uploadIssueKey: `${ISSUE_CODE.LINK_DATA_DUPLICATE}:key`,
        },
        fixOptions: [
          {
            id: 'insert-link-once',
            kind: 'INSERT_ONCE',
            commandType: FIX_COMMAND_TYPE.CreateDataLink,
            commandPayload: {},
            requiredClientInputs: [],
          },
        ],
      };
    }

    it('names the subgraph whose link list holds the copies', () => {
      const [issue] = IssueRenderer.renderWithoutReads([
        duplicateFact(LINK_RECORD_ORIGIN.Subgraph, [PLAYBACK], 2),
      ]);
      expect(issue.message).toBe(
        `${DATA_LINK_TEXT} was not loaded: it is stored 2 times in the link ` +
          "list of Subgraph 'Playback' (0x00010001).",
      );
    });

    it('names the two subgraphs of the SG-pair that holds the copies', () => {
      const [issue] = IssueRenderer.renderWithoutReads([
        duplicateFact(LINK_RECORD_ORIGIN.SubgraphPair, [PLAYBACK, SPEAKER], 3),
      ]);
      expect(issue.message).toBe(
        `${DATA_LINK_TEXT} was not loaded: it is stored 3 times in the ` +
          "SG-pair from Subgraph 'Playback' (0x00010001) to Subgraph " +
          "'Speaker' (0x00010002).",
      );
    });

    it('describes the insert-once fix', () => {
      const [issue] = IssueRenderer.renderWithoutReads([
        duplicateFact(LINK_RECORD_ORIGIN.Subgraph, [PLAYBACK], 2),
      ]);
      expect(issue.fixOptions?.map(option => option.description)).toEqual([
        'Load this data link once.',
      ]);
    });
  });

  describe(ISSUE_CODE.LINK_CONTROL_DUPLICATE, () => {
    function duplicateFact(
      placeKind: 'SUBGRAPH' | 'SUBGRAPH_PAIR',
      placeSubgraphs: EntityRef<'Subgraph'>[],
      copyCount: number,
    ): IssueFact<typeof ISSUE_CODE.LINK_CONTROL_DUPLICATE> {
      return {
        code: ISSUE_CODE.LINK_CONTROL_DUPLICATE,
        severity: IssueSeverity.Error,
        category: IssueCategory.Blocking,
        relatedEntities: {...CONTROL_PORTS, placeSubgraphs},
        params: {
          copyCount,
          placeKind,
          uploadIssueKey: `${ISSUE_CODE.LINK_CONTROL_DUPLICATE}:key`,
        },
        fixOptions: [
          {
            id: 'insert-link-once',
            kind: 'INSERT_ONCE',
            commandType: FIX_COMMAND_TYPE.CreateControlLink,
            commandPayload: {},
            requiredClientInputs: [],
          },
        ],
      };
    }

    it('names the control link and the subgraph whose link list holds the copies', () => {
      const [issue] = IssueRenderer.renderWithoutReads([
        duplicateFact(LINK_RECORD_ORIGIN.Subgraph, [SPEAKER], 2),
      ]);
      expect(issue.message).toBe(
        `${CONTROL_LINK_TEXT} was not loaded: it is stored 2 times in the ` +
          "link list of Subgraph 'Speaker' (0x00010002).",
      );
    });

    it('names the two subgraphs of the SG-pair that holds the copies', () => {
      const [issue] = IssueRenderer.renderWithoutReads([
        duplicateFact(LINK_RECORD_ORIGIN.SubgraphPair, [PLAYBACK, SPEAKER], 2),
      ]);
      expect(issue.message).toBe(
        `${CONTROL_LINK_TEXT} was not loaded: it is stored 2 times in the ` +
          "SG-pair from Subgraph 'Playback' (0x00010001) to Subgraph " +
          "'Speaker' (0x00010002).",
      );
    });

    it('describes the insert-once fix', () => {
      const [issue] = IssueRenderer.renderWithoutReads([
        duplicateFact(LINK_RECORD_ORIGIN.Subgraph, [SPEAKER], 2),
      ]);
      expect(issue.fixOptions?.map(option => option.description)).toEqual([
        'Load this control link once.',
      ]);
    });
  });

  describe(ISSUE_CODE.LINK_DANGLING_MISSING_COPY, () => {
    function missingCopyFact(
      linkKind: LinkKind,
      ports: typeof DATA_PORTS | typeof CONTROL_PORTS,
      missingCopySubgraphs: EntityRef<'Subgraph'>[],
    ): IssueFact<typeof ISSUE_CODE.LINK_DANGLING_MISSING_COPY> {
      return {
        code: ISSUE_CODE.LINK_DANGLING_MISSING_COPY,
        severity: IssueSeverity.Error,
        category: IssueCategory.Blocking,
        relatedEntities: {...ports, missingCopySubgraphs},
        params: {
          linkKind,
          uploadIssueKey: `${ISSUE_CODE.LINK_DANGLING_MISSING_COPY}:key`,
        },
        fixOptions: [
          {
            id: 'insert-dangling-link',
            kind: 'INSERT_LINK',
            commandType: FIX_COMMAND_TYPE.CreateDataLink,
            commandPayload: {},
            requiredClientInputs: [],
          },
          {
            id: 'dont-load-dangling-link',
            kind: 'DONT_LOAD',
            commandType: FIX_COMMAND_TYPE.ResolveUploadIssue,
            commandPayload: {},
            requiredClientInputs: [],
          },
        ],
      };
    }

    it('names the subgraph that has no copy of a data link', () => {
      const [issue] = IssueRenderer.renderWithoutReads([
        missingCopyFact(LINK_KIND.Data, DATA_PORTS, [SPEAKER]),
      ]);
      expect(issue.message).toBe(
        "Dangling data link from Module 'Mixer' (0x00001001) / out to " +
          "Module 'Gain' (0x00001002) / in was not loaded: its copy in " +
          "Subgraph 'Speaker' (0x00010002) is missing.",
      );
    });

    it('names the subgraph that has no copy of a control link', () => {
      const [issue] = IssueRenderer.renderWithoutReads([
        missingCopyFact(LINK_KIND.Control, CONTROL_PORTS, [PLAYBACK]),
      ]);
      expect(issue.message).toBe(
        "Dangling control link between Module 'Volume' (0x00002001) / " +
          "ctrl_out and Module 'Limiter' (0x00002002) / ctrl_in was not " +
          "loaded: its copy in Subgraph 'Playback' (0x00010001) is missing.",
      );
    });

    it('names both subgraphs when both copies are missing', () => {
      const [issue] = IssueRenderer.renderWithoutReads([
        missingCopyFact(LINK_KIND.Data, DATA_PORTS, [PLAYBACK, SPEAKER]),
      ]);
      expect(issue.message).toBe(
        "Dangling data link from Module 'Mixer' (0x00001001) / out to " +
          "Module 'Gain' (0x00001002) / in was not loaded: its copies in " +
          "Subgraph 'Playback' (0x00010001) and Subgraph 'Speaker' " +
          '(0x00010002) are missing.',
      );
    });

    it('describes the two fixes', () => {
      const [issue] = IssueRenderer.renderWithoutReads([
        missingCopyFact(LINK_KIND.Data, DATA_PORTS, [SPEAKER]),
      ]);
      expect(issue.fixOptions?.map(option => option.description)).toEqual([
        'Load the link.',
        "Don't load the link.",
      ]);
    });
  });
});

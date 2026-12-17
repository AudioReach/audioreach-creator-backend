/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {describe, it, expect} from '@jest/globals';
import {IssueRenderer} from '../../../../src/application/issues/issue-renderer.js';
import type {
  ControlPortRef,
  DataPortRef,
  EntityRef,
} from '../../../../src/domain/identity/entity-identity.js';
import type {IssueFact} from '../../../../src/domain/issues/issue-fact.js';
import {
  controlLinkInsertFailureFact,
  dataLinkInsertFailureFact,
  insertFailureFact,
  type InsertFailure,
  type InsertFailureNaming,
} from '../../../../src/domain/validation/insert-failures/insert-failure-fact.js';
import type {InsertedRowEntityType} from '../../../../src/domain/validation/insert-failures/insert-failure-codes.js';
import {
  INSERT_FAILURE_OUTCOME,
  type InsertFailureOutcome,
} from '../../../../src/domain/validation/insert-failures/insert-failure-reason.js';
import {ENTITY_TYPE} from '../../../../src/shared/entity-type.js';
import {
  INSERT_FAILURE_PART,
  INSERT_FAILURE_REASON,
  type InsertFailurePart,
  type InsertFailureReason,
} from '../../../../src/application/ports/persistence/repositories/bulk-import/bulk-insert-result-types.js';

// Template tests for the ARC-INSERT-* codes: one case per code and outcome,
// plus reason-phrase and part-subject variations, and the naming of link
// ends. The facts are built by the fact functions, so an entity is named by
// its reference only when it is in the DB (MISSING_DATA), else through the
// file values in params.

const MODULE: EntityRef<'SpfModule'> = {
  entityType: 'SpfModule',
  systemId: 0x50,
  identity: {alias: 'Decoder', definitionName: 'DEC', naturalId: 0x4001},
};
const SUBSYSTEM: EntityRef<'Subsystem'> = {
  entityType: 'Subsystem',
  systemId: 0x60,
  identity: {name: 'ADSP', naturalId: 2},
};
const MODULE_NAMING: InsertFailureNaming = {
  reference: MODULE,
  name: 'Decoder',
  naturalId: 0x4001,
};

function failure(
  outcome: InsertFailureOutcome,
  reason: InsertFailureReason = INSERT_FAILURE_REASON.DUPLICATE,
  part?: InsertFailurePart,
): InsertFailure {
  return {systemId: 0x100, reason, ...(part && {part}), outcome};
}

function render(fact: IssueFact) {
  const [issue] = IssueRenderer.renderWithoutReads([fact]);
  return issue;
}

/** A module's issue rendered as NOT_LOADED. */
function moduleMessage(
  reason: InsertFailureReason,
  part?: InsertFailurePart,
): string {
  return render(
    insertFailureFact(
      ENTITY_TYPE.SpfModule,
      failure(INSERT_FAILURE_OUTCOME.NOT_LOADED, reason, part),
      MODULE_NAMING,
    ),
  ).message;
}

// One case per row code: the naming the namer gives, the entity's name when
// it is not in the DB (file values), its name when it is (its reference, if
// the type has one), and the noun of the RESOLVE text.
const CASES: ReadonlyArray<
  [InsertedRowEntityType, InsertFailureNaming, string, string, string]
> = [
  [
    ENTITY_TYPE.KeyDefinition,
    {
      reference: {
        entityType: 'KeyDefinition',
        systemId: 1,
        identity: {name: 'Direction', naturalId: 0xa},
      },
      name: 'Direction',
      naturalId: 0xa,
    },
    "Key 'Direction' (0x0000000A)",
    "Key 'Direction' (0x0000000A)",
    'key',
  ],
  [
    ENTITY_TYPE.TagDefinition,
    {
      reference: {
        entityType: 'TagDefinition',
        systemId: 2,
        identity: {name: 'Mute', naturalId: 0xb},
      },
      name: 'Mute',
      naturalId: 0xb,
    },
    "Tag 'Mute' (0x0000000B)",
    "Tag 'Mute' (0x0000000B)",
    'tag',
  ],
  [
    ENTITY_TYPE.ProcessorDefinition,
    {name: 'ADSP', naturalId: 2},
    "Processor 'ADSP' (0x00000002)",
    "Processor 'ADSP' (0x00000002)",
    'processor',
  ],
  [
    ENTITY_TYPE.ContainerType,
    {name: 'GEN_CNTR'},
    "Container type 'GEN_CNTR'",
    "Container type 'GEN_CNTR'",
    'container type',
  ],
  [
    ENTITY_TYPE.SpfModuleDefinition,
    {
      reference: {
        entityType: 'SpfModuleDefinition',
        systemId: 0x70,
        identity: {name: 'DEC', naturalId: 0x7001},
      },
      name: 'DEC',
      naturalId: 0x7001,
    },
    "Module definition 'DEC' (0x00007001)",
    "Module definition 'DEC' (0x00007001)",
    'module definition',
  ],
  [
    ENTITY_TYPE.DriverModuleDefinition,
    {name: 'I2S', naturalId: 0x10},
    "Driver module definition 'I2S' (0x00000010)",
    "Driver module definition 'I2S' (0x00000010)",
    'driver module definition',
  ],
  [
    ENTITY_TYPE.VcpmModuleDefinition,
    {name: 'VCPM_RX', naturalId: 0x11},
    "VCPM module definition 'VCPM_RX' (0x00000011)",
    "VCPM module definition 'VCPM_RX' (0x00000011)",
    'VCPM module definition',
  ],
  [
    ENTITY_TYPE.SubgraphPropertyDefinition,
    {name: 'perf_mode', naturalId: 0x12},
    "Subgraph property 'perf_mode' (0x00000012)",
    "Subgraph property 'perf_mode' (0x00000012)",
    'subgraph property',
  ],
  [
    ENTITY_TYPE.ContainerPropertyDefinition,
    {name: 'stack_size', naturalId: 0x13},
    "Container property 'stack_size' (0x00000013)",
    "Container property 'stack_size' (0x00000013)",
    'container property',
  ],
  [
    ENTITY_TYPE.DriverPropertyDefinition,
    {name: 'sample_rate', naturalId: 0x14},
    "Driver property 'sample_rate' (0x00000014)",
    "Driver property 'sample_rate' (0x00000014)",
    'driver property',
  ],
  [
    ENTITY_TYPE.ModuleManagerData,
    {name: 'mm.bin'},
    "Module manager file 'mm.bin'",
    "Module manager file 'mm.bin'",
    'module manager file',
  ],
  [
    ENTITY_TYPE.Subgraph,
    {
      reference: {
        entityType: 'Subgraph',
        systemId: 3,
        identity: {name: 'Playback', naturalId: 1},
      },
      name: 'Playback',
      naturalId: 1,
    },
    "Subgraph 'Playback' (0x00000001)",
    "Subgraph 'Playback' (0x00000001)",
    'subgraph',
  ],
  [
    ENTITY_TYPE.Container,
    {
      reference: {
        entityType: 'Container',
        systemId: 4,
        identity: {naturalId: 0x3e8},
      },
      naturalId: 0x3e8,
    },
    'Container 0x000003E8',
    'Container 0x000003E8',
    'container',
  ],
  [
    ENTITY_TYPE.SpfModule,
    MODULE_NAMING,
    "Module 'Decoder' (0x00004001)",
    "Module 'Decoder' (0x00004001)",
    'module',
  ],
  [
    ENTITY_TYPE.Subsystem,
    {reference: SUBSYSTEM, name: 'ADSP', naturalId: 2},
    "Subsystem 'ADSP' (0x00000002)",
    "Subsystem 'ADSP' (0x00000002)",
    'subsystem',
  ],
  [
    ENTITY_TYPE.DriverModule,
    {name: 'I2S', naturalId: 0x10},
    "Driver module 'I2S' (0x00000010)",
    "Driver module 'I2S' (0x00000010)",
    'driver module',
  ],
  [
    ENTITY_TYPE.UseCase,
    {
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
    },
    "Use case 'Playback'",
    "UseCase 'Playback' [Direction:Rx]",
    'use case',
  ],
];

const SOURCE_PORT: DataPortRef = {
  entityType: 'DataPort',
  systemId: 0x51,
  identity: {node: MODULE, port: {name: 'out', naturalId: 1}},
};
const DESTINATION_PORT: DataPortRef = {
  entityType: 'DataPort',
  systemId: 0x61,
  identity: {node: SUBSYSTEM, port: {name: null, naturalId: 2}},
};
const PEER_1_PORT: ControlPortRef = {
  entityType: 'ControlPort',
  systemId: 0x52,
  identity: {node: MODULE, port: {name: null, naturalId: 0x20}},
};
const PEER_2_PORT: ControlPortRef = {
  entityType: 'ControlPort',
  systemId: 0x62,
  identity: {node: SUBSYSTEM, port: {name: 'ctl', naturalId: 0x10}},
};
const DATA_LINK: EntityRef<'DataLink'> = {
  entityType: 'DataLink',
  systemId: 0x90,
  identity: {
    source: SOURCE_PORT.identity!,
    destination: DESTINATION_PORT.identity!,
  },
};
const CONTROL_LINK: EntityRef<'ControlLink'> = {
  entityType: 'ControlLink',
  systemId: 0x91,
  identity: {endpoints: [PEER_1_PORT.identity!, PEER_2_PORT.identity!]},
};

describe('ARC-INSERT-* templates', () => {
  it.each(CASES)(
    '%s names an entity that is not in the DB by its file values',
    (entityType, naming, notLoadedName, _storedName, noun) => {
      const issue = render(
        insertFailureFact(
          entityType,
          failure(INSERT_FAILURE_OUTCOME.NOT_LOADED),
          naming,
        ),
      );
      expect(issue).not.toHaveProperty('impactedEntity');
      expect(issue.message).toBe(
        `${notLoadedName} was not loaded: it has a duplicate entry.`,
      );
      expect(issue.fixOptions?.map(option => option.description)).toEqual([
        `Accept that this ${noun} is not loaded and remove the issue.`,
      ]);
    },
  );

  it.each(CASES)(
    '%s names an entity that is in the DB, with a refused child row',
    (entityType, naming, _notLoadedName, storedName, noun) => {
      const issue = render(
        insertFailureFact(
          entityType,
          failure(
            INSERT_FAILURE_OUTCOME.MISSING_DATA,
            INSERT_FAILURE_REASON.DUPLICATE,
            INSERT_FAILURE_PART.CKV,
          ),
          naming,
        ),
      );
      expect(issue.message).toBe(
        `${storedName} was loaded with some data missing: its CKV has a duplicate entry.`,
      );
      expect(issue.fixOptions?.map(option => option.description)).toEqual([
        `Accept that this ${noun} is missing some data and remove the issue.`,
      ]);
    },
  );

  it('names a module of which nothing but its instance ID is known by that ID', () => {
    const issue = render(
      insertFailureFact(
        ENTITY_TYPE.SpfModule,
        failure(INSERT_FAILURE_OUTCOME.NOT_LOADED),
        {
          reference: {entityType: 'SpfModule', systemId: 0x50},
          naturalId: 0x4001,
        },
      ),
    );
    expect(issue.message).toBe(
      'Module 0x00004001 was not loaded: it has a duplicate entry.',
    );
  });

  it('uses "its CKV data" as subject when part is CKV_DATA', () => {
    expect(
      moduleMessage(
        INSERT_FAILURE_REASON.DUPLICATE,
        INSERT_FAILURE_PART.CKV_DATA,
      ),
    ).toBe(
      "Module 'Decoder' (0x00004001) was not loaded: its CKV data has a duplicate entry.",
    );
  });

  it('uses "its data port" as subject when part is DATA_PORT', () => {
    expect(
      moduleMessage(
        INSERT_FAILURE_REASON.MISSING_REFERENCE,
        INSERT_FAILURE_PART.DATA_PORT,
      ),
    ).toBe(
      "Module 'Decoder' (0x00004001) was not loaded: its data port refers to something that was not loaded.",
    );
  });

  it('uses "its control port" as subject when part is CONTROL_PORT', () => {
    expect(
      moduleMessage(
        INSERT_FAILURE_REASON.INVALID_VALUE,
        INSERT_FAILURE_PART.CONTROL_PORT,
      ),
    ).toBe(
      "Module 'Decoder' (0x00004001) was not loaded: its control port has a value that is not allowed.",
    );
  });

  describe('links', () => {
    it('names a refused data link by its two stored ends, never by the link', () => {
      const issue = render(
        dataLinkInsertFailureFact(
          failure(
            INSERT_FAILURE_OUTCOME.NOT_LOADED,
            INSERT_FAILURE_REASON.MISSING_REFERENCE,
          ),
          {
            reference: DATA_LINK,
            source: {port: SOURCE_PORT},
            destination: {port: DESTINATION_PORT},
          },
        ),
      );
      expect(issue).not.toHaveProperty('impactedEntity');
      expect(issue.message).toBe(
        "Data link from Module 'Decoder' (0x00004001) / out to " +
          "Subsystem 'ADSP' (0x00000002) / port 2 was not loaded: it refers " +
          'to something that was not loaded.',
      );
      expect(issue.fixOptions?.map(option => option.description)).toEqual([
        'Accept that this data link is not loaded and remove the issue.',
      ]);
    });

    it('names an end that is not confirmed stored by its file IDs, and an unknown end neutrally', () => {
      const issue = render(
        dataLinkInsertFailureFact(failure(INSERT_FAILURE_OUTCOME.NOT_LOADED), {
          reference: {entityType: 'DataLink', systemId: 0x90},
          source: {instanceId: 0x4001, portId: 1},
          destination: {},
        }),
      );
      expect(issue.message).toBe(
        'Data link from port 0x00000001 of instance 0x00004001 to an ' +
          'unknown port was not loaded: it has a duplicate entry.',
      );
      expect(issue.message).not.toContain('0x00000090');
    });

    it('names a stored data link with a refused subsystem data link as missing data', () => {
      const issue = render(
        dataLinkInsertFailureFact(
          failure(
            INSERT_FAILURE_OUTCOME.MISSING_DATA,
            INSERT_FAILURE_REASON.DUPLICATE,
            INSERT_FAILURE_PART.SUBSYSTEM_DATA_LINK,
          ),
          {
            reference: DATA_LINK,
            source: {port: SOURCE_PORT},
            destination: {port: DESTINATION_PORT},
          },
        ),
      );
      expect(issue.impactedEntity).toMatchObject({
        entityType: 'DataLink',
        systemId: 0x90,
      });
      expect(issue.message).toBe(
        "Data link from Module 'Decoder' (0x00004001) / out to " +
          "Subsystem 'ADSP' (0x00000002) / port 2 was loaded with some data " +
          'missing: its subsystem data link has a duplicate entry.',
      );
      expect(issue.fixOptions?.map(option => option.description)).toEqual([
        'Accept that this data link is missing some data and remove the issue.',
      ]);
    });

    it('names a refused control link by its two peers', () => {
      const issue = render(
        controlLinkInsertFailureFact(
          failure(INSERT_FAILURE_OUTCOME.NOT_LOADED),
          {
            reference: CONTROL_LINK,
            peer1: {port: PEER_1_PORT},
            peer2: {instanceId: 2, portId: 0x10},
          },
        ),
      );
      expect(issue).not.toHaveProperty('impactedEntity');
      expect(issue.message).toBe(
        "Control link between Module 'Decoder' (0x00004001) / port " +
          '0x00000020 and port 0x00000010 of instance 0x00000002 was not ' +
          'loaded: it has a duplicate entry.',
      );
      expect(issue.fixOptions?.map(option => option.description)).toEqual([
        'Accept that this control link is not loaded and remove the issue.',
      ]);
    });
  });

  // One case per INSERT_FAILURE_PART value; the list must name every value.
  const PART_CASES: ReadonlyArray<[InsertFailurePart, string]> = [
    [INSERT_FAILURE_PART.DATA_PORT, 'its data port'],
    [INSERT_FAILURE_PART.CONTROL_PORT, 'its control port'],
    [INSERT_FAILURE_PART.INTENT, 'its intent'],
    [INSERT_FAILURE_PART.MODULE_TAG, 'its tag'],
    [INSERT_FAILURE_PART.CKV, 'its CKV'],
    [INSERT_FAILURE_PART.CKV_DATA, 'its CKV data'],
    [INSERT_FAILURE_PART.TKV, 'its TKV'],
    [INSERT_FAILURE_PART.TKV_DATA, 'its TKV data'],
    [INSERT_FAILURE_PART.FILTERED_KEY, 'its filtered key'],
    [INSERT_FAILURE_PART.DKV, 'its DKV'],
    [INSERT_FAILURE_PART.DKV_DATA, 'its DKV data'],
    [INSERT_FAILURE_PART.PROPERTY_DATA, 'its property data'],
    [INSERT_FAILURE_PART.VCPM_INSTANCE, 'its VCPM module'],
    [INSERT_FAILURE_PART.VCPM_CKV, 'its VCPM CKV'],
    [INSERT_FAILURE_PART.VCPM_CKV_DATA, 'its VCPM CKV data'],
    [INSERT_FAILURE_PART.SGKV, 'its SGKV'],
    [INSERT_FAILURE_PART.KEY_VALUE, 'its value'],
    [INSERT_FAILURE_PART.TAG_KEY, 'its key'],
    [INSERT_FAILURE_PART.PARAMETER_DEFINITION, 'its parameter definition'],
    [INSERT_FAILURE_PART.MODULE_ATTRIBUTE, 'its attribute'],
    [INSERT_FAILURE_PART.DATA_PORT_GROUP, 'its data port group'],
    [INSERT_FAILURE_PART.DATA_PORT_DEFINITION, 'its data port definition'],
    [
      INSERT_FAILURE_PART.CONTROL_PORT_DEFINITION,
      'its control port definition',
    ],
    [INSERT_FAILURE_PART.STATIC_INTENT_DEFINITION, 'its static intent'],
    [INSERT_FAILURE_PART.DYNAMIC_INTENT_DEFINITION, 'its dynamic intent'],
    [
      INSERT_FAILURE_PART.SUPPORTED_CONTAINER_TYPE,
      'its supported container type',
    ],
    [INSERT_FAILURE_PART.GKV, 'its GKV'],
    [INSERT_FAILURE_PART.SUBGRAPH, 'its subgraph list'],
    [INSERT_FAILURE_PART.SUBGRAPH_CONNECTION, 'its subgraph connection'],
    [INSERT_FAILURE_PART.CATEGORY, 'its category'],
    [INSERT_FAILURE_PART.SUBSYSTEM_DATA_LINK, 'its subsystem data link'],
    [INSERT_FAILURE_PART.SUBSYSTEM_CONTROL_LINK, 'its subsystem control link'],
  ];

  it('has a case for every INSERT_FAILURE_PART value', () => {
    expect(PART_CASES.map(([part]) => part).sort()).toEqual(
      Object.values(INSERT_FAILURE_PART).sort(),
    );
  });

  it.each(PART_CASES)('uses the subject phrase of part %s', (part, phrase) => {
    const issue = render(
      insertFailureFact(
        ENTITY_TYPE.DriverModule,
        failure(
          INSERT_FAILURE_OUTCOME.NOT_LOADED,
          INSERT_FAILURE_REASON.DUPLICATE,
          part,
        ),
        {},
      ),
    );
    expect(issue.message).toBe(
      `A driver module was not loaded: ${phrase} has a duplicate entry.`,
    );
  });

  it('uses the MISSING_REFERENCE reason phrase', () => {
    expect(moduleMessage(INSERT_FAILURE_REASON.MISSING_REFERENCE)).toBe(
      "Module 'Decoder' (0x00004001) was not loaded: it refers to something that was not loaded.",
    );
  });

  it('uses the INVALID_VALUE reason phrase', () => {
    expect(moduleMessage(INSERT_FAILURE_REASON.INVALID_VALUE)).toBe(
      "Module 'Decoder' (0x00004001) was not loaded: it has a value that is not allowed.",
    );
  });

  it('uses the UNKNOWN reason phrase', () => {
    expect(moduleMessage(INSERT_FAILURE_REASON.UNKNOWN)).toBe(
      "Module 'Decoder' (0x00004001) was not loaded: it could not be stored.",
    );
  });

  it('names the row by its type when nothing names it', () => {
    const issue = render(
      insertFailureFact(
        ENTITY_TYPE.DriverModule,
        failure(INSERT_FAILURE_OUTCOME.NOT_LOADED),
        {},
      ),
    );
    expect(issue.message).toBe(
      'A driver module was not loaded: it has a duplicate entry.',
    );
  });
});

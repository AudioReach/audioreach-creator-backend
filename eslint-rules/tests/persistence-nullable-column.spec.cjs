/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

const {RuleTester} = require('eslint');
const tseslint = require('typescript-eslint');
const rule = require('../persistence-nullable-column.cjs');

const ruleTester = new RuleTester({
  languageOptions: {
    parser: tseslint.parser,
    ecmaVersion: 2020,
    sourceType: 'module',
  },
});

const COLUMNS = [{forbidOptionalColumns: true}];

ruleTester.run('persistence-nullable-column', rule, {
  valid: [
    // --- Default options (all persistence files) ---
    // Nullable column
    'interface Row { maxSize: number | null; }',
    // Optional, not nullable: allowed outside entity-schema
    'interface Row { maxSize?: number; }',
    'interface Row { description?: string; }',
    // Required
    'interface Row { maxSize: number; }',
    // Optional parameter that may be null: a three-way value, not reported
    'function f(sessionId?: number | null) {}',
    // Class field that is nullable but required
    'class Row { maxSize: number | null = null; }',

    // --- forbidOptionalColumns (entity-schema files) ---
    {code: 'interface Row { description: string | null; }', options: COLUMNS},
    {code: 'interface Row { name: string; }', options: COLUMNS},
    // Relations may be optional
    {code: 'interface Row { file?: ArcDbFileRow; }', options: COLUMNS},
    {code: 'interface Row { modules?: SpfModuleRow[]; }', options: COLUMNS},
    {
      code: 'interface Row { links?: Array<UseCaseCategoryJoinRow>; }',
      options: COLUMNS,
    },
    {code: 'interface Row { links?: ReadonlyArray<XRow>; }', options: COLUMNS},
    // Query-mapped join typed as a Base
    {
      code: 'interface Row { tagKeyLink?: TagKeyDefLinkBase; }',
      options: COLUMNS,
    },
    // Qualified relation name
    {code: 'interface Row { file?: schema.ArcDbFileRow; }', options: COLUMNS},
    // A type literal outside an interface is not a schema row
    {code: 'function f(options: {limit?: number}) {}', options: COLUMNS},
    {code: 'type Options = {limit?: number};', options: COLUMNS},
  ],
  invalid: [
    // --- Default options ---
    {
      code: 'interface Row { maxSize?: number | null; }',
      errors: [{messageId: 'optionalNullable', data: {name: 'maxSize'}}],
    },
    // Type-literal property
    {
      code: 'type Row = { name?: string | null };',
      errors: [{messageId: 'optionalNullable', data: {name: 'name'}}],
    },
    // Nested inline shape, null listed first
    {
      code: 'const rows = [] as Array<{ckvs?: Array<{uiPersistence?: null | Uint8Array}>}>;',
      errors: [{messageId: 'optionalNullable', data: {name: 'uiPersistence'}}],
    },
    // Parameter type literal
    {
      code: 'function toBase(row: {alias?: string | null}) {}',
      errors: [{messageId: 'optionalNullable', data: {name: 'alias'}}],
    },
    // Class field
    {
      code: 'class Row { maxSize?: number | null; }',
      errors: [{messageId: 'optionalNullable', data: {name: 'maxSize'}}],
    },

    // --- forbidOptionalColumns ---
    {
      code: 'interface Row { description?: string; }',
      options: COLUMNS,
      errors: [{messageId: 'optionalColumn', data: {name: 'description'}}],
    },
    {
      code: 'interface Row { isVoice?: boolean; }',
      options: COLUMNS,
      errors: [{messageId: 'optionalColumn', data: {name: 'isVoice'}}],
    },
    {
      code: 'interface Row { kind?: PortIoType; }',
      options: COLUMNS,
      errors: [{messageId: 'optionalColumn', data: {name: 'kind'}}],
    },
    {
      code: 'interface Row { payload?: Uint8Array; }',
      options: COLUMNS,
      errors: [{messageId: 'optionalColumn', data: {name: 'payload'}}],
    },
    // An array of scalars is not a relation
    {
      code: 'interface Row { ids?: number[]; }',
      options: COLUMNS,
      errors: [{messageId: 'optionalColumn', data: {name: 'ids'}}],
    },
    // Both checks match: reported once, as optionalColumn
    {
      code: 'interface Row { maxSize?: number | null; }',
      options: COLUMNS,
      errors: [{messageId: 'optionalColumn', data: {name: 'maxSize'}}],
    },
    // Optional relation with null: only the null is wrong
    {
      code: 'interface Row { file?: ArcDbFileRow | null; }',
      options: COLUMNS,
      errors: [{messageId: 'optionalNullable', data: {name: 'file'}}],
    },
    // Type literals still get the always-on check
    {
      code: 'type Row = { name?: string | null };',
      options: COLUMNS,
      errors: [{messageId: 'optionalNullable', data: {name: 'name'}}],
    },
  ],
});

console.log('persistence-nullable-column: all tests passed');

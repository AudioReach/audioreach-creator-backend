/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

const {RuleTester} = require('eslint');
const tseslint = require('typescript-eslint');
const rule = require('../no-optional-nullable-property.cjs');

const ruleTester = new RuleTester({
  languageOptions: {
    parser: tseslint.parser,
    ecmaVersion: 2020,
    sourceType: 'module',
  },
});

ruleTester.run('no-optional-nullable-property', rule, {
  valid: [
    // Nullable column
    'interface Row { maxSize: number | null; }',
    // Optional, not nullable
    'interface Row { maxSize?: number; }',
    // Required
    'interface Row { maxSize: number; }',
    // Optional parameter that may be null: a three-way value, not reported
    'function f(sessionId?: number | null) {}',
    // Class field that is nullable but required
    'class Row { maxSize: number | null = null; }',
  ],
  invalid: [
    // Interface property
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
  ],
});

console.log('no-optional-nullable-property: all tests passed');

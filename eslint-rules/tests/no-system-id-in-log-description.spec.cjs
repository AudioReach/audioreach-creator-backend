/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

const {RuleTester} = require('eslint');
const rule = require('../no-system-id-in-log-description.cjs');

const ruleTester = new RuleTester({
  languageOptions: {
    ecmaVersion: 2020,
    sourceType: 'module',
  },
});

ruleTester.run('no-system-id-in-log-description', rule, {
  valid: [
    // A name from EntityNamer
    'logger.logInfo({eventName: "module.delete.committed", description: `Deleted ${moduleName}.`});',
    // A fixed description
    'logger.logInfo({eventName: "a.b.c", description: "Done."});',
    // Counts and other values
    'logger.logInfo({eventName: "a.b.c", description: `Read ${count} modules.`});',
    // A systemId outside description is not this rule's concern
    'logger.logInfo({eventName: "a.b.c", description: "Done.", other: hex(systemId)});',
    // Not a log call
    'format({description: BinaryUtils.toHexString(id)});',
    // toString in another radix
    'logger.logDebug({eventName: "a.b.c", description: `Index ${i.toString(10)}`});',
    // A count of IDs
    'logger.logInfo({eventName: "a.b.c", description: `Deleted ${systemIds.length} links`});',
    // A name only containing "SystemId" in the middle
    'logger.logInfo({eventName: "a.b.c", description: `${systemIdCount} found`});',
  ],
  invalid: [
    {
      code: 'this.logger?.logInfo({eventName: "a.b.c", description: `Deleted (${BinaryUtils.toHexString(id)})`});',
      errors: [{messageId: 'hex'}],
    },
    {
      code: 'logger.logWarn({eventName: "a.b.c", description: `Port ${id.toString(16)} missing`});',
      errors: [{messageId: 'hex'}],
    },
    {
      code: 'logger.logError({eventName: "a.b.c", description: `Module ${module.systemId} failed`});',
      errors: [{messageId: 'systemId', data: {name: 'systemId'}}],
    },
    {
      code: 'logger.logError({eventName: "a.b.c", description: "Subgraph " + subgraphSystemId});',
      errors: [{messageId: 'systemId', data: {name: 'subgraphSystemId'}}],
    },
    {
      // Reported once, not again for the systemId inside the hex call
      code: 'logger.logInfo({eventName: "a.b.c", description: `X ${toHexString(m.systemId)}`});',
      errors: [{messageId: 'hex'}],
    },
  ],
});

console.log('no-system-id-in-log-description: all tests passed');

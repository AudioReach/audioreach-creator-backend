/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

const {RuleTester} = require('eslint');
const rule = require('../issues-through-renderer.cjs');

const ruleTester = new RuleTester({
  languageOptions: {
    ecmaVersion: 2022,
    sourceType: 'module',
  },
});

ruleTester.run('issues-through-renderer', rule, {
  valid: [
    // A fact rendered by IssueRenderer
    `import {EntityIssueFactory} from '../../domain/issues/entity-issue-factory.js';
     const issues = await renderer.render([EntityIssueFactory.notFound(ref)]);`,
    // A fact: no message
    'const fact = {code: ISSUE_CODE.X, severity: IssueSeverity.Error, impactedEntity: ref};',
    // The renderer adds the message to a spread draft
    'const issue = {...draft, message, fixOptions};',
    // Another factory named IssueFactory, not the legacy one
    `import {IssueFactory} from './my-factory.js';
     IssueFactory.notFound(1);`,
    // An error body without severity
    'const body = {code: 404, message: "Not found"};',
  ],
  invalid: [
    {
      code: `import {IssueFactory} from '../../shared/issues/factories.js';
             const issue = IssueFactory.notFound('SpfModule', 2);`,
      errors: [{messageId: 'legacyFactory', data: {method: 'notFound'}}],
    },
    {
      code: `import {Result, IssueFactory} from '@arc/core';
             const r = Result.failure(IssueFactory.dbError('failed'));`,
      errors: [{messageId: 'legacyFactory', data: {method: 'dbError'}}],
    },
    {
      code: `import {IssueFactory as F} from '../shared/issues/factories.js';
             F.parseError('X', 'bad');`,
      errors: [{messageId: 'legacyFactory', data: {method: 'parseError'}}],
    },
    {
      code: 'issues.push({code: "X", message: `Module ${id} missing`, severity: IssueSeverity.Error});',
      errors: [{messageId: 'handBuilt'}],
    },
  ],
});

console.log('issues-through-renderer: all tests passed');

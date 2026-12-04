/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

/**
 * Reports an issue created without `IssueRenderer`. An issue starts as an
 * `IssueFact` from a fact factory (`EntityIssueFactory`, a routing issue
 * factory, ...) and gets its message from `IssueRenderer`, so every issue
 * names entities the same way (human-readable logging and errors design).
 *
 * Reported:
 * - a call to the legacy `IssueFactory` (`shared/issues/factories.ts`,
 *   also exported from `@arc/core`), which writes its own message;
 * - an object literal with `code`, `message` and `severity`: an issue
 *   written by hand.
 */

const LEGACY_FACTORY_SOURCE =
  /(?:\/shared\/issues\/factories\.js|^@arc\/core)$/;
const ISSUE_KEYS = ['code', 'message', 'severity'];

function staticKeyName(property) {
  if (property.type !== 'Property' || property.computed) return undefined;
  if (property.key.type === 'Identifier') return property.key.name;
  if (property.key.type === 'Literal') return String(property.key.value);
  return undefined;
}

module.exports = {
  meta: {
    type: 'suggestion',
    docs: {
      description:
        'Require issues to be created as IssueFacts and rendered by IssueRenderer',
    },
    schema: [],
    messages: {
      legacyFactory:
        'IssueFactory.{{method}} builds a LegacyIssue with its own message; create an IssueFact and render it with IssueRenderer.',
      handBuilt:
        'An issue written by hand; create an IssueFact and render it with IssueRenderer.',
    },
  },

  create(context) {
    // Local names bound to the legacy IssueFactory in this file.
    const legacyNames = new Set();

    return {
      ImportDeclaration(node) {
        if (!LEGACY_FACTORY_SOURCE.test(String(node.source.value))) return;
        for (const specifier of node.specifiers) {
          if (
            specifier.type === 'ImportSpecifier' &&
            specifier.imported.type === 'Identifier' &&
            specifier.imported.name === 'IssueFactory'
          ) {
            legacyNames.add(specifier.local.name);
          }
        }
      },

      CallExpression(node) {
        const {callee} = node;
        if (
          callee.type === 'MemberExpression' &&
          !callee.computed &&
          callee.object.type === 'Identifier' &&
          legacyNames.has(callee.object.name)
        ) {
          context.report({
            node,
            messageId: 'legacyFactory',
            data: {method: callee.property.name},
          });
        }
      },

      ObjectExpression(node) {
        const keys = new Set(node.properties.map(staticKeyName));
        if (ISSUE_KEYS.every(key => keys.has(key))) {
          context.report({node, messageId: 'handBuilt'});
        }
      },
    };
  },
};

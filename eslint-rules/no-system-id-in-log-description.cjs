/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

/**
 * Reports a systemId written into the `description` of a log call. Logs name
 * project entities through `EntityNamer`, which writes the same name an
 * issue shows (logging entity-names design, R1 and R3).
 *
 * Reported inside `description`:
 * - a call to `toHexString(...)`, such as `BinaryUtils.toHexString(id)`;
 * - `x.toString(16)`;
 * - a property or variable named `systemId`, `systemIds`, or ending in
 *   `SystemId`/`SystemIds`, such as `module.systemId` or `subgraphSystemId`.
 */

const LOG_METHOD = /^log(Verbose|Debug|Info|Warn|Error|Critical)$/;
const SYSTEM_ID = /^(?:systemIds?|.+SystemIds?)$/;

function isLogCall(node) {
  return (
    node.type === 'CallExpression' &&
    node.callee.type === 'MemberExpression' &&
    !node.callee.computed &&
    LOG_METHOD.test(node.callee.property.name)
  );
}

function calleeName(callee) {
  if (callee.type === 'Identifier') return callee.name;
  if (callee.type === 'MemberExpression' && !callee.computed) {
    return callee.property.name;
  }
  return undefined;
}

/** The message ID for `node`, when it writes a systemId; else undefined. */
function findingOf(node) {
  if (node.type === 'CallExpression') {
    const name = calleeName(node.callee);
    if (name === 'toHexString') return 'hex';
    if (
      name === 'toString' &&
      node.arguments.length === 1 &&
      node.arguments[0].type === 'Literal' &&
      node.arguments[0].value === 16
    ) {
      return 'hex';
    }
    return undefined;
  }
  if (node.type === 'MemberExpression' && !node.computed) {
    // `systemIds.length` is a count, not an ID.
    if (node.property.name === 'length') return 'skip';
    return SYSTEM_ID.test(node.property.name) ? 'systemId' : undefined;
  }
  if (node.type === 'Identifier') {
    return SYSTEM_ID.test(node.name) ? 'systemId' : undefined;
  }
  return undefined;
}

/** Visits `node` and its children, without entering nested functions. */
function walk(node, visit) {
  if (
    node === null ||
    typeof node !== 'object' ||
    typeof node.type !== 'string'
  ) {
    return;
  }
  if (visit(node)) return;
  if (
    node.type === 'ArrowFunctionExpression' ||
    node.type === 'FunctionExpression'
  ) {
    return;
  }
  for (const key of Object.keys(node)) {
    if (key === 'parent' || key === 'loc' || key === 'range') continue;
    const value = node[key];
    if (Array.isArray(value)) {
      for (const child of value) walk(child, visit);
    } else {
      walk(value, visit);
    }
  }
}

module.exports = {
  meta: {
    type: 'suggestion',
    docs: {
      description:
        'Disallow systemIds in log descriptions; name entities through EntityNamer',
    },
    schema: [],
    messages: {
      hex: 'Do not write a systemId into a log description; name the entity with EntityNamer (logging entity-names design, R1).',
      systemId:
        "Do not write '{{name}}' into a log description; name the entity with EntityNamer (logging entity-names design, R1).",
    },
  },

  create(context) {
    return {
      CallExpression(node) {
        if (!isLogCall(node)) return;
        const [data] = node.arguments;
        if (data?.type !== 'ObjectExpression') return;

        for (const property of data.properties) {
          if (
            property.type !== 'Property' ||
            property.computed ||
            property.key.type !== 'Identifier' ||
            property.key.name !== 'description'
          ) {
            continue;
          }
          walk(property.value, child => {
            const messageId = findingOf(child);
            if (messageId === undefined) return false;
            if (messageId === 'skip') return true;
            const name =
              child.type === 'MemberExpression'
                ? child.property.name
                : child.name;
            context.report({node: child, messageId, data: {name}});
            // Report a match once, not again for its parts.
            return true;
          });
        }
      },
    };
  },
};

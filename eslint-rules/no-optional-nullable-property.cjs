/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

/**
 * ESLint rule to disallow properties that are both optional and nullable
 * (`prop?: T | null`).
 *
 * A nullable column is typed `prop: T | null`. TypeORM reads a NULL column
 * as null, never undefined, so the `?` does not describe a read. Inserts do
 * not need it either: InsertRow (QueryDeepPartialEntity) already accepts
 * missing keys. Read mappers turn null into undefined for the domain:
 *
 *   domain undefined -> DB NULL -> row null -> (?? undefined) -> domain undefined
 *
 * Function parameters are not reported: an optional, nullable parameter can
 * be a real three-way value (undefined, null, T).
 */

function hasNullMember(typeAnnotation) {
  const type = typeAnnotation?.typeAnnotation;
  return (
    type?.type === 'TSUnionType' &&
    type.types.some(member => member.type === 'TSNullKeyword')
  );
}

function propertyName(node) {
  if (node.computed) return '[computed]';
  const key = node.key;
  if (key.type === 'Identifier') return key.name;
  if (key.type === 'Literal') return String(key.value);
  return '[property]';
}

module.exports = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Disallow `prop?: T | null`; type a nullable column as `prop: T | null`',
      category: 'Best Practices',
      recommended: true,
    },
    messages: {
      optionalNullable:
        "'{{name}}' is optional and nullable. Use '{{name}}: T | null': TypeORM reads NULL as null, and inserts accept missing keys through InsertRow.",
    },
    schema: [],
  },

  create(context) {
    function check(node) {
      if (!node.optional || !hasNullMember(node.typeAnnotation)) return;
      context.report({
        node,
        messageId: 'optionalNullable',
        data: {name: propertyName(node)},
      });
    }

    return {
      TSPropertySignature: check,
      PropertyDefinition: check,
      TSAbstractPropertyDefinition: check,
    };
  },
};

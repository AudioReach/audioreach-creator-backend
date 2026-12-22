/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

/**
 * ESLint rule: persistence types state nullability as `T | null`, never `?`.
 *
 * TypeORM reads a NULL column as null, never undefined, and inserts accept
 * missing keys through InsertRow (QueryDeepPartialEntity), so `?` never
 * describes a column. Read mappers turn null into undefined for core:
 *
 *   domain undefined -> DB NULL -> row null -> (?? undefined) -> domain undefined
 *
 * Checks:
 * - optionalNullable (always): `prop?: T | null` on interface and type-literal
 *   members and class properties. Use `prop: T | null`. Function parameters
 *   are not reported: an optional, nullable parameter can be a real three-way
 *   value (undefined, null, T).
 * - optionalColumn (option `forbidOptionalColumns`, for entity-schema files):
 *   any optional interface member that is not a relation. A nullable column
 *   is `prop: T | null`; a NOT NULL column is `prop: T`. Only relations may be
 *   optional: they are present only when a query joins them. A relation is a
 *   type reference whose name ends in `Row` or `Base`, or an array of one
 *   (`XRow[]`, `Array<XRow>`).
 *
 * A node matching both checks is reported once, as optionalColumn.
 */

const RELATION_NAME = /(Row|Base)$/;

function hasNullMember(typeAnnotation) {
  const type = typeAnnotation?.typeAnnotation;
  return (
    type?.type === 'TSUnionType' &&
    type.types.some(member => member.type === 'TSNullKeyword')
  );
}

function typeName(name) {
  if (name.type === 'Identifier') return name.name;
  if (name.type === 'TSQualifiedName') return name.right.name;
  return '';
}

function isRelationType(type) {
  if (!type) return false;
  if (type.type === 'TSUnionType') {
    // `XRow | null` is still a relation; the null is reported separately.
    const members = type.types.filter(m => m.type !== 'TSNullKeyword');
    return members.length > 0 && members.every(isRelationType);
  }
  if (type.type === 'TSArrayType') return isRelationType(type.elementType);
  if (type.type !== 'TSTypeReference') return false;
  const name = typeName(type.typeName);
  const args = (type.typeArguments ?? type.typeParameters)?.params;
  if ((name === 'Array' || name === 'ReadonlyArray') && args?.length === 1) {
    return isRelationType(args[0]);
  }
  return RELATION_NAME.test(name);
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
        'Persistence nullability is `prop: T | null`: disallow `prop?: T | null`, and optionally any optional non-relation column',
      category: 'Best Practices',
      recommended: true,
    },
    messages: {
      optionalNullable:
        "'{{name}}' is optional and nullable. Use '{{name}}: T | null': TypeORM reads NULL as null, and inserts accept missing keys through InsertRow.",
      optionalColumn:
        "'{{name}}' is a column; columns are not optional. Use '{{name}}: T | null' for a nullable column or '{{name}}: T' for NOT NULL. Only relations (…Row / …Base) may be optional.",
    },
    schema: [
      {
        type: 'object',
        properties: {forbidOptionalColumns: {type: 'boolean'}},
        additionalProperties: false,
      },
    ],
  },

  create(context) {
    const forbidOptionalColumns =
      context.options[0]?.forbidOptionalColumns === true;

    function check(node) {
      if (!node.optional) return;
      const data = {name: propertyName(node)};

      if (
        forbidOptionalColumns &&
        node.type === 'TSPropertySignature' &&
        node.parent?.type === 'TSInterfaceBody' &&
        !isRelationType(node.typeAnnotation?.typeAnnotation)
      ) {
        context.report({node, messageId: 'optionalColumn', data});
        return;
      }

      if (hasNullMember(node.typeAnnotation)) {
        context.report({node, messageId: 'optionalNullable', data});
      }
    }

    return {
      TSPropertySignature: check,
      PropertyDefinition: check,
      TSAbstractPropertyDefinition: check,
    };
  },
};

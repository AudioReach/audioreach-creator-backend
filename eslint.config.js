/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import importPlugin from 'eslint-plugin-import';
import nodePlugin from 'eslint-plugin-n';
import securityPlugin from 'eslint-plugin-security';
import sonarjsPlugin from 'eslint-plugin-sonarjs';
import unicornPlugin from 'eslint-plugin-unicorn';
import promisePlugin from 'eslint-plugin-promise';
import prettierConfig from 'eslint-config-prettier';
import customRules from './eslint-rules/index.js';

/** Log calls whose `eventName` is not `<domain>.<operation>.<outcome>`. */
const logEventName =
  'CallExpression[callee.property.name=/^log(Verbose|Debug|Info|Warn|Error|Critical)$/] > ObjectExpression > Property[key.name="eventName"]';
const eventNameRules = [
  {
    selector: `${logEventName} > Literal[value!=/^[a-z][a-z0-9_]*\\.[a-z][a-z0-9_]*\\.[a-z][a-z0-9_]*$/]`,
    message:
      'eventName must be <domain>.<operation>.<outcome>: three lowercase, snake_case parts (design §6.3).',
  },
  {
    selector: `${logEventName} > TemplateLiteral`,
    message:
      'eventName must be a fixed name; put per-occurrence values in description (design §6.3).',
  },
];

/**
 * Persistence reads return plain data or BatchRead<T>, and throw on
 * infrastructure errors. Result<T> is for query and command handlers.
 * One option set for the core ports, one for the persistence package.
 */
const noResultInPersistencePorts = {
  patterns: [
    {
      group: ['**/shared/result/**'],
      message:
        'Persistence ports must not use Result; return plain data or BatchRead<T> and throw on errors.',
    },
  ],
};
const noResultInPersistence = {
  paths: [
    {
      name: '@arc/core',
      importNames: ['Result', 'RESULT_KIND', 'ResultKind'],
      message:
        'Persistence must not use Result; return plain data or BatchRead<T> and throw on errors.',
    },
  ],
};

/**
 * Areas already converted under item 2a, where the rule is an error so they
 * cannot regress. Paths are relative to PORTS_ROOT and PERSISTENCE_ROOT.
 */
const PORTS_ROOT = 'packages/core/src/application/ports/persistence';
const PERSISTENCE_ROOT =
  'packages/infrastructure/persistence/src/persistence-typeorm-sqllite';
const convertedPortAreas = [
  'query-services/link',
  'query-services/subgraph',
  'repositories/data-link',
  'repositories/control-link',
  'repositories/subgraph',
];
const convertedPersistenceAreas = [
  'queries/link',
  'queries/subgraph',
  'repositories/data-link',
  'repositories/control-link',
  'repositories/subgraph',
];

export default [
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/*.tsbuildinfo',
      '**/coverage/**',
      '**/.yarn/**',
      '**/build/**',
      'eslint.config.js',
      'eslint.id-naming.config.js',
      'eslint-rules/**',
      '**/jest.config.js',
      '**/jest.config.mjs',
      '**/jest.config.ts',
      '**/jest.*.js',
      '**/jest.*.mjs',
      'packages/api/scripts/typeorm-cli.cjs',
      // Test files
      '**/*.spec.ts',
      '**/*.test.ts',
      '**/tests/**',
      '**/test/**',
      // Scripts
      'scripts/**',
    ],
  },
  {
    linterOptions: {
      reportUnusedDisableDirectives: 'error',
    },
  },
  // Base configurations
  js.configs.recommended,
  ...tseslint.configs.recommended,
  ...tseslint.configs.recommendedTypeChecked,

  // Plugin recommended configurations
  importPlugin.flatConfigs.recommended,
  nodePlugin.configs['flat/recommended'],
  securityPlugin.configs.recommended,
  sonarjsPlugin.configs.recommended,
  unicornPlugin.configs['recommended'],
  promisePlugin.configs['flat/recommended'],

  // Main configuration
  {
    files: ['**/*.{js,ts,mjs,cjs}'],
    plugins: {
      custom: customRules,
    },
    languageOptions: {
      ecmaVersion: 2024,
      sourceType: 'module',
      globals: {
        console: 'readonly',
        process: 'readonly',
        Buffer: 'readonly',
        __dirname: 'readonly',
        __filename: 'readonly',
        global: 'readonly',
        module: 'readonly',
        require: 'readonly',
        exports: 'readonly',
      },
      parser: tseslint.parser,
      parserOptions: {
        ecmaVersion: 2024,
        sourceType: 'module',
        project: [
          './packages/core/tsconfig.eslint.json',
          './packages/infrastructure/fs/tsconfig.eslint.json',
          './packages/infrastructure/logger/tsconfig.eslint.json',
          './packages/infrastructure/persistence/tsconfig.eslint.json',
          './packages/api/tsconfig.eslint.json',
        ],
        tsconfigRootDir: import.meta.dirname,
      },
    },
    settings: {
      'import/resolver': {
        typescript: {
          alwaysTryTypes: true,
          noWarnOnMultipleProjects: true,
          project: [
            './packages/core/tsconfig.eslint.json',
            './packages/infrastructure/fs/tsconfig.eslint.json',
            './packages/infrastructure/persistence/tsconfig.eslint.json',
            './packages/api/tsconfig.eslint.json',
          ],
        },
        node: {
          extensions: ['.js', '.jsx', '.ts', '.tsx', '.json'],
        },
      },
      'import/parsers': {
        '@typescript-eslint/parser': ['.ts', '.tsx'],
      },
    },
    rules: {
      'custom/no-banned-keywords': 'error',
      'custom/no-api-property-example': 'error',

      // Error handling enforcement rules
      'custom/no-manual-status-codes': [
        'error',
        {
          allowedSuccessCodes: [200, 201, 204, 207],
          controllerPattern: '**/packages/api/src/presentation/**/*.ts',
        },
      ],

      'custom/no-controller-try-catch': [
        'error',
        {
          controllerPattern: '**/packages/api/src/presentation/**/*.ts',
        },
      ],

      'custom/enforce-http-exceptions': [
        'error',
        {
          controllerPattern: '**/packages/api/src/presentation/**/*.ts',
          allowedExceptions: [
            'BadRequestException',
            'NotFoundException',
            'UnauthorizedException',
            'ForbiddenException',
            'ConflictException',
            'ValidationException',
            'InternalServerErrorException',
            'NotImplementedException',
            'UnprocessableEntityException',
          ],
        },
      ],

      'custom/enforce-response-dto-naming': [
        'error',
        {
          controllerPattern:
            '**/packages/api/src/presentation/**/*.controller.ts',
          exemptTypes: [
            'BaseComponentDto', // Generic base class used in non-response contexts; reviewed and intentionally exempt
          ],
        },
      ],

      'custom/no-raw-persistence-queries': [
        'error',
        {
          persistencePattern: 'persistence',
        },
      ],

      'custom/no-query-services-in-command-handler': [
        'error',
        {
          handlerPattern: '**/packages/core/src/application/**/*.handler.ts',
        },
      ],
      'custom/handler-must-implement-interface': [
        'error',
        {
          handlerPattern: '**/packages/core/src/application/**/*.handler.ts',
        },
      ],
    },
  },

  // DTOs and read models must identify whether IDs are database or file-format IDs.
  {
    files: [
      '**/packages/*/src/**/*.dto.ts',
      '**/packages/*/src/**/*-dto.ts',
      '**/packages/*/src/**/*-read-model.ts',
    ],
    rules: {
      'custom/no-ambiguous-id-fields': [
        'error',
        {
          exemptFields: [
            'projectId',
            'aliasId',
            'usecaseAliasId',
            'changeId',
            'clientId',
            'codecId',
            'heapId',
            'sessionId',
            'commitId',
            'userId',
            'byId',
            'groupId',
            'aggregateId',
            'linkedEntityGroupId',
            'lastReservedId',
            'ipcTxId',
            'ipcRxId',
            'HeapId',
            // OpenTelemetry service.instance.id values: UUIDs, not system IDs.
            'serviceInstanceId',
            'clientInstanceId',
            'serverInstanceId',
          ],
        },
      ],
    },
  },

  // DTO transport contracts serialize every system ID as a decimal string.
  {
    files: [
      '**/packages/core/src/**/*-dto.ts',
      '**/packages/core/src/**/*.dto.ts',
      '**/packages/api/src/**/*.dto.ts',
      '**/packages/api/src/presentation/rest/common/swagger-doc/dto-examples/**/*.ts',
    ],
    rules: {
      'custom/dto-system-ids-are-strings': 'error',
    },
  },

  // Files with intentional bare 'id' — opaque stable key, not a domain entity ID.
  {
    files: [
      '**/packages/api/src/presentation/rest/common/dto/api-response/api-fix-option.dto.ts',
      '**/packages/api/src/presentation/rest/common/dto/usecase/usecase-alias.dto.ts',
    ],
    rules: {
      'custom/no-ambiguous-id-fields': [
        'error',
        {exemptFields: ['id', 'projectId']},
      ],
    },
  },

  // Test files configuration
  {
    files: [
      '**/*.spec.ts',
      '**/*.test.ts',
      '**/test/**/*.ts',
      '**/tests/**/*.ts',
    ],
    rules: {
      // TypeScript strict rules - relaxed for testing
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-unsafe-argument': 'off',
      '@typescript-eslint/no-unsafe-assignment': 'off',
      '@typescript-eslint/no-unsafe-call': 'off',
      '@typescript-eslint/no-unsafe-member-access': 'off',
      '@typescript-eslint/no-unsafe-return': 'off',
      '@typescript-eslint/no-non-null-assertion': 'off',
      '@typescript-eslint/unbound-method': 'off',
      '@typescript-eslint/require-await': 'off',

      // SonarJS rules - relaxed for testing
      'sonarjs/no-duplicate-string': 'off',
      'sonarjs/cognitive-complexity': 'off',
      'sonarjs/no-useless-catch': 'off',

      // Unicorn rules - relaxed for testing
      'unicorn/no-array-for-each': 'off',
      'unicorn/no-null': 'off',
      'unicorn/prevent-abbreviations': 'off',

      // Security and other rules
      'security/detect-object-injection': 'off',
      'no-console': 'off',
      'no-useless-catch': 'off',
    },
  },

  // Configuration files
  {
    files: ['*.config.{js,ts}', '*.conf.{js,ts}'],
    ...tseslint.configs.disableTypeChecked,
    rules: {
      'import/no-default-export': 'off',
      '@typescript-eslint/no-var-requires': 'off',
    },
  },

  // Standalone Node CLI scripts are not part of the package TypeScript projects.
  // Keep syntax and regular lint rules enabled; only skip type-aware linting.
  {
    ...tseslint.configs.disableTypeChecked,
    files: ['.ai/agents-configuration/model-tiering/*.mjs'],
  },

  // Main entry files and CLI scripts
  {
    files: [
      '**/main.ts',
      '**/index.ts',
      '**/scripts/**/*.ts',
      // Setup needs explicit exit codes and must not install after --list or --remove.
      '.ai/agents-configuration/model-tiering/setup.mjs',
    ],
    rules: {
      'unicorn/no-process-exit': 'off',
      'n/no-process-exit': 'off',
    },
  },

  // TypeScript-specific rules
  {
    files: ['**/*.ts'],
    rules: {
      // Disabled: Node plugin doesn't understand TypeScript imports. Using import/no-unresolved instead.
      'n/no-missing-import': 'off',
      // Disabled: Too many false positives for safe array access patterns used by major style guides
      'security/detect-object-injection': 'off',
      // Disabled: Allow TODO comments in development/placeholder code
      'sonarjs/todo-tag': 'off',
      // Disabled: Allow abbreviations in variable names for better readability
      'unicorn/prevent-abbreviations': 'off',
      // Disabled: Switch case braces are not required for our codebase style
      'unicorn/switch-case-braces': 'off',
      // Disabled: Prefer explicit if-else over ternary for better readability
      'unicorn/prefer-ternary': 'off',
      // Disabled: TypeError should only be used for JavaScript type errors, not data validation errors
      'unicorn/prefer-type-error': 'off',
      // Disabled: Allow null where it has semantic meaning (e.g., database NULL, explicit absence)
      'unicorn/no-null': 'off',
      // Disabled: Negated conditions are often clearer for early-return guard patterns
      'unicorn/no-negated-condition': 'off',
      // Configure unused vars to ignore parameters/variables prefixed with underscore
      '@typescript-eslint/no-unused-vars': [
        'error',
        {
          argsIgnorePattern: '^_',
          varsIgnorePattern: '^_',
        },
      ],
    },
  },

  // Orchestration infrastructure files - allow 'any' type for CQRS framework code
  {
    files: ['**/orchestration/**/*.ts'],
    rules: {
      // Disabled: CQRS infrastructure code needs flexible typing for dynamic handler creation and dispatch
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-unsafe-assignment': 'off',
      '@typescript-eslint/no-unsafe-argument': 'off',
      '@typescript-eslint/no-unsafe-call': 'off',
      '@typescript-eslint/no-unsafe-return': 'off',
      '@typescript-eslint/no-unsafe-member-access': 'off',
    },
  },

  // Entity schema files - allow unsafe assignment and explicit any for TypeORM schema definitions
  {
    files: ['**/entity-schema/**/*.ts'],
    rules: {
      // Disabled: TypeORM entity schemas require flexible typing for database column definitions
      '@typescript-eslint/no-unsafe-assignment': 'off',
      // Disabled: TypeORM transformers and schema definitions need explicit any for type flexibility
      '@typescript-eslint/no-explicit-any': 'off',
      // Disabled: TypeORM transformers need to return any type for database compatibility
      '@typescript-eslint/no-unsafe-return': 'off',
      // Disabled: Allow unknown types in template literals for error logging
      '@typescript-eslint/restrict-template-expressions': 'off',
      // Disabled: TypeORM entity schemas often use unsafe operations for data transformation
      '@typescript-eslint/no-unsafe-call': 'off',
      '@typescript-eslint/no-unsafe-argument': 'off',
      '@typescript-eslint/no-unsafe-member-access': 'off',
      // Disabled: Type assertions are necessary for TypeORM's dynamic typing with unknown values
      '@typescript-eslint/no-unnecessary-type-assertion': 'off',
      // Disabled: Pure utility functions are safe to pass as unbound methods
      '@typescript-eslint/unbound-method': 'off',
      // Disabled: Allow null in database schemas where it's semantically correct
      'unicorn/no-null': 'off',
      // Disabled: Allow crypto import without node: protocol for compatibility
      'unicorn/prefer-node-protocol': 'off',
      // Disabled: Allow static-only classes for utility purposes in database schemas
      'unicorn/no-static-only-class': 'off',
    },
  },

  // Database infrastructure files - allow null for database semantics
  {
    files: [
      '**/infrastructure-wrapper/database/**/*data-source-provider.ts',
      '**/infrastructure-wrapper/database/**/node-blob-converter.ts',
      '**/infrastructure-wrapper/persistence/**/typeorm-unit-of-work.ts',
    ],
    rules: {
      // Disabled: null is semantically correct for database NULL values and singleton patterns
      'unicorn/no-null': 'off',
    },
  },

  // TypeORM migrations use raw queryRunner.query() by design
  {
    files: ['**/migrations/**/*.ts'],
    rules: {
      'custom/no-raw-persistence-queries': 'off',
    },
  },

  // Swagger documentation files - allow dynamic file system operations
  {
    files: ['**/presentation/rest/common/swagger-doc/**/*.ts'],
    rules: {
      // Disabled: Swagger generation may require file system operations with dynamic paths
      'security/detect-non-literal-fs-filename': 'off',
    },
  },

  // File system infrastructure files - allow dynamic file system operations
  {
    files: ['**/*.ts'],
    rules: {
      // Disabled: File system adapter requires dynamic paths from function parameters
      'security/detect-non-literal-fs-filename': 'off',
    },
  },

  // Deprecated APIs are reported, not blocking.
  {
    files: ['**/*.ts'],
    rules: {
      '@typescript-eslint/no-deprecated': 'warn',
      // Duplicates no-deprecated, which reports the same calls as warnings.
      'sonarjs/deprecation': 'off',
    },
  },

  // Log event names (design §6.3). Each warning is a name still to be
  // renamed; areas already renamed are errors.
  {
    files: ['**/*.ts'],
    rules: {
      'no-restricted-syntax': ['warn', ...eventNameRules],
    },
  },
  {
    files: [
      'packages/core/src/application/usecase-designer/use-case-creator/**/*.ts',
      'packages/core/src/application/orchestration/command-bus.ts',
    ],
    rules: {
      'no-restricted-syntax': ['error', ...eventNameRules],
    },
  },

  // Entity names in logs (logging entity-names design, R1): a description
  // names an entity through EntityNamer, not by its systemId. A warning, so
  // existing logs are reported but do not fail the build; each is converted
  // with its area.
  {
    files: ['**/*.ts'],
    rules: {
      'custom/no-system-id-in-log-description': 'warn',
    },
  },

  // Issues are IssueFacts rendered by IssueRenderer (human-readable logging
  // and errors design). A warning, so existing legacy issues are reported but
  // do not fail the build; each is converted with its area. The legacy
  // factory itself is not reported; its callers are.
  {
    files: ['**/*.ts'],
    ignores: ['packages/core/src/shared/issues/factories.ts'],
    rules: {
      'custom/issues-through-renderer': 'warn',
    },
  },

  // Layer boundaries inside core (design §5.7): domain and shared never
  // depend on the layers above them.
  {
    files: ['packages/core/src/domain/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['**/application/**'],
              message: 'domain must not import application.',
            },
            {
              group: [
                '@arc/api',
                '@arc/persistence',
                '@arc/fs',
                '@arc/logger',
                '**/infrastructure/**',
                '**/api/**',
                'typeorm',
                'express',
              ],
              message:
                'domain must not import infrastructure, API or framework packages.',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['packages/core/src/shared/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['**/application/**', '**/domain/**'],
              message: 'shared must not import application or domain.',
            },
          ],
        },
      ],
    },
  },
  // No Result in persistence (see noResultInPersistence above).
  // TODO(item 2a): switch to 'error' once every service is converted, then
  // delete the converted-areas blocks below.
  {
    files: [`${PORTS_ROOT}/**/*.ts`],
    rules: {'no-restricted-imports': ['warn', noResultInPersistencePorts]},
  },
  {
    files: ['packages/infrastructure/persistence/src/**/*.ts'],
    rules: {'no-restricted-imports': ['warn', noResultInPersistence]},
  },
  // Converted areas: an error, so they cannot regress. Add each area to
  // convertedPortAreas / convertedPersistenceAreas as it converts.
  {
    files: convertedPortAreas.map(area => `${PORTS_ROOT}/${area}/**/*.ts`),
    rules: {'no-restricted-imports': ['error', noResultInPersistencePorts]},
  },
  {
    files: convertedPersistenceAreas.map(
      area => `${PERSISTENCE_ROOT}/${area}/**/*.ts`,
    ),
    rules: {'no-restricted-imports': ['error', noResultInPersistence]},
  },

  // Persistence types: a nullable column is `prop: T | null`, never
  // `prop?: T | null`. TypeORM reads NULL as null; read mappers turn it into
  // undefined for the domain (row null -> `?? undefined` -> domain undefined).
  {
    files: ['packages/infrastructure/persistence/src/**/*.ts'],
    rules: {'custom/persistence-nullable-column': 'error'},
  },
  // Entity-schema row types: a column is never optional (`prop: T | null`
  // for a nullable column, `prop: T` for NOT NULL). Only relations
  // (…Row / …Base) may be optional, since they are present only when joined.
  {
    files: ['packages/infrastructure/persistence/src/**/entity-schema/**/*.ts'],
    rules: {
      'custom/persistence-nullable-column': [
        'error',
        {forbidOptionalColumns: true},
      ],
    },
  },

  // Prettier integration - must be last
  prettierConfig,
];

# AudioReach Creator Backend

Open-source backend framework for managing AudioReach audio processing database files (.awsp, .acdb)
and serving a REST API for audio graph design operations. BSD-3-Clause, Qualcomm.

## Architecture

**Hexagonal (Ports & Adapters) + CQRS + DDD.** Dependencies always point inward:

```
packages/api  (NestJS, controllers, DTOs)
     ↓
packages/core  (domain + application layer — ZERO framework dependencies)
     ↑
packages/infrastructure/persistence  (TypeORM / SQLite)
packages/infrastructure/fs           (file reading, worker pool)
```

**The cardinal rule: `packages/core` must never import NestJS, TypeORM, or any Node.js API.**
Core depends only on `zod` and `uuid`. (`class-validator` / `class-transformer` were added by mistake and are being removed.)

## Package Responsibilities

| Package | Import name | What it owns |
|---------|-------------|-------------|
| `packages/core` | `@arc/core` | Domain entities, CQRS infrastructure, port interfaces, file-parsing orchestration |
| `packages/api` | `@arc/api` | NestJS controllers, DTOs, exception filters, `ArcCqrsModule` wiring |
| `packages/infrastructure/persistence` | `@arc/persistence` | TypeORM schemas, repository implementations, migrations, query services |
| `packages/infrastructure/fs` | `@arc/fs` | `NodeFileReaderAdapter`, `NodeWorkerPoolAdapter`, `NodeProfilerAdapter` |

## CQRS Conventions

**All commands extend `BaseCommand`, all queries extend `BaseQuery`** (auto-generates UUID + timestamp).

**Manual handler registration** (no reflect-metadata — React Native / cross-platform compatibility):
- New command handler → register in `CommandHandlerRegistry.registerAllCommandHandlers()`
- New query handler → register in `QueryHandlerRegistry.registerAllQueryHandlers()`
- Both files: `packages/core/src/application/orchestration/cqrs/registries/`

**Naming pattern for feature operations:**
```
packages/core/src/application/<feature>/<operation>/
  <operation>.command.ts   or  <operation>.query.ts
  <operation>.handler.ts
```

**Transaction management is owned by the handler, not the bus.**
The `CommandBus` creates a `UnitOfWork` and passes it to the handler. The handler decides when to `startTransaction()`, `commit()`, and `rollback()`. CommandBus auto-rolls back if a transaction is still open after the handler returns, as a safety net.

**QueryBus** is stateless: no UoW, no transaction. Query handlers receive `QueryServices` only.

## Port Interfaces (defined in core, implemented in infrastructure)

| Port | Impl | Purpose |
|------|------|---------|
| `FileReaderPort` | `NodeFileReaderAdapter` | Read .awsp / .acdb from disk |
| `WorkerPoolPort` | `NodeWorkerPoolAdapter` | Parallel binary parsing |
| `ProfilerPort` | `NodeProfilerAdapter` | Stage-level perf tracking |
| `IdGenerationPort` | `EntityIdServiceRegistry` | DB-backed sequential IDs |
| `UnitOfWorkFactory` | `createTypeOrmUnitOfWorkFactory` | Per-command QueryRunner lifecycle |

## Domain Model

**Aggregate identification rule:** Any entity class that sits directly under a folder named after it (e.g., `spf-module-definition/aggregate/spf-module-definition.ts`) is an aggregate root. Supporting entities are kept in a nested `entities/` folder under that aggregate's directory.

**Known aggregates include:**
- `Project`, `Usecase`, `Subgraph`
- `SpfModule`, `Container`, `Subsystem`
- `DataLink`, `ControlLink`
- `SpfModuleDefinition`, `KeyDefinition`, `TagDefinition`
- (and others following the same folder convention in `packages/core/src/domain/entities/`)

All domain entities extend `BaseEntity<TJson>` from `packages/core/src/domain/entities/common/base-entity.ts`.

## File Upload Flow (the main implemented workflow)

```
POST /arc-api/v1/projects/offline/upload-files
  → OpenFileCommand (CommandBus)
  → OpenFileHandler
      Phase 1 (transactional): create Project record
      Phase 2 (continue-on-error): UploadFileOrchestrator
        → AcdbFileOrchestrator  (parse calibration DB)
        → AwspFileOrchestrator  (parse workspace, uses worker pool)
        → EntityBuilderService  (build domain entities, no systemIds yet)
        → BulkImportRepository  (insert; ForeignKeyMapper maps naturalKey → systemId)
```

## ESM Module System

All imports in source files use `.js` extensions (TypeScript ESM / NodeNext requirement):
```typescript
import {CommandBus} from './command-bus.js';   // correct
import {CommandBus} from './command-bus';        // wrong — will fail at runtime
```

## Tooling

- **Package manager:** pnpm ≥10.0.0
- **Build orchestration:** Turbo (incremental, cached)
- **Test runner:** Jest 29 with ts-jest
- **Node.js:** ≥22.0.0

```bash
pnpm run build            # build all packages (Turbo)
pnpm run start:dev        # NestJS hot-reload dev server
pnpm test                 # all tests (unit + integration + e2e)
pnpm run lint             # ESLint
pnpm run format           # Prettier

# Per-package (build:persistence and build:fs also exist)
pnpm run build:core
pnpm run build:api
pnpm --filter @arc/core run test:unit          # core, api, persistence and fs each have test:unit and test:integration
pnpm --filter @arc/persistence run test:integration
pnpm --filter @arc/api run test:e2e            # @arc/api only

# Database
pnpm run migration:run
pnpm run migration:revert
pnpm run migration:show
```

## Database Migration Workflow

**Until an external release milestone, all schema changes use a single regenerated migration — never hand-write migration files.**

### Steps every time a TypeORM entity schema changes

1. **Update the entity schema** in `packages/infrastructure/persistence/src/persistence-typeorm-sqllite/entity-schema/`.

2. **Build** so the TypeORM CLI can see the updated schema:
   ```bash
   pnpm run build
   ```

3. **Delete the current migration file** (there is always exactly one, named `initial-create`):
   ```bash
   rm packages/infrastructure/persistence/src/persistence-typeorm-sqllite/migrations/<timestamp>-initial-create.ts
   ```

4. **Generate a new migration** using the CLI with the fixed name `initial-create`:
   ```bash
   pnpm run migration:gen ./packages/infrastructure/persistence/src/persistence-typeorm-sqllite/migrations/initial-create
   ```
   TypeORM will create `<new-timestamp>-initial-create.ts` automatically.

5. **Post-process the generated file** — two edits always required:
   - Add the Qualcomm copyright header at the top:
     ```typescript
     /*
      * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
      * SPDX-License-Identifier: BSD-3-Clause
      */
     ```
   - Change the import to use `type`:
     ```typescript
     import type {MigrationInterface, QueryRunner} from 'typeorm';
     ```

6. **Update `migration-index.ts`** to point to the new timestamp:
   ```typescript
   // packages/infrastructure/persistence/src/persistence-typeorm-sqllite/migration-index.ts
   import {InitialCreate<new-timestamp>} from './migrations/<new-timestamp>-initial-create.js';
   export const migrations = [InitialCreate<new-timestamp>];
   ```

### Rules
- Always use `pnpm run migration:gen` — never hand-write migration SQL.
- Always use the name argument `initial-create` so the class is named `InitialCreate<timestamp>`.
- Always delete the old migration file before generating — there is only ever one migration file.
- If you hand-wrote a migration file by mistake, delete it and follow this workflow instead.

### Logging DB migration workflow (`@arc/logger`)

The same single-migration rule applies to `logging.db`. Use `pnpm run migration:gen:logging` — never hand-write.

**Steps every time `LogEntrySchema` changes:**

1. **Update the schema** in `packages/infrastructure/logger/src/entity-schema/log-entry.schema.ts`.

2. **Build:**
   ```bash
   pnpm run build
   ```

3. **Delete the current migration file** (there is always exactly one, named `create-log-entries`):
   ```bash
   rm packages/infrastructure/logger/src/migrations/<timestamp>-create-log-entries.ts
   ```

4. **Generate a new migration:**
   ```bash
   pnpm run migration:gen:logging ./packages/infrastructure/logger/src/migrations/create-log-entries
   ```
   TypeORM will create `<new-timestamp>-create-log-entries.ts` automatically.

5. **Post-process the generated file** — two edits always required:
   - Add the Qualcomm copyright header at the top:
     ```typescript
     /*
      * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
      * SPDX-License-Identifier: BSD-3-Clause
      */
     ```
   - Change the import to use `type`:
     ```typescript
     import type {MigrationInterface, QueryRunner} from 'typeorm';
     ```

6. **Update `logging-migration-index.ts`** to point to the new timestamp:
   ```typescript
   // packages/infrastructure/logger/src/migrations/logging-migration-index.ts
   import {CreateLogEntries<new-timestamp>} from './<new-timestamp>-create-log-entries.js';
   export const loggingMigrations = [CreateLogEntries<new-timestamp>];
   ```


## Test Structure

| Type | Location | Tools |
|------|----------|-------|
| Unit | `packages/core/tests/unit/`, `packages/api/tests/unit/`, `packages/infrastructure/persistence/tests/unit/` | Jest, mocks and fakes (`packages/core/tests/helpers/`) |
| Integration | `packages/infrastructure/persistence/tests/integration/`, `packages/core/tests/integration/` | Jest, in-memory SQLite |
| E2E | `packages/api/tests/e2e/` | Jest, Supertest |

E2E fixtures: `packages/api/tests/e2e/fixtures/` (`.awsp` and `.acdb` sample files)

**Testing rules (summary).** Before writing a test, check what existing tests already cover. Each behaviour has an owning test level; repeat a scenario at another level only when that level gives different evidence (persisted state, the status code a client sees). Write tests with the code by default. Defer a test only when it depends on internals likely to change in review, and record why and when it will be written. Bug regression tests, data-integrity and rollback tests, and contract status codes are never deferred. Do not write tests that only restate what TypeScript already checks. Full rules, the level for each kind of code, and verification commands: `.ai/context/testing.md`.

## Implemented vs Planned Endpoints

Implemented (✅):
- `POST /arc-api/v1/projects/offline/upload-files`
- `GET /arc-api/v1/projects/:id/usecases/allUsecases`
- `POST /arc-api/v1/projects/:id/usecases/components/get`

All other endpoints exist in controllers but return "not implemented". Do not assume they work.

## Known Issues / Open TODOs

1. **Handler registries import every handler directly** — violates OCP. The `// To Do` comment in both registry files describes the fix: move registrations into per-feature `register.ts` files.

2. **`QueryHandler.handle` is synchronous in the interface** — will break when any query handler needs async DB access. Fix: change return type to `Promise<TResponse>`.

3. **`QueryBus` has no logging** — unlike `CommandBus`. Should add `Logger` dependency.

4. **`createHandler()` returns `any` in both buses** — type safety hole.

5. **`TypeOrmUnitOfWork.isInTransaction()`** tracks state with a local flag instead of `queryRunner.isTransactionActive`.

6. **`class-validator` / `class-transformer` in `@arc/core`** — being removed and replaced with `zod`. Do not add new usages.

## Decision Principles (Ordered by Priority)

1. Pragmatism over architectural purity (time, legacy, migration cost matter)
2. Explicit trade-offs (alternatives, pros/cons, risks, rationale)
3. Avoid over-engineering unless driven by a concrete requirement
4. Preserve stateless HTTP semantics
5. Prefer explicit contracts (DTO validation, invariants, idempotency)
6. Do not bypass CQRS. Exception: log reads. Logs are operational data, not domain data, so `@arc/logger` owns the read contract (`LogQueryService`) and the API logging controller calls it directly, the same way `POST /logs` calls `ClientLogWriter`. Core keeps only the write side (`Logger`, `LogData`, `LogLevel`).
7. Do not couple domain logic to NestJS, TypeORM, or worker implementations

## Standards (Apply When Relevant)

- HTTP semantics & status codes (RFC-aligned: safety, idempotency, caching)
- Twelve-Factor configuration principles (env-driven config)
- Security hygiene: input validation, safe error handling, abuse controls (OWASP reference)

## Citation Policy

Cite official or credible sources only when they directly inform the decision (NestJS docs, TypeORM docs, HTTP RFCs, Twelve-Factor, OWASP). Otherwise, label guidance as "pragmatic recommendation."

## Logging Convention

Structured logging via the `Logger` port with `LogData`. Every log call includes `eventName`, `description`, `component`, and `tag`. Error calls also include `error: Error`; wrap a non-`Error` value in `new Error(...)`. `timestamp` is optional and defaults to the time of the call; pass it only for an event that happened earlier. Do not pass `projectId` or the producer: infrastructure adds them from the request context.

**Event names:** `eventName` is a fixed `<domain>.<operation>.<outcome>` name: three lowercase parts, snake_case within a part (e.g. `command.transaction.rollback_failed`). Never build it from a template literal; per-occurrence values such as IDs go in `description`. A lint rule (`no-restricted-syntax` in `eslint.config.js`) reports names that do not follow this.

**ID logging rule:** All entity IDs must be logged in hex using `BinaryUtils.toHexString()`. This applies to `systemId` and any natural-key ID field (e.g. `subgraphId`, `containerId`, `moduleId`). Always pair the hex ID with a human-readable identifier (alias, name) when available:
```typescript
`Module '${module.alias ?? 'unknown'}' (${BinaryUtils.toHexString(module.systemId)})`
`Container (${BinaryUtils.toHexString(container.containerId)})`
```

## Issue Convention

An issue is an error or warning returned to the client. Producers return an `IssueFact` with a code, entity references (`{entityType, systemId}`), and params, but no text. `IssueRenderer` writes the text from `issue-templates.ts`, once, inside the unit of work, before commit or rollback. Never write a `systemId` into an issue message, and do not add new `LegacyIssue` or `IssueFactory` producers. To add an issue, or to convert a legacy one, use the `add-issue` skill (`.ai/skills/add-issue/`).

## Code Conventions

Apply these to all code you write or modify.

1. **Issues:** for client-facing errors and warnings, use the `add-issue` skill (see Issue Convention). Do not add `IssueFactory` or `LegacyIssue` producers.
2. **Derive types from const objects; do not repeat string unions.**
   ```typescript
   // wrong
   status: 'STAGED' | 'UNSTAGED' | 'PARTIAL';
   // right
   export const PendingChangeStatus = {STAGED: 'STAGED', UNSTAGED: 'UNSTAGED', PARTIAL: 'PARTIAL'} as const;
   export type PendingChangeStatus = (typeof PendingChangeStatus)[keyof typeof PendingChangeStatus];
   ```
   If no such object exists and more than two callers would benefit, introduce one.
3. **Prefer TypeORM QueryBuilder, repository methods, or the entity manager over raw SQL.** Raw SQL is acceptable for complex aggregations or where profiling justifies it; say why in a comment.
4. **No `_` prefix on private members.** Use `private` or `#`. This applies to new code and to any `_` member you touch.

## How We Work (task routing)

**First, follow an explicit request, in both directions.** If the developer names a workflow ("design this", "write an HLD", "use deliver"), use it even when the task looks small. For a small design, ask whether they want a file or a short chat summary unless they already specified the format. "Just do it" skips the agent's design step; briefly identify any affected contract, then follow the request. The developer decides whether external review is needed. The agent may recommend review but does not impose an architect meeting, doc-first PR or reviewer-metadata gate.

**Legacy workflow.** `brainstorming`, `writing-plans` and `executing-plans` run only when the developer names one, asks for the old workflow, or asks to execute an existing plan in `docs/<feature>/plans/`. Once started, finish on the legacy skills: each one's hand-off to the next counts as the developer's explicit request, so do not switch to `design` or `deliver` midway unless the developer asks.

Otherwise, choose the lightest workflow that fits the task. Judge by architectural impact, not by size. Ask three questions in order:

Investigate existing code and agreed contracts before adding ceremony. Questions
the code answers do not by themselves require a design stage or file. With no
explicit design request or unagreed tripwire, use direct work or `deliver` as
appropriate; multi-step implementation alone does not require a design document.

1. **Is what to build unclear?** Ask a small batch about the current uncertainty, each with your proposed answer, and mark which ones block you. Wait for the developer's reply and resolve follow-ups before moving on. Do not ask questions the codebase already answers. When using `design`, follow its sequential framing and approach stages; never combine both question rounds in one response.
2. **Does it cross an architectural tripwire?** Use the `design` skill before writing code. A tripwire is a change to a contract or decision that has not been agreed yet:
   - changes a core port interface, or adds a dependency to `@arc/core`
   - changes the REST contract of an existing endpoint (paths, request or response shape, status codes), or adds an endpoint whose contract has not been agreed
   - changes an existing issue code, its severity, or its HTTP status mapping
   - changes aggregate boundaries, edit scope, or `edit_actions` semantics
   - changes CQRS, unit-of-work, or transaction semantics
   - adds a new cross-cutting mechanism, or a schema change that affects other features
   - contradicts a decision marked `Agreed` in a design doc

   These are **not** tripwires: restoring behaviour that was already agreed (a bug fix, even one the client notices), implementing a contract that is already agreed, and adding a new issue through the `add-issue` skill (its interview covers the issue's design).

   Changing an existing issue's code, severity, or HTTP status is a tripwire even though `add-issue` will implement it: run `design` first, then use `add-issue` once the change is agreed. Clients depend on released codes and statuses.
   Once the design is ready, ask whether the developer wants review first or implementation. If review is requested, record it as pending and stop with a handoff. An explicit "start implementation" authorizes the current design; record that decision in the existing document's Status/Review lines without inventing external review. For a small chat-only design, carry the approved scope, decisions and checks in a concise handoff instead of forcing a file. If the developer identifies a design and authorizes implementation but its status is stale, reconcile the record from that instruction; do not demand reviewer names or PR numbers. Clarify only real scope conflicts or unresolved decisions, and never infer approval from silence.
3. **Is it more than one reviewable change?** Use the `deliver` skill. It cuts the work into slices and keeps `docs/<feature>/progress.md` so work can resume in a new session.

**When a skill applies, load it as your first step**, before you read code, ask questions, or propose a plan. The skill holds the checks that a summary from memory leaves out: approval status, the question format, git reconciliation on resume.

If none of these apply (bug fix, small change in an established pattern), do the work directly: read the relevant code, make the change, add or adjust the tests that own the behaviour, run the checks (narrow first), and report what changed and what was not tested. **A bug fix starts with a regression test that fails before the fix**, even when the code has no test file yet: create one at the owning level (`.ai/context/testing.md`). The test is the reviewer's evidence that the bug existed and is gone, and it stops the bug coming back; a fix without one is not finished. This is not scope creep.

**Re-route when the task changes.** If a tripwire appears mid-task, stop and say so before continuing. If a task turns out smaller than expected, drop the ceremony.

**Git write operations require explicit developer permission** (`add`, `commit`/amend, `push`, `stash`, `reset`, `rebase`, `merge`, `restore`, `clean`, branch/tag/worktree changes). If the intended operation and scope are not already authorized, explain the commands and affected files/branch/commit, ask for permission, and wait. A clear developer request or an approved command sequence counts as permission; do not ask again unless the operation or scope changes. A commit/amend request includes staging the agreed files, but does not authorize a push or unrelated history changes. Approval of code or a design alone is not permission for git writes. Preserve unrelated work and respect role/tool permissions. Read-only git inspection does not require this approval.

To resume work in a new session, load the `deliver` skill first, then follow its resume steps from `docs/<feature>/progress.md`. Those steps include checking git for work that `progress.md` does not explain.

## Swagger

API docs auto-generated: `pnpm run generate:swagger` → `docs/swagger-api.json`
Dev server: `http://localhost:3000/api/docs`

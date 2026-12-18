<!--
 Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 SPDX-License-Identifier: BSD-3-Clause
-->

# Validation Rules — Low Level Design

**Framework Design:** [`../validation-framework-design.md`](../validation-framework-design.md)

---

## Table of Contents

1. [Scope](#1-scope)
2. [Validation Ownership Model](#2-validation-ownership-model)
3. [Validation Framework — High-Level Workflow](#3-validation-framework--high-level-workflow)
4. [REST Endpoint Support](#4-rest-endpoint-support)
5. [Infrastructure Prerequisites](#5-infrastructure-prerequisites)
6. [Context Profile Changes](#6-context-profile-changes)
7. [Rule Designs — Module Rules](#7-rule-designs--module-rules)
8. [Rule Designs — Container Rules](#8-rule-designs--container-rules)
9. [Rule Designs — Link Rules](#9-rule-designs--link-rules)
10. [Rule Designs — Subgraph Rules](#10-rule-designs--subgraph-rules)
11. [P2/P3 Rule Catalog](#11-p2p3-rule-catalog)
12. [Fix Command Catalog](#12-fix-command-catalog)
13. [Rule Registration](#13-rule-registration)
14. [Testing Strategy](#14-testing-strategy)

---

## 1. Scope

### 1.1 Purpose

Define the low-level design for all validation rules in the ARC Creator validation framework. The framework infrastructure (engine, orchestrator, context builder, preferences, fix dispatch) is already designed and partially implemented. This document covers the rule catalog, context profile extensions, infrastructure gaps to close, and fix-command schemas.

### 1.2 Already Implemented

`ARC-MOD-001` (`MissingDefinitionRule`) has a stub implementation in `packages/core/src/domain/validation/rules/module/missing-definition.rule.ts`. It is deleted: ARC-MOD-001 becomes an upload issue reported by the module builder (§7.1).

### 1.3 Excluded

Deprecated switch validations (`SwitchValidation`, `SwitchCtrlLinksValidation`) are out of scope.

### 1.4 Code Naming Convention

Each rule maps to exactly one check. Two ARC codes are never the same check.

- **ARC code** — primary identifier used in the implementation. Format: `ARC-<CATEGORY>-<NNN>`.
- **QACT legacy code** — reference to the original QACT error/warning code (e.g., `E133`, `W108`). Kept for traceability only; not present in implementation code.

### 1.5 Priority

P1 rules are implemented first. P2 and P3 rules are cataloged in §11 with "TODO — future phase" markers. P2/P3 groups columns will be expanded to the detailed format before those rules are implemented.

---

## 2. Validation Ownership Model

Each validation has two independent dimensions.

**Dimension 1 — WHEN it runs**

| Group | When | Who decides what runs | Execution model |
|---|---|---|---|
| `UPLOAD_FILE` | During file upload, after the entities a rule checks are built and before they are inserted — entities are in memory | The upload orchestrator — calls the upload rules directly on the built entities (§5.9.5) | Batch |
| `SESSION_UPDATE` | During a user edit, inside a command handler, before the handler persists | Each handler — calls only the rules relevant to its operation | Per-handler, selective |
| `SAVE_FILE` | During save-file, after all edits, before final persistence | `ValidationEngine` — runs all rules declaring this group | Batch |

> **`SESSION_UPDATE` is a conceptual label only** — it is not a `ValidationRuleGroup` enum value and is not processed by `ValidationEngine`. Handlers call rules directly with a minimal inline context; no group constant is needed.

> **Upload-time issues** are described in §5.9.

> **`SAVE_FILE` vs DB constraint:** If a DB foreign-key constraint enforces the same invariant a rule checks, that rule does not need to be in the `SAVE_FILE` group — the DB constraint serves as the final gate at INSERT time. The Core rule is still required for `SESSION_UPDATE`; only `SAVE_FILE` can be omitted. (Problems that a DB constraint rejects at upload are type 1 or type 3 upload issues, §5.9.1.)

**Dimension 2 — WHERE the check lives**

| Category | Where implemented | Role |
|---|---|---|
| **DB Constraint** | Database schema (migration) | Final gate — fires automatically on every `INSERT`/`UPDATE`. Transparent to the validation framework. Never a substitute for a Core rule. |
| **Core Validation** | `ValidationRule` in `core/domain/validation/rules/` | Primary mechanism for `UPLOAD_FILE` and `SAVE_FILE` groups. Can also be called by a handler for `SESSION_UPDATE`. |
| **Handler-specific** | Inside a command handler | Used for `SESSION_UPDATE` checks unique to one operation and never needed at upload or save time. |

**How context is built — the caller decides:**

- **`/validate` endpoint and Save File** → `ValidationContextBuilder.fromDb(fileSystemId, requiredEntityTypes)`
- **Upload File** → the upload orchestrator builds an `UploadValidationContext` from the built entities and calls the upload rules directly (§5.9.5). `fromEntities()` is not used.
- **Handler** → constructs a minimal context inline, calls the rule directly — no `ValidationContextBuilder` needed

### Representative Examples

| Validation | DB Constraint | Groups |
|---|---|---|
| **ARC-MOD-001** Missing Module Definition | FK on `definitionSystemId` | **Upload (type 1):** reported by the module builder when the definition cannot be found (§7.1)<br>**SESSION_UPDATE:** the add-module handler checks the definition exists |
| **Module–Container Compatibility** | None | **SESSION_UPDATE:** Handler constructs minimal context, calls rule directly<br>**SAVE_FILE:** Core rule via engine (`fromDb`) — no DB constraint, must run here |
| **Replace Module compatibility** | None | **SESSION_UPDATE:** Handler-specific check only; throws domain exception |

### Shared Implementation between Handlers and Validation Rules

**Case 1 — Rule called directly from the handler.** If the handler already has the relevant entities in scope, it constructs a minimal context inline and calls the rule:

```typescript
const context: ModuleValidationContext = {
  fileSystemId,
  preferences: EMPTY_PREFERENCES,
  modules: [newModule],
  definitions: new Map([[definition.systemId, definition]]),
  modulesBySystemId: new Map([[newModule.systemId, newModule]]),
  usecasesByModuleSystemId: new Map(),
};
const facts = new ZeroCkvMixRule().validate(context);   // issue facts (§5.8)
if (facts.length > 0) {
  const renderer = IssueRenderer.forUnitOfWork(this.uow);
  throw new DomainRuleViolationException(await renderer.render(facts));
}
```

The rule returns issue facts, so the handler renders them before throwing. `renderOrThrow()` (`application/issues/render-or-throw.ts`) does the same for a handler that builds a `Result<T, IssueFact>`.

**Case 2 — Rule and handler implemented separately.** Some validations cannot share implementation due to execution context. Example: in a batch set operation, validating one entry requires considering other entries in the same batch that are not yet in the DB. A Core rule using `fromDb()` would miss them. The handler must implement its own check aware of the full batch payload; the Core rule implements the DB-based check independently for save scenarios.

---

## 3. Validation Framework — High-Level Workflow

There are two validation flows:
- **Upload validation** (§3.1): problems are found while a file is uploaded, before its data is inserted. It happens only during the upload.
- **On-demand validation** (§3.2, `POST /validate`): rules run on data loaded from the DB.

In both flows, rules and builders describe each problem as an **issue fact** (data, no text). The facts are turned into **rendered issues** (with message text and entity names) once, at the end of the request (§5.8).

### 3.1 Upload validation

Upload validation happens only while a file is uploaded (`POST /upload-files`), inside that one request. Nothing else runs it: `POST /validate` does not run upload rules, because what they check (the file's own records, such as extra or missing copies of a link) exists only during the upload. After the upload, its result is kept as the stored upload issues.

```
Client
  │
  │  POST /upload-files  (.acdb + .awsp)
  ▼
UploadFileHandler → UploadFileOrchestrator
  │
  │  parse the files into records (in memory)
  │
  ▼
┌─────────────────────────────────────────────────────────────────────────┐
│ For each entity type, in the upload's fixed order:                      │
│                                                                         │
│  1. Build entities from the records                                     │
│       record cannot become an entity → type 1 issue fact                │
│  2. Run the upload rules for these entities (if any)                    │
│       rule finds a problem → type 2 issue fact; entity held back        │
│       upload corrects it   → type 2a issue fact; entity inserted        │
│  3. Insert the other entities into the DB                               │
│       DB refuses a row → type 3 issue fact (and no type 2a fact)        │
│                                                                         │
│  All issue facts go into one list. Each fact carries every name it      │
│  needs, taken from the parsed records and in-memory entities.           │
└───────────────────────────────────┬─────────────────────────────────────┘
                                    │
                                    ▼
┌─────────────────────────────────────────────────────────────────────────┐
│ Render all upload issue facts                                           │
│                                                                         │
│  IssueRenderer.renderWithoutReads(facts) → Issue[]                      │
│  No DB reads: names come from the facts themselves.                     │
└───────────────────────────────────┬─────────────────────────────────────┘
                                    │
                                    ▼
┌─────────────────────────────────────────────────────────────────────────┐
│ Store and return                                                        │
│                                                                         │
│  Write the rendered issues to files.upload_issues (§5.9.2).             │
│  Status: PENDING_DATA_LOSS_ACK if any issue is DATA_LOSS, else READY.   │
│  Return the rendered issues in the upload response.                     │
└─────────────────────────────────────────────────────────────────────────┘

Later requests:
  POST /validate                   → adds the stored upload issues to its report
  POST /upload-issues/fix          → fixes one stored issue and removes it (§5.9.7)
```

When the upload request ends, the in-memory records and entities are gone. Valid data is in the DB tables; problems are kept only as the stored upload issues.

### 3.2 On-demand validation (`POST /validate`, group `SAVE_FILE`)

```
Client
  │
  │  POST /validate  { group: "SAVE_FILE" }
  ▼
ValidateFileQueryHandler
  │
  │  constructs ValidationEngine([ZeroCkvMixRule, ...])
  │  delegates to ValidationOrchestrator.validate(fileSystemId, SAVE_FILE)
  │
  ▼
┌─────────────────────────────────────────────────────────────────────────┐
│ Step 1 — Collect required entity types                                  │
│                                                                         │
│  engine.getRequiredEntityTypes(SAVE_FILE)                               │
│  Scans every rule declaring SAVE_FILE, unions their requiredEntityTypes │
│  Result: { SpfModule, Container, SpfModuleDefinition, DataLink, ... }   │
└───────────────────────────────────┬─────────────────────────────────────┘
                                    │
                                    ▼
┌─────────────────────────────────────────────────────────────────────────┐
│ Step 2 — Build FileValidationContext (once, shared by all rules)        │
│                                                                         │
│  ValidationContextBuilder.fromDb(fileSystemId, requiredEntityTypes)     │
│  Fires one DB query per entity type in parallel (Promise.all).          │
│  Builds reverse-index maps once from the loaded arrays.                 │
│  Result: FileValidationContext — one object, held in memory             │
└───────────────────────────────────┬─────────────────────────────────────┘
                                    │
                                    ▼
┌─────────────────────────────────────────────────────────────────────────┐
│ Step 3 — Run each rule against the shared context                       │
│                                                                         │
│  engine.run(context, SAVE_FILE)                                         │
│  For each rule declaring SAVE_FILE:                                     │
│    rule.validate(context) → IssueFact[]   (no message text)             │
│  Rules are synchronous and pure — no DB calls inside validate()         │
└───────────────────────────────────┬─────────────────────────────────────┘
                                    │
                                    ▼
┌─────────────────────────────────────────────────────────────────────────┐
│ Step 4 — Apply user preferences to each fact                            │
│                                                                         │
│  applyPreferences(fact, rule.defaultSeverity, context.preferences)      │
│  ERROR/FATAL → BLOCKING → always kept                                   │
│  WARNING     → NON_BLOCKING → may be disabled or suppressed             │
└───────────────────────────────────┬─────────────────────────────────────┘
                                    │
                                    ▼
┌─────────────────────────────────────────────────────────────────────────┐
│ Step 5 — Render the facts                                               │
│                                                                         │
│  IssueRenderer.forQueryServices(queryServices, fileSystemId)            │
│    .render(facts) → Issue[]                                             │
│  Reads entity names from the DB in one batch per entity type,           │
│  then writes each message and fix description from its template.        │
└───────────────────────────────────┬─────────────────────────────────────┘
                                    │
                                    ▼
┌─────────────────────────────────────────────────────────────────────────┐
│ Step 6 — Add the stored upload issues                                   │
│                                                                         │
│  Load files.upload_issues (already rendered at upload — §5.9.2).        │
│  rendered rule issues + stored upload issues → ValidationReport         │
└───────────────────────────────────┬─────────────────────────────────────┘
                                    │
                                    ▼
                           ValidationReport
                             issues[]          ← rendered issues
                             blockedSave       ← true if any BLOCKING
                             summary           ← counts by severity/category
```

**`POST /validate` with group `UPLOAD_FILE`.** No rules run: steps 1–5 are skipped. The report holds only the stored upload issues from step 6, exactly as the upload stored them, with `blockedSave` and `summary` worked out from them. The upload rules are not run again, because the file's records they check exist only during the upload (§3.1). So this call shows what the last upload found and what is still unfixed (FR-REST-001).

**Key design properties:**
- Rules are **synchronous and pure** — all data pre-loaded; no DB calls inside `validate()`
- Rules and builders return **issue facts**; text is written in one place, the templates, when the facts are rendered (§5.8)
- For on-demand validation, the context is built **once** and shared across all rules, and only the **minimal set of DB tables** is queried, determined by the `requiredEntityTypes` union
- Each rule is **typed to a context profile** — TypeScript prevents accessing entity types outside its declared scope

---

## 4. REST Endpoint Support

The REST endpoints are defined in `validation-framework-design.md` §9. They are not yet wired to controllers.

### FR-REST-001: On-Demand Validation

`POST /arc-api/v1/projects/:projectId/validate` — runs the validation engine and returns a `ValidationReport`.

Accepts any `ValidationRuleGroup`. Every report includes the stored upload issues from `files.upload_issues` (§5.9.2).

- **`SAVE_FILE`** (primary use) — builds the context from DB (`fromDb()`), runs all SAVE_FILE rules, and adds the stored upload issues.
- **`SESSION_UPDATE`** — runs the Core rules that declare SESSION_UPDATE; handler-specific SESSION_UPDATE checks are invisible to the engine.
- **`UPLOAD_FILE`** — **runs no rules**. Returns only the stored upload issues. Upload rules only work on the file's records during upload (§5.9.5, "Which rules run during upload"); run on DB data they would always find nothing.

### FR-REST-002: Apply Fix

`POST /arc-api/v1/projects/:projectId/apply-fix` — dispatches a fix command by `commandType` and `commandPayload`. It needs an open edit session; what a fix changes is a pending edit until the session is committed. It does not accept upload fixes: an issue with `params.uploadIssueKey` is fixed with FR-REST-006.

### FR-REST-003: Acknowledge Data Loss — not built

No `POST /acknowledge-data-loss` endpoint is built. Every stored upload issue, `DATA_LOSS` included, is cleared through its own fix with `POST /upload-issues/fix` (FR-REST-006, §5.9.7). The existing `AcknowledgeDataLossCommand` and its handler stay in the code, unused.

### FR-REST-004: Get Validation Preferences

`GET /arc-api/v1/projects/:projectId/validation-preferences` — returns the current validation preferences for the project file.

### FR-REST-005: Update Validation Preferences

`PATCH /arc-api/v1/projects/:projectId/validation-preferences` — merges incoming overrides and suppressions into existing preferences.

### FR-REST-006: Fix an Upload Issue

`POST /arc-api/v1/projects/:projectId/upload-issues/fix` — fixes one stored upload issue per call. Body: `{uploadIssueKey, fixOptionId, clientInputs}`. The server takes the command and its payload from the stored fix option; only the inputs the fix option asks for (`requiredClientInputs`) come from the request. It needs no edit session: the server runs each fix in its own short session, and saves the fix's data and removes the issue in one transaction, so a fix can never be applied without its issue being removed, or the other way round (§5.9.7).

Responses:
- `200` — the fix is saved and the issue is removed; warnings, if any, are in `issues`.
- `400 UPLOAD_FIX_OPTION_NOT_FOUND` — the issue has no fix option with that `fixOptionId`, or `clientInputs` has missing or extra inputs.
- `404 UPLOAD_ISSUE_NOT_FOUND` — no stored issue has that `uploadIssueKey`, for example because it was already fixed.
- `409 UPLOAD_FIX_SESSION_OPEN` — the fix needs a session and an edit session is already open for the project. Save or discard it first.
- `422` — a check of the fix's command failed. Nothing is saved, the issue stays, and the reasons are in `issues`.

Clients send an issue to this endpoint when it has `params.uploadIssueKey`, and to `POST /apply-fix` otherwise.

---

## 5. Infrastructure Prerequisites

These gaps must be closed before the blocked P1 rules can run. §5.1–§5.4 are ordered by dependency: §5.1 is independent; §5.2–§5.4 can be done in parallel after it. §5.8 is the issue format used by every validation issue; §5.9 covers upload validation (its three issue types, storage, rule step and fixes); §5.10 is the DB loading for ARC-LINK-008.

### 5.1 Implement `findDefinitionsByFile()`

**File:** `packages/infrastructure/persistence/src/persistence-typeorm-sqllite/repositories/typeorm-validation-query.repository.ts`

The method currently returns `[]`. It must query the `spf_module_definitions` table (and related parameter and port definition tables) filtered by `fileSystemId`, and return fully-constructed `SpfModuleDefinition` domain objects.

This follows the same loading pattern used by `findModulesByFile()` in the same file. The definition loading must include:
- Parameter definitions (loaded as `ParamDefinition[]` on each `SpfModuleDefinition`)
- Data port groups (`DataPortGroupDefinition[]`)
- Static control ports (`StaticControlPortDefinition[]`)
- Dynamic intents (`DynamicIntentDefinition[]`)

After this is implemented, add a `ValidationQueryRepository` integration test that verifies the definition load against a real SQLite DB fixture (see §14).

**Blocked rules that become unblocked:** ARC-MOD-002, ARC-LINK-005.

---

### 5.2 Add `Container` to `FileValidationContext` and `fromDb()`

**Core files to change:**

**`packages/core/src/domain/validation/validation-context.ts`** — add a new `ContainerValidationContext` profile and extend `FileValidationContext`:

```typescript
export interface ContainerValidationContext extends BaseValidationContext {
  containers: ReadonlyArray<Container>;
  /** Lookup: container systemId → Container. O(1) access in rules. */
  containersBySystemId: ReadonlyMap<number, Container>;
  /**
   * Lookup: container property definition systemId → PropertyDefinition.
   * Populated by the §5.3 loader; empty unless `ContainerPropertyDefinition`
   * is in the rule's `requiredEntityTypes`.
   */
  propDefBySystemId: ReadonlyMap<number, PropertyDefinition>;
}

// FileValidationContext must extend ContainerValidationContext:
export interface FileValidationContext
  extends LinkValidationContext, ModuleValidationContext, ContainerValidationContext {
  // ... existing fields ...
}
```

**`packages/core/src/application/ports/persistence/repositories/validation/validation-query.repository.ts`** — add port method:

```typescript
findContainersByFile(fileSystemId: number): Promise<Container[]>;
```

**`packages/core/src/application/validation/validation-context-builder.ts`** — add to `fromDb()` parallel load block:

```typescript
requiredEntityTypes.has(ISSUE_ENTITY_TYPE.Container)
  ? this.queryRepo.findContainersByFile(fileSystemId)
  : Promise.resolve([] as Container[]),
```

Then build the lookup maps in `buildContext()`:

```typescript
const containersBySystemId = new Map(containers.map(c => [c.systemId, c]));
const propDefBySystemId = new Map(containerPropertyDefinitions.map(d => [d.systemId, d]));
```

> **Why one profile, not two:** containers and their property definitions live in one profile, the same way `ModuleValidationContext` holds modules and their definitions. Loading is still controlled per entity type by `requiredEntityTypes`, so a container-only rule does not trigger the definitions query.

**Infrastructure:** add `TypeOrmValidationQueryRepository.findContainersByFile()` — loads Container rows filtered by `fileSystemId`, including their `properties` map.

**Blocked rules that become unblocked:** ARC-MOD-007, ARC-MOD-008, ARC-MOD-009, ARC-CON-001, ARC-CON-002, ARC-CON-003, ARC-LINK-010.

> **Status: done** — implemented with ARC-CON-002.

---

### 5.3 Add `ContainerPropertyDefinition` to `FileValidationContext` and `fromDb()`

Container property definitions describe the properties a container can carry (Parent Container ID, Container Type, Graph Position, Stack Size, Proc Domain) and each property's `elementsStructure`. They are needed to check property completeness (ARC-CON-001) and parse validity (ARC-CON-002).

This section adds only the loader. There is no separate context profile: the loaded definitions fill `propDefBySystemId` on `ContainerValidationContext` (§5.2).

**Port addition:**

```typescript
findContainerPropertyDefinitionsByFile(fileSystemId: number): Promise<PropertyDefinition[]>;
```

`fromDb()` calls it when `ContainerPropertyDefinition` is in `requiredEntityTypes`.

> **Note:** `PropertyDefinition` is used here (the base class) rather than `ContainerPropertyDefinitions` (which is a container class, not the item). Each `PropertyDefinition` carries a `naturalId` that maps to the CONTAINER_PROP_ID_* constants.

> **Definitions are not grouped by container type.** The container type (Generic / Specialized) is just the value of one container property, "Container Type" (`0x08001011`). Property definitions carry no container-type link, so every definition in the file applies to every container.

**Blocked rules that become unblocked:** ARC-CON-001, ARC-CON-002.

> **Status: done** — implemented with ARC-CON-002.

---

### 5.4 Add `SubgraphPropertyDefinition` to `FileValidationContext` and `fromDb()`

Subgraph property definitions are needed to check for missing or corrupt subgraph properties (ARC-SG-001, ARC-SG-002).

**New context profile** in `validation-context.ts`:

```typescript
export interface SubgraphPropertyValidationContext extends BaseValidationContext {
  /**
   * All subgraph property definitions for the file.
   * Each SubgraphPropertyDefinition has isVoice: boolean to distinguish
   * voice-only properties (required only for voice subgraphs).
   */
  subgraphPropertyDefinitions: ReadonlyArray<SubgraphPropertyDefinition>;
}
```

**Port addition:**

```typescript
findSubgraphPropertyDefinitionsByFile(fileSystemId: number): Promise<SubgraphPropertyDefinition[]>;
```

**`FileValidationContext`** must additionally extend `SubgraphPropertyValidationContext`.

**Blocked rules that become unblocked:** ARC-SG-001, ARC-SG-002.

---

### 5.5 Group Rename: `COMMIT` → `SAVE_FILE`

**File:** `packages/core/src/domain/validation/validation-rule.ts`

The current code defines `VALIDATION_RULE_GROUP.Commit = 'COMMIT'`. It must be renamed to `SAVE_FILE`.

```typescript
export const VALIDATION_RULE_GROUP = {
  UploadFile: 'UPLOAD_FILE',
  SaveFile: 'SAVE_FILE',   // was: Commit: 'COMMIT'
} as const;
```

**Impact:** Update the existing rules to replace `VALIDATION_RULE_GROUP.Commit` with `VALIDATION_RULE_GROUP.SaveFile`. Update any other references to `VALIDATION_RULE_GROUP.Commit` in the codebase.

> **Status: done** — committed in feat(validations): implement ARC-MOD-005 ZeroCkvMixRule.

---

### 5.6 Implement `findModulesByFile()` in `TypeOrmValidationQueryRepository`

**File:** `packages/infrastructure/persistence/src/persistence-typeorm-sqllite/repositories/validation/typeorm-validation-query.repository.ts`

The method currently returns `[]`. It must query committed (baseline) tables for all `SpfModule` domain objects belonging to a file, including their CKVs.

**Semantics:** SAVE_FILE validation runs after the session is committed to the DB, so reading baseline tables (no overlay, no session) is correct.

**Requirements:**

- **FR-1** — Return all `SpfModule` domain objects for `fileSystemId` from committed tables; no session, no overlay.
- **FR-2** — Each module carries `systemId`, `naturalId`, `alias`, `definitionSystemId`, `containerSystemId`, `subgraphSystemId`, `fileSystemId`; `dataPorts` and `controlPorts` are empty arrays (no validation rule uses them).
- **FR-3** — Each module has its CKVs loaded via `addModuleCkv(new KvData({systemId, valueDefinitionSystemIds, uiPersistence: null}))`; a `ckv` row with no `ckv_values` rows produces `valueDefinitionSystemIds: []` (the zero-key case ARC-MOD-005 detects).
- **FR-4** — Module rows are fetched in one query; `ckv_values` rows are fetched in chunks (≤999 bind variables) to respect the SQLite variable limit — follow the same pattern used in `TypeOrmBulkReadQueryService.readCalibrationData`.
- **FR-5** — Uses only the `DataSource` already held by `TypeOrmValidationQueryRepository`; no constructor changes required.

**Implementation sketch:**

```typescript
async findModulesByFile(fileSystemId: number): Promise<SpfModule[]> {
  // Step 1: load all spf_module rows for the file
  const moduleRows = await this.dataSource
    .getRepository(SpfModuleSchema)
    .createQueryBuilder('m')
    .where('m.fileSystemId = :fileSystemId', {fileSystemId})
    .getMany();

  if (moduleRows.length === 0) return [];

  // Step 2: build domain SpfModule objects (no ports needed for validation)
  const moduleMap = new Map<number, SpfModule>();
  for (const row of moduleRows) {
    const mod = new SpfModule({
      systemId: row.systemId,
      naturalId: row.naturalId,
      alias: row.alias,
      definitionSystemId: row.definitionSystemId,
      containerSystemId: row.containerSystemId,
      subgraphSystemId: row.subgraphSystemId,
      fileSystemId,
      dataPorts: [],
      controlPorts: [],
    });
    moduleMap.set(row.systemId, mod);
  }

  // Step 3: load ckv rows for the file's modules
  const moduleIds = [...moduleMap.keys()];
  const ckvRows = await this.dataSource
    .getRepository(CkvSchema)
    .createQueryBuilder('ckv')
    .where('ckv.spfModuleSystemId IN (:...moduleIds)', {moduleIds})
    .getMany();

  if (ckvRows.length === 0) return [...moduleMap.values()];

  // Step 4: load ckv_values in chunks (SQLite 999-variable limit)
  const ckvIds = ckvRows.map(c => c.systemId);
  const valueRows = await queryInChunks(this.dataSource, CkvValuesSchema, ckvIds);

  // Step 5: group values by ckvSystemId and attach to modules
  const valuesByckv = groupBy(valueRows, v => v.ckvSystemId);
  for (const ckvRow of ckvRows) {
    const values = valuesByckv.get(ckvRow.systemId) ?? [];
    const mod = moduleMap.get(ckvRow.spfModuleSystemId);
    mod?.addModuleCkv(new KvData({
      systemId: ckvRow.systemId,
      valueDefinitionSystemIds: values.map(v => v.valueDefSystemId),
      uiPersistence: null,
    }));
  }

  return [...moduleMap.values()];
}
```

**Integration test** — `packages/infrastructure/persistence/tests/integration/repositories/validation/validation-query.repository.spec.ts`:

Follow the seed pattern from `module-ckv-cal-data.repository.spec.ts`. Cover:
1. Module with only a zero-key CKV (`ckv` row, no `ckv_values`) — `valueDefinitionSystemIds` is `[]`
2. Module with non-zero CKVs — `valueDefinitionSystemIds` contains the correct IDs
3. Module with mixed CKVs (one zero-key + one non-zero) — ARC-MOD-005 case; both CKVs returned
4. File with no modules — returns `[]`

**Blocked rules that become unblocked:** ARC-MOD-005 (end-to-end via SAVE_FILE path).

---

### 5.7 Implement the `POST /:projectId/validate` REST endpoint

**Files:** `packages/core/src/application/validation/queries/` (query, handler), `packages/api/src/presentation/rest/modules/project/` (controller, DTOs).

Implements FR-REST-001 (§4). Without it no rule can fire through the HTTP API, so it is the last prerequisite for end-to-end coverage of ARC-MOD-005.

**Already in place (no change):** `ValidateFileQueryHandler` is registered in `QueryHandlerRegistry`; `DbQueryServices.validationQueryService` is wired to `TypeOrmValidationQueryRepository`; `ValidationReport.blockedSave` is `readonly` and set only in the constructor.

**Requirements:**

- **FR-1** — Body is `{ "group"?: "UPLOAD_FILE" | "SAVE_FILE" }`. `group` is optional; an unknown value returns 400. When omitted, the query layer applies `SAVE_FILE`.
- **FR-2** — Resolve the project's `fileSystemId` from `projectId`, run `ValidateFileQuery`, return the report. A project with no file returns 404.
- **FR-3** — HTTP 200 with `ApiResult<ValidateFileResponseDto>`: the run metadata and summary in `data`, the issues in the envelope's `issues` like every other endpoint.
- **FR-4** — ARC-MOD-005 fires through this endpoint for a file with a module that has both a zero-key and a non-zero CKV.

**Query.** `ValidateFileQuery` takes `projectId` instead of `fileSystemId`, matching the other project-level queries. Nothing instantiates the query today, so the change breaks no caller. `group` is optional.

The constructor follows the same pattern as `GetCkvCalibrationDataQuery`: it accepts the raw string from the HTTP layer and exposes the parsed number. The controller does no parsing.

```typescript
constructor(
  projectIdStr: string,
  public readonly group: ValidationRuleGroup | undefined,
  clientId: string,
) {
  super(clientId);
  this.projectId = parseId(projectIdStr, 'projectId'); // readonly projectId: number
}
```

`parseId` (`application/usecase-designer/shared/parse-id.ts`) accepts decimal or `0x` hex and throws `InvalidOperationException` (mapped to 400) for non-integers, unsafe integers and values <= 0. It is imported as-is from its current location; moving it is out of scope.

**Handler.** The handler returns `Result<ValidateFileResult>` where `ValidateFileResult` is already the shape of the response `data`, so the controller passes it straight through `toApiResult` with no mapper (the usual pattern in the other controllers).

1. `fileId = await queryServices.projectQueryService.getFileIdByProjectId(query.projectId)`
2. `group = query.group ?? VALIDATION_RULE_GROUP.SaveFile`
3. `report = await orchestrator.validate(fileId, group)` — with the issue fact format this step also renders the rule facts and adds the stored upload issues, and with `UPLOAD_FILE` it runs no rules (§3.2, §5.8, §5.9.2)
4. Return `Result.ok({fileSystemId: String(fileId), runAt, group, blockedSave: report.blockedSave, summary: report.summary}, report.issues)`

```typescript
export interface ValidateFileResult {
  fileSystemId: string;         // a string like every wire system id (dto-system-ids-are-strings lint rule)
  runAt: string;                // ISO 8601, set by the handler
  group: ValidationRuleGroup;   // effective group after the default is applied
  blockedSave: boolean;         // report.blockedSave
  summary: ValidationSummary;   // total, bySeverity, blocking, nonBlocking, dataLoss
}
```

The default lives only in the handler; the controller never derives it. `Result.ok(data, issues)` stays HTTP 200 and omits `issues` when the list is empty.

**Request DTO.** `group` uses `@IsOptional()` and `@IsEnum(VALIDATION_RULE_GROUP)` with `@ApiProperty({enum: VALIDATION_RULE_GROUP, required: false})`. The DTO reads the core constant, so adding a group in core needs no DTO change.

**Response DTO.** `ValidateFileResponseDto` (with `ValidationSummaryDto`) exists only to describe `data` in Swagger; `ValidateFileResult` is structurally identical and passes through unchanged. It has no `issues` field.

```typescript
class ValidateFileResponseDto {
  fileSystemId!: string;
  runAt!: string;
  group!: ValidationRuleGroup;
  blockedSave!: boolean;
  summary!: ValidationSummaryDto;
}
```

- **Issues travel in the envelope.** `toApiResult` projects them with the existing `toApiIssueItems` (`systemId` as a string; `name` and `defaultSeverity` not exposed). A clean file omits `issues` while `summary.total` is `0`. There is no response mapper.
- `summary` is an aggregate of the envelope `issues` and always describes the whole report: `total` equals the issue count, and the three category buckets and `bySeverity` each sum to `total`.
- `status` from the framework design §9.2 is not carried: the `ApiResult` envelope retired `success`/`status`, and `blockedSave` conveys the outcome.

**Controller.** `@Post('/:projectId/validate')` with `@HttpCode(HttpStatus.OK)` in `project.controller.ts`, dispatching `ValidateFileQuery` via `queryBus` as `execute<Result<ValidateFileResult>>` and returning `toApiResult(result)`. Swagger documents 200, 400 and 404.

**Errors.** Invalid `group` returns 400 (ValidationPipe); invalid `projectId` (rejected by `parseId` in the query constructor) returns 400; missing project or file returns 404. A run that finds issues is a successful validation and returns 200.

**Tests:**

- Core unit: the handler defaults `group` to `SAVE_FILE` when undefined and passes an explicit group through; the result carries `fileSystemId` (a string), the effective `group`, `blockedSave` and `summary`, with the issues in `Result.issues` (absent for a clean file); the query constructor exposes the parsed numeric `projectId` and rejects an invalid one.
- API unit: the request DTO accepts an empty body and every core group, and rejects an unknown group.
- E2E (`packages/api/tests/e2e/`): seed a module with a zero-key and a non-zero CKV. `POST /:projectId/validate` with `{"group":"SAVE_FILE"}` returns 200, `data.blockedSave === true` and one `ARC-MOD-005` entry in the top-level `issues`. An empty body gives the same result. `UPLOAD_FILE` does not report it. An invalid `group` returns 400 and an unknown `projectId` returns 404.

**Blocked rules that become unblocked:** none by itself. It exposes every rule that already has a working loader (ARC-MOD-005 today) through the HTTP API.

---

### 5.8 Issue format: issue facts and rendering

All validation issues use the **issue fact** format that routing issues already use (logging design, `docs/logging/design/human-readable-logging-and-errors-phase-1-design.md` §8.3; step-by-step conversion guide in `docs/logging/design/human-readable-logging-and-errors-guide.md` §3). This covers rule issues, upload builder issues (type 1), upload rule issues (type 2) and DB refusal issues (type 3, `ARC-INSERT-*`).

`ValidationIssue` (`packages/core/src/domain/validation/issue.ts`) is deleted, and validation no longer produces `LegacyIssue`.

**Issue fact and rendered issue:**

| | Issue fact (`IssueFact`) | Rendered issue (`Issue`) |
|---|---|---|
| Created by | A rule, a builder, or the upload's insert step | `IssueRenderer`, from an issue fact |
| Message text | None | `message`, written from the code's template |
| Entities | References `{entityType, systemId, identity?}` | The same references, each with a `displayName` |
| Fix options | `id`, `kind`, `commandType`, `commandPayload`, `requiredClientInputs` | The same, plus `description` from the fix-option template |
| Goes to | The renderer | The client, or `files.upload_issues` |

**What a rule returns.** `ValidationRule.validate(context)` returns `IssueFact[]`. A rule keeps `code`, `defaultSeverity`, `groups` and `requiredEntityTypes`. Each fact's `severity` is the rule's `defaultSeverity`, and its `category` comes from `deriveCategoryFromSeverity()`. A rule never writes message or fix-option text.

**Declaring a code.** Every validation code is declared the same way as a routing code:
1. an `ISSUE_CODE` entry (`packages/core/src/shared/issues/operational-codes.ts`); the wire value does not change, for example `'ARC-MOD-005'`;
2. an `IssueContextMap` row (`packages/core/src/domain/issues/issue-context-map.ts`): its `relatedEntities`, its `params`, and its fix-option kinds;
3. a message template (`ISSUE_TEMPLATES`), and fix-option templates (`FIX_OPTION_TEMPLATES`) for a code with fixes (`packages/core/src/application/issues/issue-templates.ts`);
4. an entry in the API's issue-context docs table (`packages/api/src/presentation/rest/common/dto/api-response/issue-context.docs.ts`); the build fails without it.

**Naming an entity.** An entity that is in the DB is always a reference in `impactedEntity` or `relatedEntities`, never a value in `params`. `params` holds plain values the client may need, such as a count. If the entity's type has no entry in `EntityIdentityMap`, add one; its identity is the name and natural ID the user knows. When the producer already holds those fields, it sets `identity` on the reference and no read is needed; otherwise the renderer reads the name. Until a type has an entry, its references are named `<type> with systemId: 0x…`. An entity that is not in the DB is named differently; see "Naming entities during upload".

**Fix options.** A fix option in a fact has an `id`, a `kind` declared in the code's context row, `commandType`, `commandPayload` and `requiredClientInputs`, plus its own `relatedEntities` / `params` when its description needs them. Rules are in the domain layer and cannot import command classes, so `commandType` is a plain string constant kept in the domain; the command registered in the application layer uses the same string. `POST /apply-fix` is unchanged: it only uses `commandType` and `commandPayload`. Upload fixes are not sent to `POST /apply-fix`; they go to `POST /upload-issues/fix` (FR-REST-006, §5.9.7).

**Preferences.** `applyPreferences(fact, defaultSeverity, preferences)` keeps today's logic: a severity override can only raise the severity, and a suppression matches `code:entityType:systemId`. `defaultSeverity` is passed in from the rule, because a fact does not carry it. A fact with no `impactedEntity` cannot be suppressed, as today.

**Engine and report.**
- `ValidationEngine.run(context, group)` returns the rules' facts after preferences are applied.
- `ValidationReport` is built from rendered issues. It reads only `severity` and `category`, so `blockedSave` and `summary` work as today.

**Where facts are rendered:**

| Flow | Who renders | How names are found |
|---|---|---|
| On-demand validation (§3.2) | `ValidateFileQueryHandler`, after the rules run | `IssueRenderer.forQueryServices(queryServices, fileSystemId)` reads names from the DB |
| Upload (§3.1, §5.9) | The upload handler, at the end of the upload | `IssueRenderer.renderWithoutReads()` — no DB reads; every name is in the facts |
| A handler calling a rule directly (§2, Case 1) | That command handler | `IssueRenderer.forUnitOfWork(uow)` with `renderOrThrow()` |

**API.** No change to the wire format: the API mapper (`toApiIssueItem()`) already sends rendered issues with `relatedEntities`, `params`, fix option `kind` and named use cases, the same as routing issues. `params.uploadIssueKey` of a stored upload issue is therefore visible to clients.

**Module and subsystem names in on-demand validation.** The query renderer has no `SpfModule` and no `Subsystem` identity read today, so those entities would show the "systemId 0x…" fallback. Both reads are added to the query services, reading committed data like the other query reads.

**Naming entities during upload.** Upload issues are rendered before anything can be read back from the DB, so each fact carries every name it needs:
- an entity that is in the DB is a reference, with `identity` filled in from the in-memory entity;
- an entity that is not in the DB is not a reference, because it has no systemId the client could use. This is an entity that was never created (for example, a module whose definition is missing) or one whose row the DB refused (§5.9.6). It is named through `params`, using the file's own values (natural IDs, names), and the fact may have no `impactedEntity`.
- an entity whose own row was stored but one of whose child rows the DB refused (for example a module whose CKV data row was refused) is in the DB, so it is a reference (§5.9.6).

**Tests:**
- Rule and builder tests check the facts: code, severity, entity references (with `identity` where filled in), `params`, and fix-option `kind` and payload. They do not check message text.
- One template test per code checks the rendered message and fix-option descriptions for a sample fact, including entity names.
- E2E tests check one rendered message per flow: a `POST /validate` rule issue that shows a real module name, and a stored upload issue.

---

### 5.9 Upload File Validation

Everything about the issues found while a file is uploaded. Upload validation happens only during the upload (§3.1). §5.9.1 gives an overview of the types of upload issues; §5.9.2 and §5.9.3 cover what all types share (storing, and the key that identifies each issue); §5.9.4–§5.9.6 describe each type; §5.9.7 covers the fix commands. Issues are issue facts until they are rendered (§5.8).

#### 5.9.1 Overview: types of upload issues

Upload checks the file before it inserts the data. Every problem found during upload is one of the types below:

| Type | What happened | Found by | Inserted into DB? | Category / severity | Codes | Section |
|---|---|---|---|---|---|---|
| **1. Entity cannot be created** | The file's data refers to something that is not in the file, so the upload cannot create the entity.<br>*Example: a data link's source or destination module instance is not in the file.* | The builder, while creating the entity | No | `BLOCKING` / `ERROR` | ARC-MOD-001, ARC-LINK-002, ARC-LINK-004 | §5.9.4 |
| **2. Entity created, but a rule finds a problem** | The entity can be created, but the file contains a mistake that can only be seen in the file.<br>*Example: a dangling link whose two subgraphs are in one use case.* | An upload rule, just before the entities are inserted | No — held back until the user applies a fix | `BLOCKING` / `ERROR` | ARC-LINK-003, 007, 008, 013 | §5.9.5 |
| **2a. Corrected during upload** | The file stores an entity in a redundant way, and the file itself shows the one correct form, so the upload stores it in that form.<br>*Example: the same data link is stored twice in one subgraph; it is inserted once.* | An upload rule, just before the entities are inserted | Yes — in the corrected form | `NON_BLOCKING` / `WARNING` | ARC-LINK-003, 006, 007 | §5.9.5 |
| **3. DB refuses the entity (safety net)** | The entity is created, but the DB refuses to insert it because it breaks a DB constraint that types 1 and 2 did not catch.<br>*Example: a row that breaks a unique index.* | The DB insert | No | `DATA_LOSS` / `FATAL` | `ARC-INSERT-*` | §5.9.6 |

Type 2a is a record of a change the upload already made, not a problem waiting for the user. It exists so that a later `POST /validate` can explain why the file the user downloads differs from the file they uploaded, although they made no edits. Some codes appear both as type 2 and as type 2a: the code says what was wrong in the file, and the severity says whether the upload corrected it (`WARNING`) or the user must act (`ERROR`).

Rules that apply to all types:
- **Types 1 and 2 should catch every problem.** Type 3 is kept so that a refused row is recorded instead of silently missing.
- **`DATA_LOSS` is used only for type 3.** Type 1, 2 and 2a issues use the category that comes from their severity (`ERROR` → `BLOCKING`, `WARNING` → `NON_BLOCKING`), like any other rule issue.
- **Upload never aborts.** It records the issue and continues with the rest of the file.
- **All are stored** in `files.upload_issues` (§5.9.2) and returned in the upload response. Type 1, 2 and 3 issues are added to every `POST /validate` report until their fix is applied. Type 2a issues are added to every report until the file is uploaded again.
- **Every type 1, 2 and 3 issue has a fix,** and applying it is the only way to clear the issue (§5.9.7). **A type 2a issue has no fix option:** there is nothing left to do. `POST /upload-issues/fix` with its key gives 400 `UPLOAD_FIX_OPTION_NOT_FOUND`.
- **Telling them apart:** a client knows a type 2a issue by `severity: WARNING`, `category: NON_BLOCKING` and an empty `fixOptions` list. It needs no list of codes for this.
- **A correction is reported only when it succeeded.** A type 2a issue is stored only when the corrected entity is really inserted. If another problem holds the entity back, or the DB refuses its row, only that problem's issue is stored.
- **Saving the file:** type 1 and 2 issues are `ERROR`, so `POST /validate` reports `blockedSave: true` until the user applies a fix for each one. Type 2a issues do not block saving. The save-file (download) operation does not check validation yet; the client uses `blockedSave` to stop the save.

#### 5.9.2 Storing upload issues: `files.upload_issues`

**What this is.** The upload finds its issues in memory, while it reads the file. When the upload request ends, anything kept only in memory is gone. So the upload writes the issues, as a JSON list, into `files.upload_issues`.

`files.upload_issues` is a column of the `files` table in the DB. The `files` table has one row per uploaded file, and that row holds information about the file, such as `open_status` and the header data. It does not hold the inserted entities. Later requests read the issues back from this column. In this document, **stored upload issues** means the issues in `files.upload_issues`.

**Today:** only type 3 (`DATA_LOSS`) issues are stored, in the column `files.data_loss_issues`. Type 1 issues are shown once in the upload response and then lost, and type 2 issues do not exist yet.

**New:** all three types are stored in one column, renamed to `files.upload_issues`. Each issue's `category` and `code` say what it is, so a new kind of upload issue later needs no new column.

**Stored form.** Each stored upload issue is a rendered `Issue` (§5.8). The upload collects the issue facts of all three types in one list, `uploadIssueFacts`, renders them once at the end with `IssueRenderer.renderWithoutReads()`, and stores the result. Later requests read the issues back as they are, without rendering again. Data stored in the old `ValidationIssue` format is not read back; such a project must be uploaded again.

**How a stored upload issue is used:**

| Step | Request | What happens to the stored issues |
|---|---|---|
| 1 | Upload | The upload renders `uploadIssueFacts` and the upload handler writes the rendered issues into `files.upload_issues` |
| 2 | `POST /validate` (any group) | Reads the list and adds it to the report, so the user keeps seeing the issues |
| 3 | `POST /upload-issues/fix` | The fix is saved and its one issue is removed from the list, in one transaction (§5.9.3, §5.9.7) |

**Project status.** The project is `PENDING_DATA_LOSS_ACK` while at least one stored issue has category `DATA_LOSS` (type 3); otherwise it is `READY`. The upload handler sets it after storing the issues, and `removeUploadIssue()` (§5.9.3) sets it back to `READY` when the last `DATA_LOSS` issue is removed.

**Upload handler** (`upload-file.handler.ts`):
- Renders `uploadResult.uploadIssueFacts` with `IssueRenderer.renderWithoutReads()`, and stores the rendered issues with `updateFileStatus()`, setting the status as above.
- The response `issues` list is the general build issues followed by the rendered upload issues.

**Reading them back:**
- `findStoredUploadIssues()` returns the stored rendered `Issue[]`, without rendering again.
- They are added to every on-demand report after the rule facts are rendered (§3.2, step 6).
- `ValidateFileQueryHandler`: when `group === UPLOAD_FILE`, it runs no rules and builds the report from the stored upload issues only (FR-REST-001).

**Renames:**

| Today | New |
|---|---|
| Column `files.data_loss_issues` | `files.upload_issues` (nullable text, JSON array of rendered `Issue`) |
| `ArcDbFileRow.dataLossIssues`, `ArcDbFile.dataLossIssues` | `uploadIssues` |
| `ProjectRepository.updateFileStatus(fileSystemId, status, dataLossIssues)` | `updateFileStatus(fileSystemId, status, uploadIssues)` |
| `ValidationQueryRepository.findStoredDataLossIssues()` | `findStoredUploadIssues()` |
| `UploadFileOrchestrator.dataLossIssues` and the result field of the same name | `uploadIssueFacts` — the issue facts of all three types, rendered by the upload handler |

**Schema change:** the `files` table's column `data_loss_issues` is renamed to `upload_issues`. No other table changes.

**Tests:**
- Integration: `updateFileStatus` saves and `findStoredUploadIssues` reads back a mix of rendered `DATA_LOSS` and `ERROR` issues.
- Core unit: the upload handler renders the facts and stores the rendered issues; it sets `PENDING_DATA_LOSS_ACK` only when a `DATA_LOSS` issue is present; `ValidateFileQueryHandler` with `UPLOAD_FILE` returns the stored issues and runs no rules.

#### 5.9.3 Upload issue key

Every upload issue carries a key, `uploadIssueKey`. It is built from the code and the file's own IDs for the record, for example `ARC-LINK-006:0x1001:0x2->0x1002:0x1` ("ARC-LINK-006 for the data link from module instance 0x1001 port 0x2 to module instance 0x1002 port 0x1").

**Why the key is needed:**
1. When the upload request ends, the entities and issues held in memory are gone. The issues survive only in the stored list (§5.9.2), so a later fix can only find its issue there. The list can hold many issues, and several can have the same code (for example, two ARC-LINK-006 issues for two different links).
2. When the user applies the fix for one issue, that issue must be removed from the list and all others must stay.
3. The client sends the key with the fix (`POST /upload-issues/fix` takes `uploadIssueKey` and `fixOptionId`), so the server can find the one stored issue and the fix option to run.
4. The key is that link: the server finds the stored issue whose key matches, runs the chosen fix option, and removes that issue in the same transaction (§5.9.7). The fix's payload does not need the key.
5. The code alone cannot do this, because several stored issues can share it. The key identifies one issue, not one rule.

**Why other rule issues do not need a key.** A `SAVE_FILE` rule issue points at a DB row through `impactedEntity` (entity type + systemId) and is not stored: `POST /validate` works it out again from the DB data each time, so it stops appearing once a fix changes the data. An upload issue cannot use `impactedEntity` for this, because its entity is not in the DB (§5.9.4–§5.9.6 say why for each type).

**Where the key is kept.** In the issue fact's `params`: every upload code has `uploadIssueKey: string` in the `params` of its `IssueContextMap` row. The renderer copies `params` into the rendered issue, so a stored issue has `params.uploadIssueKey`, and clients also see it in the API response.

**Building keys.** `packages/core/src/domain/validation/upload/upload-issue-key.ts` holds:
- `buildUploadIssueKey(code, recordKey)` → `${code}:${recordKey}`
- `recordKeyOf(uploadIssueKey)` → the part after the first `:`
- one record key function per kind of record, defined with the section that uses it (type 3: §5.9.6; modules: §7.1; data and control links: §9).

**Removing a stored issue.** `ProjectRepository.removeUploadIssue(fileSystemId, uploadIssueKey): Promise<void>` reads `upload_issues`, removes the issue whose `params.uploadIssueKey` matches, writes the rest back (`null` when empty), and updates the project status as §5.9.2 says. It runs inside the caller's transaction (§5.9.7), so the list is read and written in one transaction, and two fixes running one after the other cannot bring back each other's issue.

**Tests:**
- Integration: `removeUploadIssue` removes only the matching issue, writes `null` when the last one goes, and sets `READY` when the last `DATA_LOSS` issue goes.

#### 5.9.4 Type 1: entity cannot be created

**Where it is found.** In a builder, at the point where it cannot turn a record from the file into an entity, because something the record refers to cannot be found (for example a module definition, a module instance, a port, a subgraph). Today the builder drops such a record and only writes a log line, or adds a one-time general issue. Instead, it adds an issue fact to `uploadIssueFacts` and still skips the record.

**How it names things.** The entity is never created, so it has no systemId and cannot be an entity reference: the fact has no `impactedEntity`. Components that could not be found are named through `params` using the file's own IDs; components that were found are referenced in `relatedEntities` with `identity` set, per §5.8. What is missing is listed as a comma-separated list of fixed words that the template turns into text, because `params` values can only be strings or numbers (§5.8).

**Key.** The code plus the record key of the record that could not be converted (§5.9.3).

**Fix.** One fix option, kind `RESOLVE`, using `ResolveUploadIssueCommand` (§5.9.7): the user accepts that the entity is not loaded. Nothing can be inserted, because what the record refers to does not exist.

**Codes:** ARC-MOD-001 (§7.1), ARC-LINK-002 (§9.1), ARC-LINK-004 (§9.3).

#### 5.9.5 Types 2 and 2a: upload rules

**Which rules run during upload.** A rule runs during upload only when the upload must decide what to insert and the problem cannot be seen in the DB afterwards. These rules do not run on `POST /validate`: run on DB data they would always find nothing, because what they check exists only in the file (for example, the DB holds at most one copy of a link and does not record copies). A rule whose problem can still be seen in the DB is a `SAVE_FILE` rule, run from DB data — for example ARC-LINK-008 (§9.7).

**Where.** An upload rule runs inside the upload, after the entities it checks are created and before they are inserted (§3.1). The upload orchestrator calls the rule step at that point in its fixed order. Today the only upload rules are link rules; where their step runs, and the link candidates they check, are described in §9, "Link candidates and the link rule step".

**Context.** `UploadValidationContext` (`validation-context.ts`) is not part of `FileValidationContext`: it only exists during upload. It is one context for every upload rule, not only link rules. A later upload rule for another entity type adds a field here, and only when it needs data that is not there yet:
- if the rule can check the created entities as they are, the field holds those entities (for example `modules: ReadonlyArray<SpfModule>`);
- if the rule needs a fact that exists only in the file and the builder drops it, the builder keeps that fact on a small candidate type, as `copies` does for links (§9, "Link candidates and the link rule step").

```typescript
export interface UploadValidationContext extends BaseValidationContext {
  /** Every data link candidate built from the file. */
  dataLinkCandidates: ReadonlyArray<UploadDataLinkCandidate>;
  /** Every control link candidate built from the file. */
  controlLinkCandidates: ReadonlyArray<UploadControlLinkCandidate>;
  /**
   * Lookup: subgraph systemId → its identity (ID from the file + name), taken from the
   * subgraphs built earlier in the upload. Lets a rule name a subgraph in an issue
   * without a DB read (§5.8, "Naming entities during upload").
   */
  subgraphIdentities: ReadonlyMap<number, IdentityFor<'Subgraph'>>;
  /**
   * The subgraphs and SG-pairs of every use case in the file, taken from the
   * file's use-case data before the use cases are built. Lets a link rule ask
   * whether a use case holds two subgraphs (§9, "What use cases contain").
   */
  usecaseContents: UsecaseContents;
  /** One decision per data link candidate, made once by the rule step (§9). */
  dataLinkDecisions: ReadonlyMap<UploadDataLinkCandidate, LinkCopyDecision>;
  /** One decision per control link candidate, made once by the rule step (§9). */
  controlLinkDecisions: ReadonlyMap<UploadControlLinkCandidate, LinkCopyDecision>;
}
```

**Running the upload rules.** The orchestrator builds the context (`preferences: EMPTY_PREFERENCES`; preferences are not in the DB yet during upload) and calls each rule in `UPLOAD_RULES` directly:

```typescript
// packages/core/src/application/file-operations/upload-file/services/upload-rules.ts
export const UPLOAD_RULES: ReadonlyArray<ValidationRule<UploadValidationContext>> = [
  new DanglingLinkDuplicatesSgPairRule(),  // ARC-LINK-003
  new DuplicateDataLinkRule(),             // ARC-LINK-006
  new DuplicateControlLinkRule(),          // ARC-LINK-007
  new DanglingLinkSameUsecaseUploadRule(), // ARC-LINK-008, upload shape
  new DanglingLinkMissingCopyRule(),       // ARC-LINK-013
];
```

ARC-LINK-008 is also a `SAVE_FILE` rule (§9.7). The upload rule above is a separate class with the same code: it checks the file's links and use cases, while the `SAVE_FILE` rule checks the DB, which can change after upload.

The rules are not run through `ValidationEngine`, which is typed to `FileValidationContext`, and they are not registered in `ValidateFileQueryHandler` (FR-REST-001).

**How it names things.** The entity has the systemId the builder gave it, but it is never inserted, and a later fix creates it with a new systemId; so it cannot be named through a DB reference. Each rule names it as §5.8 "Naming entities during upload" says (links: by the file's IDs in `params`, §9).

**Key.** The code plus the record key of the flagged entity (§5.9.3).

**Holding back and correcting.** Before the rules run, the rule step makes one decision per entity (links: `decideLinkCopies()`, §9). The decision says whether the entity is inserted or held back, in which form it is inserted, and what the upload corrected. The rules turn decisions into issue facts; they do not decide again.
- A held-back entity is not inserted, and gets one `ERROR` fact (type 2). Anything else a held-back entity is kept out of depends on its entity type and is described in its rule section (links: §9).
- An inserted entity that the upload corrected is inserted in the corrected form, and gets one `WARNING` fact per correction (type 2a).
- Type 2 facts are added to `uploadIssueFacts` (§5.9.2) right away. Type 2a facts are added after the entity's insert, and only for an entity whose row the DB did not refuse.

**When the upload corrects and when the user decides.** The upload corrects an entity only when the file already contains the one correct form and the correction only drops redundant records. It never adds data the author did not write, and never changes another entity (for example a use case) to make a correction work. In every other case the user decides, and the fix options offered are only those that can pass the create checks with the file's data.

*Example:* a data link is stored twice in the same subgraph, and nothing else is wrong. The two records are the same, so the upload inserts the link once and stores an ARC-LINK-006 warning. If instead the link is dangling and a use case holds both of its subgraphs, the file does not say which form the author meant, so the link is held back and the user decides (ARC-LINK-008, §9.7).

**Fixes.** For a type 2 issue: insert the held-back entity, in the form the user picks, or leave it out with `ResolveUploadIssueCommand` (§5.9.7). Each rule section lists its fix options. A type 2a issue has none.

**Tests:**
- Core unit (orchestrator): an entity flagged by a rule is not inserted and its fact is in `uploadIssueFacts`; the other entities are inserted.
- Core unit (orchestrator): a corrected entity is inserted in the corrected form and its warning is in `uploadIssueFacts`; when the DB refuses its row, the warning is not stored.
- Each rule section lists its own rule and upload tests.

**Codes:** ARC-LINK-003 (§9.2), ARC-LINK-006 (§9.5), ARC-LINK-007 (§9.6), ARC-LINK-008 (§9.7, upload shape), ARC-LINK-013 (§9.8).

#### 5.9.6 Type 3: DB refuses a row

**Where it is found.** In the upload's insert step. The upload inserts an entity as one *aggregate*: the entity's own rows plus its child rows. For example, a module's own rows are its node row and its `spf_module` row; its child rows are its data ports, control ports, CKVs, CKV data and so on. The inserter writes the rows in steps, and the DB can refuse a row in any step. There are two cases:
- **Own row refused.** The entity is not in the DB. Steps that need the refused row are skipped.
- **Child row refused.** The entity's own rows are stored, so the entity is in the DB, but some of its data is missing. The inserter never removes an own row because a child row was refused. (Some inserters also remove the child row that owns the refused row, for example the CKV whose CKV data was refused, so that no half-stored CKV is left; the entity itself stays.)

The inserter reports each aggregate that had a refused row, and says which case it is. The insert step (`collectInsertionErrors` in `upload-file-orchestrator.ts`) creates an issue fact instead of calling `newInsertFailureIssue()`, and adds it to `uploadIssueFacts`.

**What the user must not see.** The DB's error text names tables and columns and uses SQL wording (for example `UNIQUE constraint failed: spf_modules.instance_id`). An audio engineer cannot act on it, so the message never contains it. The message also never contains the builder's systemId (§5.8). Instead, the inserter sorts each refusal into a reason, and the message gives that reason in plain words.

**What the inserter reports.** The DB driver (`sqlite3`) gives one general code, `SQLITE_CONSTRAINT`, for every refused row. The kind of constraint is only in the error text. So the reason is worked out in persistence, where the DB error is caught, and core never reads DB wording:
- `classifyDbError(error)` (`repositories/bulk-import/common/`) returns the reason from the error text:

  | DB error text starts with | Reason |
  |---|---|
  | `UNIQUE constraint failed` | `DUPLICATE` |
  | `FOREIGN KEY constraint failed` | `MISSING_REFERENCE` |
  | `NOT NULL constraint failed`, `CHECK constraint failed` | `INVALID_VALUE` |
  | anything else | `UNKNOWN` |

  The driver puts its own code in front of the text, for example `SQLITE_CONSTRAINT: UNIQUE constraint failed: spf_modules.instance_id`. `classifyDbError` removes that prefix before it checks how the text starts.

- Each insert step of an inserter knows which part it inserts. A step for the aggregate's own rows reports no part. Each child step reports its `INSERT_FAILURE_PART` value, including the steps for a data link's subsystem data links (`SUBSYSTEM_DATA_LINK`) and a control link's subsystem control links (`SUBSYSTEM_CONTROL_LINK`). This replaces the free-text `entityLabel` of `RawFailure`.
- Whether the own rows were stored is reported explicitly, not worked out from a missing `part`. Each inserter passes `groupRawFailures` the systemIds of the aggregates whose own-row steps failed (for a module: its node step and its `spf_module` step; for a subsystem: its node step and its subsystem step; for every other inserter: its first step).
- `groupRawFailures(rawFailures, refusedParentIds)` groups the failures by aggregate and keeps them as a list instead of joining them into text. It sets `parentSaved` to `false` for an aggregate in `refusedParentIds`, else `true`.
- An inserter lists the failures of its own-row steps before the failures of its child steps. So when an own row was refused, the first failure of the aggregate is an own-row failure.

Persistence, core application code and domain code all use these types. Domain code may not import the application layer, so `INSERT_FAILURE_REASON` and `INSERT_FAILURE_PART` are defined in the domain file `domain/validation/insert-failures/insert-failure-reason.ts`, and the port file `bulk-insert-result-types.ts` re-exports them. `InsertRowFailure` and `BulkInsertError` are defined in the port file. The types become:

```typescript
/** Why the DB refused a row. Set by the inserter with `classifyDbError()`. */
export const INSERT_FAILURE_REASON = {
  /** The row has the same unique value as a row already inserted. */
  DUPLICATE: 'DUPLICATE',
  /** The row refers to a row that is not in the DB. */
  MISSING_REFERENCE: 'MISSING_REFERENCE',
  /** A value of the row is empty or outside what the DB allows. */
  INVALID_VALUE: 'INVALID_VALUE',
  /** Any other refusal. */
  UNKNOWN: 'UNKNOWN',
} as const;
export type InsertFailureReason =
  (typeof INSERT_FAILURE_REASON)[keyof typeof INSERT_FAILURE_REASON];

/**
 * The child part of an aggregate whose row was refused. One value per child
 * insert step of the inserters, for example:
 */
export const INSERT_FAILURE_PART = {
  /** A data port of a module. */
  DATA_PORT: 'DATA_PORT',
  /** A control port of a module. */
  CONTROL_PORT: 'CONTROL_PORT',
  /** A CKV data row of a module. */
  CKV_DATA: 'CKV_DATA',
  // … one entry per remaining child insert step
} as const;
export type InsertFailurePart =
  (typeof INSERT_FAILURE_PART)[keyof typeof INSERT_FAILURE_PART];

/** One row of an aggregate that the DB refused. */
export type InsertRowFailure = {
  /** The child part that was refused. Absent when the aggregate's own row was refused. */
  readonly part?: InsertFailurePart;
  /** Why the DB refused the row. */
  readonly reason: InsertFailureReason;
  /** The DB's own error text. Written to the log only, never to an issue. */
  readonly dbText: string;
};

/** An aggregate of which the DB refused one or more rows. */
export type BulkInsertError = {
  /** The systemId the builder gave the aggregate. */
  readonly systemId: number;
  /** True when the aggregate's own rows were stored and only child rows were refused. */
  readonly parentSaved: boolean;
  /** Every refused row of the aggregate, own-row failures first. Never empty. */
  readonly failures: readonly InsertRowFailure[];
};
```

The old `message` and `details` text fields are removed.

**Codes.** One code per entity type the upload inserts, the `ARC-INSERT-*` codes. Each is declared like every other code (§5.8, "Declaring a code"): an `ISSUE_CODE` entry, an `IssueContextMap` row, a template and an `issue-context.docs.ts` entry. The `INSERT_FAILURE` catalog (`insert-failure-codes.ts`) keeps mapping each entity type to its code, and now points to the `ISSUE_CODE` entry instead of holding the code string and a name. All codes except the two link codes share one context row type; the link codes add the ends of the link (below):
- `params: {reason, part?, outcome, uploadIssueKey}`, plus the naming `params` below:
  - `reason`: an `InsertFailureReason`, so the client can tell the kinds of refusal apart without reading the text;
  - `part`: an `InsertFailurePart`, present only when a child row was refused. It is a plain value, not an entity reference, because the child row was never stored;
  - `outcome`: an `InsertFailureOutcome`, from `BulkInsertError.parentSaved`. `NOT_LOADED` when the entity is not in the DB; `MISSING_DATA` when the entity is in the DB and only some of its child rows were refused. It is a word, not a boolean, because `params` hold only strings and numbers. `INSERT_FAILURE_OUTCOME` is defined in `insert-failure-reason.ts`, next to `INSERT_FAILURE_REASON`;
- one fix kind, `RESOLVE`;
- category `DATA_LOSS`, severity `FATAL`.

There is one issue per aggregate, because the key is per aggregate (below). When several rows of one aggregate were refused, `reason` and `part` come from the **first** failure in `failures`. Because own-row failures are listed first, this is the own-row failure whenever the entity is not in the DB. The log lists all of them. If the user fixes the first problem and another remains, the next upload reports it.

**Message.** One template pattern per case covers all codes:
- `outcome` is `NOT_LOADED`: "`<entity>` was not loaded: `<subject>` `<reason phrase>`."
- `outcome` is `MISSING_DATA`: "`<entity>` was loaded with some data missing: `<subject>` `<reason phrase>`."

In both:
- `<subject>` is "it" when there is no `part`, or a phrase per part, for example "its data port", "its control port", "its CKV data", "its subsystem data link".
- `<reason phrase>` is one phrase per reason:

  | `reason` | Phrase |
  |---|---|
  | `DUPLICATE` | "has a duplicate entry" |
  | `MISSING_REFERENCE` | "refers to something that was not loaded" |
  | `INVALID_VALUE` | "has a value that is not allowed" |
  | `UNKNOWN` | "could not be stored" |

Examples:
- the module's own row was refused: "Module 'Decoder' (0x00000001) was not loaded: it has a duplicate entry.";
- one of its CKV data rows was refused: "Module 'Decoder' (0x00000001) was loaded with some data missing: its CKV data has a duplicate entry."

`0x00000001` is the module's instance ID from the file. The `RESOLVE` template reads "Accept that this … is not loaded and remove the issue." for `NOT_LOADED`, and "Accept that this … is missing some data and remove the issue." for `MISSING_DATA`.

**Log.** The DB text is kept for developers in the log, not in the issue. For each aggregate in the result, `collectInsertionErrors` writes one `logError` line through the `Logger` port, with event name `upload.insert_row.refused`. The line holds the entity's readable name (the same name as in the message), the builder's systemId in hex, and the `part`, `reason` and `dbText` of every failure. A developer who has the issue finds the line by the name, or by the systemId in the issue's key. Today each insert step of the orchestrator also writes its own error log line that prints `message` and `details` of every `BulkInsertError`. Those fields are removed, so these lines stop printing them and keep only the count of failures; the `upload.insert_row.refused` line holds the detail.

**How it names things.** The insert step finds the entity by its builder systemId in the batch it just inserted, and names it from the in-memory entity, as §5.8 "Naming entities during upload" says. Nothing is read from the DB. Whether the entity is a reference depends only on `outcome`:
- `NOT_LOADED`: the entity is not in the DB, and the systemId the builder gave it points to no row. The fact has no `impactedEntity`. The entity is named through `params` with the file's own values, `name` and `naturalId` (for a module: its alias, else its definition's name, and its instance ID; for a use case: its alias only, since its GKV values can only be named by references). When the file gives no value, the message uses neutral wording, for example "A use case was not loaded: …".
- `MISSING_DATA`: the entity is in the DB, so it is `impactedEntity`, with `identity` filled in from the in-memory entity. A type that has no identity type (for example a driver module) is still named through `params`, as in the first case. If the identity cannot be built (for example a module whose definition is not in the upload), the reference has no `identity` and the renderer writes its systemId fallback; the systemId is then a stored row's ID.

`insertFailureFact()` makes this choice in one place: the naming step returns both the reference (when the type has an identity type) and the file values, and the fact keeps the one that matches `outcome`. The builder's systemId of an entity that is not in the DB is used only in the key below and in the log, and is never shown in the message.

**Naming a link.** A data link or control link is named by its two ends, never by its own systemId, so the message is the same whether the link was stored or not: "Data link from `<source>` to `<destination>` was not loaded: …" and "Control link between `<peer 1>` and `<peer 2>` was not loaded: …" (or "was loaded with some data missing: …"). Each end is named one way only:
- **The end is confirmed stored:** a port reference in `relatedEntities`, named with its module or subsystem, for example "Module 'Mixer' / out". The roles are `sourcePort` and `destinationPort` for a data link, `peer1Port` and `peer2Port` for a control link.
- **The end is not confirmed:** its file IDs in `params`, `sourceInstanceId` and `sourcePortId` (and the same for `destination`, `peer1` and `peer2`), the same names as ARC-LINK-002 and ARC-LINK-004 use. The message shows "port 0x00000002 of instance 0x00000001".
- **The end is not known at all** (its port is not in the upload): "an unknown port".

An end is confirmed when its module or subsystem had no refused own row and no refused port of the link's kind (data or control). An inserter failure does not say which port was refused, so one refused data port makes every data port of that module unconfirmed. The insert step tells the naming step about each refused module and subsystem as soon as their insert returns; links are inserted after them. When `outcome` is `MISSING_DATA`, the link is also `impactedEntity`, with its two ends as `identity` when both are known.

**Key.** The code plus the systemId the builder gave the refused aggregate, which is unique in the file. For example, the key of the module in the examples above is `ARC-INSERT-MOD:0x00004001` (`insertFailureRecordKey(systemId)` in `upload-issue-key.ts`): `0x00004001` is the builder's systemId, a different value from the instance ID `0x00000001` in the message.

**Fix.** One fix option, kind `RESOLVE`, using `ResolveUploadIssueCommand` (§5.9.7): the user accepts that the entity is not loaded, or that it is missing some data. The refused row cannot be inserted.

**Tests:**
- Persistence unit: `classifyDbError` returns each reason in the table above for its DB error text, and `UNKNOWN` for any other text. `groupRawFailures` sets `parentSaved` from `refusedParentIds`.
- Persistence integration:
  - a module with a duplicate CKV data row gives one `BulkInsertError` with `parentSaved: true` and `failures[0]` = `{part: CKV_DATA, reason: DUPLICATE}`, with the DB text in `dbText`;
  - a refused module node row gives `parentSaved: false` and a failure with no `part`;
  - a module with a refused control port and a refused `spf_module` row gives `parentSaved: false`, and `failures[0]` is the `spf_module` failure (no `part`); the same for a subsystem;
  - a refused subsystem data link row gives `parentSaved: true` and `part: SUBSYSTEM_DATA_LINK`; the same for a subsystem control link.
- Core unit (fact and naming):
  - `NOT_LOADED`: no `impactedEntity`; the file values in `params`; neutral wording when there are none;
  - `MISSING_DATA`: `impactedEntity` with `identity`;
  - a link: confirmed ends as port references, other ends as file IDs, no reference to a link that was not stored, and no systemId in the message.
- Core unit (orchestrator): a refused aggregate gives one `ARC-INSERT-*` fact, named as above, with `params.reason` and `params.part` from the first failure, `params.outcome`, its key and `RESOLVE` fix, and no DB text in `params`. One `upload.insert_row.refused` log line is written with the DB text of every failure.
- Core unit (templates): both message patterns and both `RESOLVE` texts, the message with a `part` and without one, each reason phrase, and each way of naming a link end.

#### 5.9.7 Fixing upload issues

**Why upload fixes do not use `POST /apply-fix`.** A fix sent to `POST /apply-fix` is a pending edit in the user's edit session, and reaches the DB only when the session is committed. If an upload fix removed its stored issue at that point and the user then discarded the session, the fix's insert would be dropped but the issue would already be gone. The upload is the only time these problems are found, so nothing would report them again: the user would have missing data and no issue or fix option telling them about it. To prevent this, an upload fix saves its data and removes its issue in one transaction, with its own endpoint, `POST /upload-issues/fix` (FR-REST-006).

**The request.** One upload issue per call: `{uploadIssueKey, fixOptionId, clientInputs}`. The server finds the stored issue by `uploadIssueKey` (§5.9.3), finds its fix option by `fixOptionId`, and builds the fix's command from the stored `commandType` and `commandPayload`, plus `clientInputs` for the fix option's `requiredClientInputs`. The client never sends a command, so this endpoint cannot run any other edit without a session.

**Client inputs.** Each entry of `requiredClientInputs` is a `ClientInputSpec`: `{field, label, type}`. The client answers with `clientInputs`, an object whose keys are the specs' `field` values and whose values are text, like the IDs in `commandPayload`. For example, a spec `{field: "heapId", label: "Heap ID", type: "NUMBER"}` is answered with `{"heapId": "0"}`. The server checks:

- every spec's `field` has a value, and there is no other key, so the client can only fill the fields the fix option asks for and cannot replace any other stored payload value;
- each value is text that matches its spec's `type`: a `NUMBER` value is a number such as `"0"` or `"12"`, a `BOOLEAN` value is `"true"` or `"false"`, and any text is a `STRING`.

Any failed check gives 400 with the field's name, and nothing runs. The values then replace the matching `commandPayload` fields, and the command reads them as it reads the stored values.

**The runner.** `FixUploadIssueHandler` (application layer, `packages/core/src/application/validation/upload-fix/`) runs each fix. The controller method for FR-REST-006 sends `FixUploadIssueCommand` through `CommandBus` with no session; the endpoint has no `SessionGuard`.

```text
handle(projectId, {uploadIssueKey, fixOptionId, clientInputs}):
  1. Find the stored issue by key                → 404 UPLOAD_ISSUE_NOT_FOUND
     Find its fix option by fixOptionId          → 400 UPLOAD_FIX_OPTION_NOT_FOUND
     clientInputs must match requiredClientInputs → 400 UPLOAD_FIX_OPTION_NOT_FOUND
       (the field names and the value types)
  2. Accept fix (ResolveUploadIssueCommand): no session. One transaction runs
     removeUploadIssue, which also sets the project status (§5.9.2). Done.
  3. Insert fix (a create command). The runner starts one transaction, and every
     step below runs inside it:
     a. An edit session is already open          → 409 UPLOAD_FIX_SESSION_OPEN
     b. StartSessionHandler (DESIGNER)           → the temporary session
     c. The create handler                       → staged like any other edit;
                                                   a failed check gives 422
     d. ApplyChangesHandler                      → the commit checks, then the
                                                   staged edits are written
     e. removeUploadIssue                        → the issue and the project status
     f. EndSessionHandler                        → the temporary session is ended
     g. Commit.
     If any step fails: roll back. No link is saved, the issue stays, no session
       is left, and the error is returned.
```

The session in step 3 exists only for the length of the request: the client never starts or ends it. Because the session is created and ended inside the same transaction as the fix, a failure at any step leaves no session behind, and the next fix can start its own.

**One transaction across several handlers.** The handlers in steps 3b–3f also run on their own for other endpoints, where each one starts and commits its own transaction. To let them run inside the runner's transaction, each of them wraps its work in `withTransaction(uow, work)` (`packages/core/src/application/shared/transaction/with-transaction.ts`) instead of calling `startTransaction`, `commit` and `rollback` itself:

- **No transaction open** (the handler is called on its own): `withTransaction` starts one, commits it when the work succeeds, and rolls it back when the work fails. This is the same behaviour as before.
- **A transaction already open** (the handler is called by the runner): `withTransaction` uses the open transaction. It does not start, commit or roll back. After the work it writes the pending-change cache to the DB (`uow.applyCachedActions()`), which is what `commit()` would have done first, so the next handler reads the staged edits. An error is passed up to the runner, which rolls back.

For example, `ApplyChangesHandler` called from `POST /commit-changes` commits its own transaction, as before. Called from the runner in step 3d, its writes stay uncommitted until step 3g, so a failure in step 3e or 3f rolls back the saved link too.

All the handlers share the runner's `UnitOfWork`, so they use the same DB connection and transaction. The runner also clears the session's in-memory natural IDs when it rolls back, because `StartSessionHandler` loaded them in step 3b.

**An edit session already open.** Only one session per project can be open, so the runner cannot start one while the user is editing. An insert fix then fails with 409 `UPLOAD_FIX_SESSION_OPEN`, and the user saves or discards their edits first. An accept fix needs no session, so it works while an edit session is open.

**The commands an upload fix can use:**

| Command | Used for | Payload (IDs as strings) | What it does |
|---|---|---|---|
| `ResolveUploadIssueCommand` | Every upload code that can leave an entity out: all type 1 and type 3 codes, and the type 2 "leave it out" options | `uploadIssueKey` | The user accepts that the entity stays out of the project; the stored issue is removed. Needs no session |
| `CreateDataLinkCommand` | Inserting a held-back data link (§9, "Link fix commands") | The existing create-data-link payload | Creates the link with the usual checks; the runner removes the issue |
| `CreateControlLinkWithIntentsCommand` | Inserting a held-back control link (§9, "Link fix commands") | The existing create-control-link payload plus `intentIds` | Runs the existing create-control-link handler, then the existing patch-control-link handler with the file's intents, each with its usual checks; the runner removes the issue |

The runner accepts only these command types; a stored fix option with any other `commandType` fails with 400. Insert fixes use the existing create commands, so their checks, and the commit checks run by apply changes, apply to a fix exactly as to the same edit made by hand. If a check fails, the user can pick another fix option. The create commands do not remove the issue; the runner does, in step 3e. `ResolveUploadIssueCommand` and `CreateControlLinkWithIntentsCommand` are not registered in `FixCommandDispatcher`, so `POST /apply-fix` refuses them.

**A warning cannot be fixed.** A type 2a issue (§5.9.1) has no fix options, so any `fixOptionId` sent with its key gives 400 `UPLOAD_FIX_OPTION_NOT_FOUND` and nothing runs. The warning stays stored until the file is uploaded again.

**No acknowledge endpoint.** No `POST /acknowledge-data-loss` is built; every upload issue is cleared through its own fix. The existing `AcknowledgeDataLossCommand` and its handler stay in the code, unused.

**Tests:**
- Core unit, `withTransaction`:
  - no transaction open: starts one, commits on success, rolls back on failure;
  - a transaction open: no second start, no commit, no rollback; the pending-change cache is written; an error is passed up;
  - nested calls: one start and one commit, by the outer call; a failure in an inner call rolls back once.
- Core unit, `FixUploadIssueHandler`:
  - insert fix: one transaction; session, create, apply, issue removal and end session run in that order, then one commit;
  - the create check fails, the commit checks fail, the issue removal fails, or ending the session fails: rollback, no commit, and the session's in-memory natural IDs are cleared;
  - an edit session is already open: 409, rollback, and nothing changes;
  - accept fix: no session is opened, and the issue is removed in one transaction;
  - unknown key: 404; the same key sent twice: the second call gets 404;
  - unknown fix option, or missing or extra inputs: 400, naming the field;
  - a declared input with a valid value: accepted, and the value reaches the command;
  - a value that does not match its spec's type (`"abc"` or `""` for `NUMBER`, `"yes"` for `BOOLEAN`), or is not text: 400, and nothing runs;
  - the key of a warning (type 2a): 400, and the warning stays.
- Core unit, `CreateControlLinkWithIntentsCommand`'s handler: it runs the create handler, then the patch handler on the new link with the payload's intents; when either fails, the error is passed up and nothing is committed.
- Core unit, the handlers that use `withTransaction` (`StartSessionHandler`, `EndSessionHandler`, `ApplyChangesHandler`, `CreateDataLinkHandler`, the control-link create handlers): called on their own, they commit and roll back as before.
- Core unit, `ResolveUploadIssueCommand`: the matching stored issue is removed; other stored issues stay.
- E2E: see each rule section. In addition:
  - with an edit session open, an insert fix returns 409 and changes nothing;
  - when `removeUploadIssue` fails during an insert fix, no link is saved, the issue stays, and no session is left (a new session can start); the same fix then succeeds when tried again.

---

### 5.10 Implement `findDataLinksByFile()`, `findControlLinksByFile()` and `findUsecasesByFile()`

Needed by ARC-LINK-008 (§9.7), the only link rule that runs on DB data. All three read committed tables only (no session, no overlay), like `findModulesByFile()` (§5.6).

**`findDataLinksByFile(fileSystemId)`:**
- One query on `data_links` filtered by `fileSystemId`.
- Each row is mapped with the existing `toDataLink(row)` in `queries/link/link-entity-mappers.ts`.
- Subsystem data link segments are not loaded; no rule uses them.

**`findControlLinksByFile(fileSystemId)`:**
- One query on `control_links` filtered by `fileSystemId`.
- Each row is mapped with the existing `toControlLink(row)` in `queries/link/link-entity-mappers.ts`.
- Subsystem control link segments are not loaded; no rule uses them.

**`findUsecasesByFile(fileSystemId)`:**
1. Load the `use_cases` rows for the file.
2. Load, in chunks of at most 999 use case IDs (SQLite variable limit, same as §5.6):
   - `UsecaseGkvValues` → `keyVector.valueSystemIds`
   - `UseCaseSubgraph` → `subgraphSystemIds`
   - `UseCaseSubgraphPair` → `subgraphPairs`
3. Build each `UseCase` with `new UseCase({systemId, fileSystemId, keyVector, alias, aliasId, subgraphSystemIds, subgraphPairs, type})`. Categories and `orderedKeys` are not loaded; no rule uses them.

`findSubgraphsByFile()` stays a stub: no rule designed so far reads subgraphs from DB data.

**Integration tests** (`packages/infrastructure/persistence/tests/integration/repositories/validation/`), using the seed pattern of `find-modules-by-file.spec.ts`:
- `find-data-links-by-file.spec.ts`: links of the file are returned with their link type and subgraphs; links of another file are not; a file with no links gives `[]`.
- `find-control-links-by-file.spec.ts`: the same cases for control links.
- `find-usecases-by-file.spec.ts`: a use case comes back with its key vector values, subgraphs and subgraph pairs; a use case with no pairs gives `subgraphPairs: []`; a file with no use cases gives `[]`.

**Blocked rules that become unblocked:** ARC-LINK-008.

---

## 6. Context Profile Changes

After §5.1–§5.4 are complete, the full `FileValidationContext` hierarchy is:

```
BaseValidationContext
  ├── ModuleValidationContext
  │     modules, definitions, modulesBySystemId, usecasesByModuleSystemId
  ├── LinkValidationContext
  │     dataLinks, controlLinks, modulesBySystemId, usecasesByModuleSystemId
  ├── ContainerValidationContext
  │     containers, containersBySystemId, propDefBySystemId
  └── SubgraphPropertyValidationContext
        subgraphPropertyDefinitions

FileValidationContext extends all of the above, plus:
  subgraphs, subgraphsBySystemId, modulesBySubgraphSystemId, usecases
```

Each rule is typed to the minimal profile it needs. The engine always passes `FileValidationContext`, which satisfies every profile constraint.

**Upload-only profile.** `UploadValidationContext` (§5.9.5) also extends `BaseValidationContext`, but it is not part of `FileValidationContext`. It holds what the type 2 and 2a upload rules need from the file; today that is the link candidates with every copy found in the file, the subgraphs and SG-pairs of the file's use cases, and one decision per link. Only the upload rule step builds it, and later upload rules for other entity types add their fields to it.

### Updated `FileValidationContext` declaration

```typescript
export interface FileValidationContext
  extends LinkValidationContext,
    ModuleValidationContext,
    ContainerValidationContext,
    SubgraphPropertyValidationContext {
  subgraphs: ReadonlyArray<Subgraph>;
  subgraphsBySystemId: ReadonlyMap<number, Subgraph>;
  modulesBySubgraphSystemId: ReadonlyMap<number, ReadonlyArray<SpfModule>>;
  usecases: ReadonlyArray<UseCase>;
}
```

### `ISSUE_ENTITY_TYPE` additions required

The following entity types are referenced in `requiredEntityTypes` declarations but may not yet be present in `ISSUE_ENTITY_TYPE`:
- `Container` — already present ✓
- `ContainerPropertyDefinition` — already present ✓
- `SubgraphPropertyDefinition` — already present ✓
- `ControlLink` — already present ✓

No additions needed; all required entity types are already in the enum.

---

## 7. Rule Designs — Module Rules

### 7.1 ARC-MOD-001 — Missing Module Definition

**Upload issue type:** 1 — entity cannot be created (§5.9.4)
**Reported by:** `SpfModuleBuilder` during upload. This is not a `ValidationRule` class.
**Issue fact factory:** `newModuleDefinitionNotFoundIssue()` (returns an `IssueFact`) in `packages/core/src/domain/validation/upload/upload-build-issue.factory.ts`
**Severity:** `ERROR` (category `BLOCKING`, derived from severity)
**Groups:** none. The issue is created during upload and stored in `files.upload_issues` (§5.9.2).
**QACT Code:** E104
**Description:** A module instance's module definition cannot be found for the processor of its container, so the module is not loaded.
**Fix:** `ResolveUploadIssueCommand` — removes the stored issue (§5.9.7). Nothing can be inserted, because the definition does not exist.
**DB Constraint:** Yes — FK on `definitionSystemId`

**Replaces the stub rule.** The stub `MissingDefinitionRule` (`rules/module/missing-definition.rule.ts`) and its unit test are deleted, and it is removed from `ValidateFileQueryHandler`. It never ran during upload. Run through `POST /validate` with `UPLOAD_FILE`, it reported every module, because `findDefinitionsByFile()` still returns `[]`.

**Why it is reported by the builder.** `SpfModuleBuilder.processModuleInfo()` builds one `SpfModule` per module instance. It cannot build the module when either lookup fails:

| Lookup | Where | Today |
|---|---|---|
| The AWSP module definition with the instance's `moduleId` | `processModuleInfo()` | Throws "Module definition not found for ID" |
| The definition systemId for (container's processor, `moduleId`) | `getDefinitionSystemId(procId, moduleId)` | Throws "No module definition systemId mapping found" |

The error is caught, the module is skipped, and an `ERR_2004` (`INVALID_ENTITY_DATA`) issue is added to the general issue list. That issue is shown once in the upload response and not stored. The second lookup is keyed by the container's processor, so it already checks that the definition belongs to the right processor domain.

**Algorithm** (in `SpfModuleBuilder.processModuleInfo`, before `convertSpfModuleInstance`):

```
moduleDefinition = AWSP definition with id === moduleInstance.moduleId
processorId      = containerProcessorMap.get(moduleInfo.containerId)
definitionSystemId = foreignKeyMapper.getModuleDefinitionSystemId(processorId, moduleInstance.moduleId)

if processorId is known AND (moduleDefinition is not found OR definitionSystemId is not found):
  uploadIssueFacts.push(newModuleDefinitionNotFoundIssue(moduleInstance, processorId))
  log spf_module_definition_not_found
  skip this module instance
```

- **The container's processor is unknown.** Module definitions are grouped by processor: the same module ID can have a different definition on each processor. Without the processor of the instance's container, the definition cannot be looked up, so this is not ARC-MOD-001. The module is skipped with today's `ERR_2004` general issue, which is shown once in the upload response and not stored. At save time, ARC-CON-001 (§8.1) reports the container's missing property. The `ERR_2004` message is "Module definition not found for ID" when no AWSP definition has the instance's `moduleId`, and "No processor ID found for container" otherwise.
- Other conversion errors keep today's `ERR_2004` general issue.
- **Knock-on:** the skipped module's data and control links cannot find it either, so each gives an ARC-LINK-002 or ARC-LINK-004 issue (§9.1, §9.3).

**Returning the issues to the upload code:** the module build result gets an `uploadIssueFacts: IssueFact[]` field next to `issues`. `UploadFileOrchestrator` adds them to `this.uploadIssueFacts` (§5.9.2).

**Issue fact** (§5.8):
```typescript
// ISSUE_CODE.MOD_DEFINITION_NOT_FOUND = 'ARC-MOD-001'
// IssueContextMap row:
//   CodeContext<NoRelated,
//     {instanceId: number; moduleId: number; processorId: number; uploadIssueKey: string},
//     {RESOLVE: Context}>
{
  code: ISSUE_CODE.MOD_DEFINITION_NOT_FOUND,
  severity: ERROR,
  category: BLOCKING,
  params: {
    instanceId, moduleId, processorId,
    uploadIssueKey: buildUploadIssueKey('ARC-MOD-001', moduleRecordKey(instanceId)),
  },
  fixOptions: [{
    id: 'resolve-upload-issue',
    kind: 'RESOLVE',
    commandType: 'ResolveUploadIssueCommand',
    commandPayload: { uploadIssueKey },
    requiredClientInputs: [],
  }],
  // no impactedEntity: the module is never created, so it has no systemId (§5.8, "Naming entities during upload")
}
```

**Templates:**
- Message: `Module instance ${hex(instanceId)} (module ID ${hex(moduleId)}) was not loaded: its module definition cannot be found for processor ${hex(processorId)}.`
- `RESOLVE`: `Accept that this module is not loaded and remove the issue.`

**Record key** (in `upload-issue-key.ts`, §5.9.3): `moduleRecordKey(instanceId)` → `${hex(instanceId)}`.

**Unit tests** (`SpfModuleBuilder`):
- Definition found for the processor → module built, no issue
- AWSP definition missing → no module; one ARC-MOD-001 issue with its `uploadIssueKey` and the resolve fix
- AWSP definition exists but not for this processor → no module; one ARC-MOD-001 issue
- Container's processor unknown, an AWSP definition has the `moduleId` → no module; `ERR_2004` "No processor ID found for container", no ARC-MOD-001
- Container's processor unknown, no AWSP definition has the `moduleId` → no module; `ERR_2004` "Module definition not found for ID", no ARC-MOD-001

**Upload test:** an upload with a module instance whose definition is missing returns one ARC-MOD-001 issue in the response and stores it in `files.upload_issues`. The status stays `READY`, and a following `POST /validate` returns the issue with `blockedSave: true`. Fixing it with `POST /upload-issues/fix` and the resolve option removes the issue without opening a session, and a following `POST /validate` no longer returns it.

---

### 7.2 ARC-MOD-005 — Zero-Key CKV Alongside Non-Zero CKV Entries

**Class:** `ZeroCkvMixRule`
**File:** `packages/core/src/domain/validation/rules/module/zero-ckv-mix.rule.ts`
**Severity:** `ERROR`
**Groups:** `SAVE_FILE`
**Required entity types:** `SpfModule`
**Context profile:** `ModuleValidationContext` (only `modules` needed)
**QACT Code:** E153
**Description:** A module instance must not have a zero-key CKV entry when it also has one or more non-zero CKV entries. A zero-key CKV entry is only valid when it is the sole CKV entry for that module instance.
**Fix:** Yes — remove zero-CKV entry from affected module instances
**DB Constraint:** No

**Algorithm:**

```
For each module in context.modules:
  const hasZero = module.ckvs.some(ckv => ckv.valueDefinitionSystemIds.length === 0)
  const hasNonZero = module.ckvs.some(ckv => ckv.valueDefinitionSystemIds.length > 0)
  if hasZero && hasNonZero:
    zeroCkv = module.ckvs.find(ckv => ckv.valueDefinitionSystemIds.length === 0)
    → emit issue
```

**Issue fact** (§5.8):
```typescript
// ISSUE_CODE.MODULE_ZERO_CKV_MIX = 'ARC-MOD-005'
// IssueContextMap row:
//   CodeContext<{zeroKeyCkv: EntityRef<'Ckv'>}, {nonZeroCount: number}, {REMOVE_ZERO_CKV: Context}>
{
  code: ISSUE_CODE.MODULE_ZERO_CKV_MIX,
  severity: ERROR,
  category: BLOCKING,
  impactedEntity: { entityType: 'SpfModule', systemId: module.systemId },
  relatedEntities: { zeroKeyCkv: { entityType: 'Ckv', systemId: zeroCkv.systemId } },
  params: { nonZeroCount },
  fixOptions: [{
    id: 'remove-zero-ckv',
    kind: 'REMOVE_ZERO_CKV',
    commandType: 'RemoveCkvsCommand',
    commandPayload: { spfModuleSystemId: String(module.systemId), ckvSystemIds: [String(zeroCkv.systemId)] },
    requiredClientInputs: [],
  }],
}
```

**Templates:**
- Message: `${impactedEntity.displayName} has a zero-key CKV entry alongside ${nonZeroCount} non-zero CKV entries.`
- `REMOVE_ZERO_CKV`: `Remove the zero-key CKV entry from ${impactedEntity.displayName}.`

The module is in the DB, so its name is read when the facts are rendered (§3.2, step 5).

**Unit tests:**
- Module with only zero-key CKV → no issue
- Module with only non-zero CKV entries → no issue
- Module with both zero and non-zero → issue with remove fix option

---

## 8. Rule Designs — Container Rules

### 8.1 ARC-CON-001 — Missing Required Container Property

**Class:** `MissingContainerPropertyRule`
**File:** `packages/core/src/domain/validation/rules/container/missing-container-property.rule.ts`
**Severity:** `ERROR`
**Groups:** `SAVE_FILE`
**Required entity types:** `Container`, `ContainerPropertyDefinition`
**Context profile:** `ContainerValidationContext`
**QACT Code:** E107
**Description:** A container is missing one or more property data entries that are required by its container property definitions.
**Fix:** No for now (detect only) — a fix that adds the missing property with default data is blocked, see "Fix" below
**DB Constraint:** No

**Prerequisite:** the loaders in §5.2 and §5.3 (done).

> **`SAVE_FILE` only, by design:** a missing container property can be seen in the DB, so this is not an upload rule (§5.9.5, "Which rules run during upload").

**Algorithm:**

```
For each container in context.containers:
  For each propDef in context.propDefBySystemId.values():
    if !container.properties.has(propDef.systemId):
      → emit issue
```

Every definition in the file is required for every container: definitions are not grouped by container type (§5.3), and `buildContainerWithDefaults` seeds a row for every definition on every new container. A property row whose payload is `null` counts as present; a null payload is how defaults are seeded today, and parse validity is ARC-CON-002's concern.

**Fix — BLOCKED (`fixOptions: []`).** The fix cannot be built because these functions do not exist yet:
- `ContainerRepository.addPropertyData()` — missing. Nothing can insert a `container_property_data` row on an existing container: `setPropertyData` only updates and throws for a missing row, and rows are only inserted by `createContainer`. The property-row `writeCreate` loop in `createContainer` can be shared with the new method.
- `AddContainerPropertyWithDefaultCommand` and its handler and registry entry — missing.
- `serializeDefaultParameterData()` — missing (still a TODO in `buildContainerWithDefaults`). Without it the fix could only insert a null placeholder payload, not real default data.

**Issue fact** (§5.8):
```typescript
// ISSUE_CODE.CONTAINER_MISSING_PROPERTY = 'ARC-CON-001'
// IssueContextMap row:
//   CodeContext<{property: EntityRef<'ContainerPropertyDefinition'>}>
{
  code: ISSUE_CODE.CONTAINER_MISSING_PROPERTY,
  severity: ERROR,
  category: BLOCKING,
  impactedEntity: { entityType: 'Container', systemId: container.systemId },
  impactedUsecases: [],
  relatedEntities: {
    property: {
      entityType: 'ContainerPropertyDefinition',
      systemId: propDef.systemId,
      identity: { name: propDef.name, naturalId: propDef.naturalId },
    },
  },
}
```

The rule holds the property definition, so it sets `identity`, and the property is named without a DB read (§5.8). `ContainerPropertyDefinition` is in `EntityIdentityMap` with its name and natural ID (the property ID from the ACDB), and `IdentityFormatter` labels it `Container property`.

**Template:** `${impactedEntity.displayName} is missing the required ${property.displayName}.`

Example: "Container 0x00000003 is missing the required Container property 'Heap' (0x08001000)."

> **impactedUsecases — BLOCKED (always `[]`).** Deriving it means container → modules (`module.containerSystemId`) → `usecasesByModuleSystemId`, which is built from the loaded use cases. This function is missing:
> - `findUsecasesByFile()` in `TypeOrmValidationQueryRepository` — a stub that returns `[]` today; §5.10 implements it.
>
> `ZeroCkvMixRule` (ARC-MOD-005) and ARC-CON-002 return `[]` for the same reason. Revisit all three together once §5.10 is done.

**Unit tests:**
- Container with every definition → no issue
- Container missing one property → one issue
- Container missing two properties → one issue per missing property
- Property row with a null payload → counts as present, no issue
- No definitions in the file → no issues
- Two containers, only one incomplete → one issue, on the incomplete container

> **Status: done (detect only)** — rule, registration and e2e tests implemented. The fix and `impactedUsecases` stay blocked as described above.

---

### 8.2 ARC-CON-002 — Container Property Payload Parse Failure

**Class:** `ContainerPropertyParseRule`
**File:** `packages/core/src/domain/validation/rules/container/container-property-parse.rule.ts`
**Constructor:** `payloadParses: PayloadParses` — a function `(payload, elementsStructure) => boolean`, see "Parse failure detection"
**Severity:** `ERROR`
**Groups:** `SAVE_FILE`
**Required entity types:** `Container`, `ContainerPropertyDefinition`
**Context profile:** `ContainerValidationContext`
**QACT Code:** E108
**Description:** Container property payload fails to parse according to its definition.
**Fix:** No
**DB Constraint:** No

**Algorithm:**

```
For each container in context.containers:
  For each [propDefSystemId, propValue] in container.properties:
    propDef = context.propDefBySystemId.get(propDefSystemId)
    if propDef not found: skip

    payload = propValue.getPayloadCopy()
    if payload is null: skip

    if !payloadParses(payload, propDef.elementsStructure):
      → emit issue
```

> **Parse failure detection:** the parser lives in the application layer and domain code must not import it (ESLint `no-restricted-imports`: "domain must not import application"). So the rule receives `payloadParses` through its constructor. The handler passes `containerPayloadParses` from `packages/core/src/application/validation/container-payload-parses.ts`, which calls `parseParameterData`. `parseParameterData` never throws — on any error it returns a single fallback element with `dataType: DATA_TYPE.RawData`. `RawData` is also a valid element data type in general, but container property definitions never declare it, so any `RawData` element in the result can only come from the fallback. `containerPayloadParses` treats it as a parse failure. It looks at `ConfigElement` entries only, because struct elements have no `dataType`.

> **Out of scope:** payloads that are too long are not detected — the parser ignores trailing bytes. A NULL `elements_structure` is loaded as an empty string and is reported as a parse failure.

> **Status: done** — rule, loaders and e2e tests implemented.

**Issue fact** (§5.8):
```typescript
// ISSUE_CODE.CONTAINER_PROPERTY_PARSE_FAILURE = 'ARC-CON-002'
// IssueContextMap row:
//   CodeContext<{property: EntityRef<'ContainerPropertyDefinition'>}>
{
  code: ISSUE_CODE.CONTAINER_PROPERTY_PARSE_FAILURE,
  severity: ERROR,
  category: BLOCKING,
  impactedEntity: { entityType: 'Container', systemId: container.systemId },
  impactedUsecases: [],
  relatedEntities: {
    property: {
      entityType: 'ContainerPropertyDefinition',
      systemId: propDef.systemId,
      identity: { name: propDef.name, naturalId: propDef.naturalId },
    },
  },
}
```

The property is named the same way as in ARC-CON-001 (§8.1).

**Template:** `The payload of ${property.displayName} on ${impactedEntity.displayName} does not parse.`

Example: "The payload of Container property 'Heap' (0x08001000) on Container 0x00000003 does not parse."

---

## 9. Rule Designs — Link Rules

**Link rules at a glance:**

| Code | What is wrong | Upload issue type (§5.9.1) / group | Severity | Section |
|---|---|---|---|---|
| ARC-LINK-002 | A data link's module, port or subgraph cannot be found | Type 1 — reported by the builder | `ERROR` | §9.1 |
| ARC-LINK-003 | A link is stored both as a dangling link and as an SG-pair link | Type 2a — corrected during upload; type 2 when a use case holds both subgraphs but does not list the pair | `WARNING` / `ERROR` | §9.2 |
| ARC-LINK-004 | A control link's module, control port or subgraph cannot be found | Type 1 — reported by the builder | `ERROR` | §9.3 |
| ARC-LINK-005 | A control link's intents are not valid for its modules | `SAVE_FILE` | `ERROR` | §9.4 |
| ARC-LINK-006 | The same data link is stored twice in one subgraph or one SG-pair | Type 2a — corrected during upload | `WARNING` | §9.5 |
| ARC-LINK-007 | The same control link is stored twice in one subgraph or one SG-pair, or its copies have different heap or intents | Type 2a when the copies are the same; type 2 when they differ | `WARNING` / `ERROR` | §9.6 |
| ARC-LINK-008 | A dangling link's two subgraphs are in the same use case | `SAVE_FILE`, and type 2 — upload rule | `ERROR` | §9.7 |
| ARC-LINK-013 | A dangling link is stored in only one of its two subgraphs | Type 2 — upload rule | `ERROR` | §9.8 |

**Kinds of link.** Several rules depend on where the file stores a link:

| Kind | Modules are in | Stored in the file | Stored in the DB |
|---|---|---|---|
| Subgraph-internal link | One subgraph | Once, in that subgraph's link property | One row; `sourceSubgraph == destSubgraph` |
| SG-pair link (use-case level) | Two subgraphs | Once, in the SG-pair data | One row; `linkType` `NORMAL` or `EC` |
| Dangling link (subgraph level) | Two subgraphs | Twice: once in the source subgraph's link property and once in the destination's | One row; `linkType` `INTER_USECASE` |

The upload marks a copy from a subgraph's link property as dangling (`isInterGraph = true`) when one of its modules is outside that subgraph (`data-links-property.ts`, `control-links-property.ts`).

**Terms used by the link rules:**
- **Copy:** one record of a link in the file. A link can have several copies, in several places.
- **Form:** how a link that crosses two subgraphs is stored — as a dangling link (`INTER_USECASE`) or as an SG-pair link (`NORMAL`, or `EC` when the UI metadata marks the link as EC). A link inside one subgraph has only one form.
- **A use case holds A and B:** subgraphs A and B are both in the use case's subgraph list.
- **A use case lists the pair A→B:** a use case that holds A and B has A→B in its SG-pair list. The direction matters (see "What use cases contain" below).
- **Payload** (control links only): the heap and intents of a copy. Two payloads are the same when the heaps are equal and the intents are the same set; order and repeated IDs do not matter.

**Link candidates and the link rule step.** This applies the general upload rule step (§5.9.5) to links.

**Where:** `UploadFileOrchestrator`, Phase 5, right after `buildDataLinks()` and `buildControlLinks()` and before `completeSubsystems()` and the link inserts. At this point the modules and subgraphs are built, so their system IDs are known. The orchestrator fills `subgraphIdentities` in the context from the subgraphs it built earlier in the upload.

**Why the builders must change.** Today both link builders remove records with the same modules and ports before building, keep the first one and only log a count. The upload rules need every copy and where it came from in the file, so the builders keep all copies on one candidate instead.

**Keeping where each record came from.** `EntityBuilderService.buildDataLinks()` / `buildControlLinks()` no longer flatten the records into one list. They pass each record with its origin:
- a record from a subgraph's link property → origin `SUBGRAPH`, with that subgraph's ID;
- a record from the SG-pair data → origin `SUBGRAPH_PAIR`, with the pair's source and destination subgraph IDs.

**One candidate per link, with all its copies.** The builders group records by the duplicate key they use today. Each group gives one candidate: one built `DataLink` / `ControlLink` (system ID assigned, `linkType` from the first copy) plus every copy found. The rule step can then change `linkType` to the form it decides on (see "How the link rules decide" below). Records whose endpoints cannot be found are type 1 and never become candidates (§9.1, §9.3).

A control link copy also keeps its own payload: `ControlLinkRecordCopy` adds `heapId` and `intentIds` to `LinkRecordCopy`. The candidate's `copies` are `ControlLinkRecordCopy` values, so no copy's heap or intents are lost when copies are grouped. The control link builder no longer collects port intents; the rule step does, from the links it keeps.

**New domain types** (`packages/core/src/domain/validation/upload/upload-link-candidate.ts`):

```typescript
export const LINK_RECORD_ORIGIN = {
  Subgraph: 'SUBGRAPH',
  SubgraphPair: 'SUBGRAPH_PAIR',
} as const;
export type LinkRecordOrigin =
  (typeof LINK_RECORD_ORIGIN)[keyof typeof LINK_RECORD_ORIGIN];

/** One copy of a link record as it appears in the uploaded file. */
export interface LinkRecordCopy {
  /** Where in the file this copy was stored. */
  origin: LinkRecordOrigin;
  /** For SUBGRAPH: systemId of the subgraph whose link property held this copy. Undefined for SUBGRAPH_PAIR. */
  subgraphSystemId?: number;
  /** For SUBGRAPH_PAIR: systemId of the pair's source subgraph. Undefined for SUBGRAPH. */
  pairSourceSubgraphSystemId?: number;
  /** For SUBGRAPH_PAIR: systemId of the pair's destination subgraph. Undefined for SUBGRAPH. */
  pairDestSubgraphSystemId?: number;
  /** True for a dangling copy: stored in a subgraph property with one endpoint outside that subgraph. Always false for SUBGRAPH_PAIR. */
  isInterGraph: boolean;
}

/** A data link built from the file, with every copy of it the file contains. */
export interface UploadDataLinkCandidate {
  /** The built link. Inserted unless an upload rule flags it. */
  link: DataLink;
  /** Every copy of this link in the file, in file order. Never empty. */
  copies: ReadonlyArray<LinkRecordCopy>;
  /** The link's source port, with its identity (module and port). Names the link in issues. */
  sourcePort: DataPortRef;
  /** The link's destination port, with its identity (module and port). Names the link in issues. */
  destinationPort: DataPortRef;
  /** The file's own IDs for the link. Used in `uploadIssueKey`. */
  fileIds: {
    /** Source module instance ID from the file. */
    sourceInstanceId: number;
    /** Source port ID from the file. */
    sourcePortId: number;
    /** Destination module instance ID from the file. */
    destinationInstanceId: number;
    /** Destination port ID from the file. */
    destinationPortId: number;
  };
}

/** One copy of a control link record, with its own payload. */
export interface ControlLinkRecordCopy extends LinkRecordCopy {
  /** The heap ID this copy stores. */
  heapId: number;
  /** The intent IDs this copy stores, as in the file. */
  intentIds: ReadonlyArray<number>;
}

/** A control link built from the file, with every copy of it the file contains. */
export interface UploadControlLinkCandidate {
  /** The built link. Inserted unless an upload rule holds it back. */
  link: ControlLink;
  /** Every copy of this link in the file, in file order, each with its payload. Never empty. */
  copies: ReadonlyArray<ControlLinkRecordCopy>;
  /** Peer 1's control port, with its identity (module and port). Names the link in issues. */
  peer1Port: ControlPortRef;
  /** Peer 2's control port, with its identity (module and port). Names the link in issues. */
  peer2Port: ControlPortRef;
  /** The file's own IDs for the link. Used in `uploadIssueKey`. */
  fileIds: {
    /** Peer 1 module instance ID from the file. */
    peer1InstanceId: number;
    /** Peer 1 control port ID from the file. */
    peer1PortId: number;
    /** Peer 2 module instance ID from the file. */
    peer2InstanceId: number;
    /** Peer 2 control port ID from the file. */
    peer2PortId: number;
  };
}
```

A candidate is built only when both ends were found (§9.1, §9.3), so its two port references are always set. The builder takes them from the `ForeignKeyMapper` getters it already calls for the endpoint checks.

**What a held-back link is kept out of:**
- Held-back links are not passed to `completeSubsystems()`, not inserted, and not passed to `buildAndInsertUsecases()`. Use cases get their SG-pairs from the file's use-case data, not from the links; the links only feed `computeUsecaseType()`.
- A held-back control link puts no intents on its two control ports. The rule step builds the port intents from the kept control links only; each kept link has exactly one payload. Different kept links on the same port add their intents to that port, as before. The intents of a held-back link are carried by its fix options instead, and set when the user applies one (see "Link fix commands" below).

  *Why:* if the held-back link's intents were stored on its ports, the user's choice between copies with different intents would come too late: the ports would already have the first copy's intents. Also, the create handler uses a port's stored intents only when the port already has links, so stored intents of a link that is the only link at its port would not be used by the fix anyway.

**Tests:**
- Core unit (`EntityBuilderService`, both link builders): records keep their origin; records with the same key become one candidate with all copies, in file order; every control link copy keeps its own heap and intents.
- Core unit (rule step): port intents come from kept control links only; a held-back control link adds none.

**Link fix commands.** The link rules' insert fixes are run by `POST /upload-issues/fix` (§5.9.7). The command does not remove the issue; the runner removes it in the same transaction that saves the link.

| Command | Payload (IDs as strings) | What it does | Used by |
|---|---|---|---|
| `CreateDataLinkCommand` | `linkType`, `sourceModuleSystemId`, `sourcePortSystemId`, `destinationModuleSystemId`, `destinationPortSystemId` | Creates the data link, with the checks of `CreateDataLinkHandler` | ARC-LINK-008, 013 |
| `CreateControlLinkWithIntentsCommand` | `linkType`, `peerNodeASystemId`, `nodeAPortSystemId`, `peerNodeBSystemId`, `nodeBPortSystemId`, `heapId`, `intentIds` | 1. `CreateControlLinkFlatHandler` creates the link with `heapId`, with all its checks. 2. `PatchControlLinkPropertiesHandler` sets the link's intents to `intentIds`, with all its checks | ARC-LINK-007, 008, 013 |

`intentIds` is a comma-separated list, for example `"10,20"`, because every payload value is a string.

**Why the control link fix has two steps.** The create command has no intents field: the create handler works the intents out from the ports (the intents already stored on a port that has links, otherwise the intents the module definition allows). So with the create command alone, two options that keep copies with different intents would create the same link. The patch handler is the existing way to set a control link's intents. Both handlers run inside the runner's one transaction (§5.9.7), so a failure in either step rolls back the whole fix. The patch handler sets the intents on every port joined to the link's ports through control links, not only on the link's own two ports; this is its normal behavior and the same as setting the intents by hand. `CreateControlLinkWithIntentsCommand` is used only by upload fixes and is not registered in `FixCommandDispatcher`.

A held-back link connects two module ports directly, so the `...WithSubsystems` variants of the create commands are not used.

The create checks apply to a fix as to the same link added by hand. For example, `validateLinkType()` in `data-link-endpoint-validation.ts` rejects an `INTER_USECASE` data link whose two subgraphs are in the same use case. The link rules never offer such an option: an insert option is offered only when the file's use-case data lets it pass the create checks.

E2E: a control link whose copies have different intents gets ARC-LINK-007; fixing it with the second copy's option → the issue is gone from `POST /validate`, the link exists in `control_links` with the second copy's heap, its ports have the second copy's intents, and no session is active.

**Link upload issue facts.** Upload link issues (types 1, 2 and 2a) are rendered at upload without DB reads (§5.8). A held-back link is never in the DB, and a corrected link has no systemId the renderer can read at upload, so neither is named by a reference; a link is named by its ends:
- type 1 (ARC-LINK-002, ARC-LINK-004): an end that was found is a reference in `relatedEntities`, and an end that was not found is named by the file's own IDs in `params`, as §9.1 and §9.3 describe;
- types 2 and 2a (ARC-LINK-003, 006, 007, 008 upload shape, 013): both ends were found, so the link is named by its two port references in `relatedEntities` — `sourcePort` and `destinationPort` for a data link, `peer1Port` and `peer2Port` for a control link — taken from the candidate. Their `params` have no file IDs;
- every type 1, 2 and 2a link code also has `uploadIssueKey` (§5.9.3), built from the file IDs, and codes that cover both kinds of link have `linkKind: 'DATA' | 'CONTROL'`;
- a code that has more than one shape has `issueForm` in `params`, a fixed word that says which shape the fact has, for example `'CORRECTED'` for a warning. Each rule section lists its values.

Use cases are not named in upload link issues, only subgraphs: at the time the rules run, the use cases have not been built and have no systemId. The two subgraphs, named with `subgraphIdentities`, are enough for the user to find the use case.

A link gets at most one `ERROR` fact. It can get several `WARNING` facts, one per correction, each with a different code, so their keys never collide.

In type 2 and 2a messages the link is written as `from ${sourcePort.displayName} to ${destinationPort.displayName}` for a data link and `between ${peer1Port.displayName} and ${peer2Port.displayName}` for a control link.

`params` values can only be strings or numbers, so a list of things is passed as a comma-separated list of fixed words (for example `missing: 'SOURCE_MODULE,DESTINATION_PORT'`), and the template turns each word into text. The producer still writes no text.

The record keys for links are in `upload-issue-key.ts` (§5.9.3):
- `dataLinkRecordKey(fileIds)` → `${hex(sourceInstanceId)}:${hex(sourcePortId)}->${hex(destinationInstanceId)}:${hex(destinationPortId)}`
- `controlLinkRecordKey(fileIds)` → the same order-independent key the control-link builder uses to find duplicates today

**What use cases contain.** Choosing a link's form needs the use cases, but the use cases are built after the links. So before the rule step, `EntityBuilderService.buildUsecaseContents(parsedAcdb)` reads the file's use-case data and builds `UsecaseContents` (`packages/core/src/domain/validation/upload/usecase-contents.ts`). For each use case it holds the set of subgraph systemIds and the set of directed SG-pairs, mapped with the `ForeignKeyMapper` (the subgraphs are already built, so their mappings exist). A subgraph or pair the mapper cannot find is skipped, as `UsecaseBuilder` does. It answers two questions:
- `holdBoth(a, b)`: does some use case hold subgraphs `a` and `b`?
- `listsPair(source, dest)`: does some use case that holds both subgraphs list the pair `source→dest`, in that direction?

The direction asked about depends on the link:
- a data link: its source subgraph → its destination subgraph;
- a control link with an SG-pair copy: the direction of that SG-pair copy in the file;
- a control link with dangling copies only: peer 1's subgraph → peer 2's subgraph, as stored by the first copy.

*Example:* use case U1 holds A and B and lists B→A; use case U2 holds A and B and lists nothing. For a data link from A to B, `holdBoth(A, B)` is true and `listsPair(A, B)` is false. A pair listed by one use case is enough; other use cases that hold A and B need not list it.

`UsecaseContents` is used only at upload. The ARC-LINK-008 `SAVE_FILE` rule keeps its own check on the DB use cases (§9.7).

**How the link rules decide.** A candidate (see "Link candidates and the link rule step" above) can have several problems at once; for example, a dangling link can be stored twice in one subgraph while a use case also holds both of its subgraphs. So that every problem is taken into account and the link gets at most one error, the rule step makes one decision per candidate with `decideLinkCopies(candidate, usecaseContents)` in `packages/core/src/domain/validation/upload/link-copy-decision.ts`, and puts the decisions in the context. The rules only turn decisions into facts.

```typescript
/** What the upload does with one link candidate. */
export interface LinkCopyDecision {
  /** LOAD: inserted at upload. HOLD_BACK: not inserted; `error` says why. */
  outcome: 'LOAD' | 'HOLD_BACK';
  /** The form the link is inserted in, or that its insert fix options use. */
  linkType: DataLinkType | ControlLinkType;
  /** What the upload corrected; each becomes one warning, only when the link is inserted. */
  corrections: ReadonlyArray<LinkCopyCorrection>;
  /** Set when HOLD_BACK: the one error and what its fix options need. */
  error?: LinkCopyError;
}

/** One correction the upload made to a link's copies. */
export type LinkCopyCorrection =
  | 'MERGED_COPIES'           // copies repeated in one place were inserted once (ARC-LINK-006 / 007)
  | 'DROPPED_DANGLING_COPIES' // the SG-pair copy was kept (ARC-LINK-003)
  | 'DROPPED_SG_PAIR_COPY';   // the dangling copies were kept (ARC-LINK-003)

/** Why a link is held back. */
export interface LinkCopyError {
  /** The code of the error. */
  code: 'ARC-LINK-003' | 'ARC-LINK-007' | 'ARC-LINK-008' | 'ARC-LINK-013';
  /** Whether the pair is listed, so a "keep as SG-pair link" option can be offered. */
  pairListed: boolean;
  /** Control links whose copies differ: each distinct payload, in file order. Otherwise empty. */
  payloads: ReadonlyArray<ControlLinkPayload>;
}
```

`decideLinkCopies()` decides in three steps:

1. **Repeated copies.** Two or more copies in the same place (the same subgraph, or the same SG-pair) add `MERGED_COPIES`.
2. **The form.** From the kinds of copy and `usecaseContents`. "Complete" means one dangling copy in the source subgraph and one in the destination subgraph.

   | Copies | Use cases | Result |
   |---|---|---|
   | in one subgraph | — | that form (`linkType` as built) |
   | dangling and SG-pair | a use case holds A and B, and the pair is listed | SG-pair form; `DROPPED_DANGLING_COPIES` |
   | dangling and SG-pair | a use case holds A and B, and the pair is not listed | error ARC-LINK-003 |
   | dangling and SG-pair | no use case holds A and B; dangling copies complete | dangling form; `DROPPED_SG_PAIR_COPY` |
   | dangling and SG-pair | no use case holds A and B; a dangling copy missing | error ARC-LINK-013 |
   | dangling only | a use case holds A and B | error ARC-LINK-008 |
   | dangling only | no use case holds A and B; a copy missing | error ARC-LINK-013 |
   | dangling only | no use case holds A and B; copies complete | dangling form |
   | SG-pair only | — | SG-pair form, as before |

   The SG-pair form is `EC` when the UI metadata marks the link as EC, otherwise `NORMAL`. The dangling form is `INTER_USECASE`.
3. **The payload** (control links). When the copies have more than one distinct payload: if step 2 gave no error, the error is ARC-LINK-007; otherwise the step 2 error keeps its code. Either way `payloads` lists the distinct payloads, and each insert option is offered once per payload. The upload never picks a payload by itself: not the first copy, and not by looking at other links on the same ports, because those links can be wrong too and are not evidence of which copy is right.

The outcome is HOLD_BACK when there is an error, otherwise LOAD. A HOLD_BACK decision still lists its corrections, but no warning is made for them.

The rule step then:
- for LOAD: sets `link.linkType` to the decided form and keeps the link;
- for HOLD_BACK: holds the link back;
- returns the kept links, the error facts, the warning facts (each with its link's systemId, so the orchestrator can leave out the warnings of a link whose row the DB refused), and the port intents of the kept control links.

**Unit tests (`decideLinkCopies()`):** one test per row of the form table, and:
- copies repeated in one place, nothing else wrong → LOAD with `MERGED_COPIES`;
- the normal dangling link (one copy in each of its two subgraphs) → LOAD, no corrections;
- the first use case does not hold A and B but a later one holds them and lists the pair → SG-pair form;
- a pair listed only in the other direction → not listed, for a data link, a control link with an SG-pair copy, and a dangling-only control link;
- control copies with the same intents in a different order → one payload; different intents, or the same intents with different heaps → two payloads and ARC-LINK-007;
- different payloads together with an ARC-LINK-003, 008 or 013 error → that code, with both payloads;
- copies repeated in one place plus an error → HOLD_BACK, and no warning is made.

**Unit tests (`UsecaseContents`):** `holdBoth` and `listsPair`; the direction is checked; a pair counts only in a use case that holds both subgraphs; unmapped subgraphs are skipped.

---

### 9.1 ARC-LINK-002 — Data Link: Endpoint Not Found

**Upload issue type:** 1 — entity cannot be created (§5.9.4)
**Reported by:** `DataLinkBuilder` during upload. This is not a `ValidationRule` class.
**Issue fact factory:** `newDataLinkEndpointNotFoundIssue()` (returns an `IssueFact`) in `packages/core/src/domain/validation/upload/upload-build-issue.factory.ts`
**Severity:** `ERROR` (category `BLOCKING`, derived from severity)
**Groups:** none. The issue is created during upload and stored in `files.upload_issues` (§5.9.2).
**QACT Code:** E100
**Description:** A data link's source or destination module instance, port, or subgraph cannot be found, so the link is not loaded.
**Fix:** `ResolveUploadIssueCommand` — removes the stored issue (§5.9.7). The user can add the link again by hand with the add-link API.
**DB Constraint:** Yes — FKs on the source/destination node and port columns of `data_links`

**Why it is reported by the builder.** `DataLinkBuilder.convertDataLinkProperty()` cannot build a `DataLink` without system IDs for both modules, both ports and both subgraphs. Today it drops the link, and only writes a log line, in six places:

| What cannot be found | Log event today |
|---|---|
| Source module instance | `source_module_mapping_failed` |
| Destination module instance | `destination_module_mapping_failed` |
| Source port on the source module | `source_port_mapping_failed` |
| Destination port on the destination module | `destination_port_mapping_failed` |
| Subgraph of the source module instance | `source_subgraph_mapping_failed` |
| Subgraph of the destination module instance | `dest_subgraph_mapping_failed` |

No issue reaches the user today. A rule would never see the link, because no entity exists, so the builder creates the issue where it drops the link.

**Not needed at save time.** The add-link API does not create a link to a module or port that does not exist, and the foreign keys on `data_links` do not let one be stored.

**Algorithm** (in `DataLinkBuilder.convertDataLinkProperty`, replacing the six `logWarn` + `return null` branches above):

```
missing = []   // fixed words naming what cannot be found; the template turns them into text

// Step 1: modules — use getSpfModuleRef to get a full EntityRef with identity
sourceModuleRef = foreignKeyMapper.getSpfModuleRef(sourceInstanceNaturalId)   // undefined if not found
destModuleRef   = foreignKeyMapper.getSpfModuleRef(destInstanceNaturalId)     // undefined if not found

if !sourceModuleRef: missing.push('SOURCE_MODULE')
if !destModuleRef:   missing.push('DESTINATION_MODULE')

// Step 2: ports — only for a module that was found; use getSourceDataPortRef / getDestinationDataPortRef
sourcePortRef = undefined
destPortRef   = undefined
if sourceModuleRef:
  sourcePortRef = foreignKeyMapper.getSourceDataPortRef(sourceInstanceNaturalId, sourcePortNaturalId)
  if !sourcePortRef: missing.push('SOURCE_PORT')
if destModuleRef:
  destPortRef = foreignKeyMapper.getDestinationDataPortRef(destInstanceNaturalId, destPortNaturalId)
  if !destPortRef: missing.push('DESTINATION_PORT')

// Step 3: subgraphs — only for a module that was found
if sourceModuleRef and its subgraph not found: missing.push('SOURCE_SUBGRAPH')
if destModuleRef   and its subgraph not found: missing.push('DESTINATION_SUBGRAPH')

// Step 4: name an endpoint whose subgraph is missing by its module, so the text can say "subgraph of <module>"
if 'SOURCE_SUBGRAPH' in missing:      sourcePortRef = undefined
if 'DESTINATION_SUBGRAPH' in missing: destPortRef   = undefined

if missing is not empty:
  uploadIssueFacts.push(newDataLinkEndpointNotFoundIssue(
    fileIds, missing.join(','), { sourceModuleRef, sourcePortRef, destModuleRef, destPortRef }))
  keep the existing logWarn for each case
  return null   // no candidate is built
```

- All checks run before returning, so one issue lists everything that is missing for that link.
- The builder groups records with the same modules and ports into one candidate (see "Link candidates and the link rule step" in the §9 intro) before converting, so a dangling link stored twice gives one issue.
- An unexpected error caught by the `catch` in `convertDataLinkProperty` (`data_link_conversion_error`) is not an endpoint that cannot be found. It stays log-only.

**Returning the issues to the upload code:** `DataLinkBuilder.buildDataLinks()` returns `{candidates, uploadIssueFacts}`. `EntityBuilderService.buildDataLinks()` passes both through, and `UploadFileOrchestrator` adds them to `this.uploadIssueFacts` (§5.9.2).

**Issue fact** (§5.8):
```typescript
// ISSUE_CODE.LINK_DATA_ENDPOINT_NOT_FOUND = 'ARC-LINK-002'
// IssueContextMap row:
//   CodeContext<
//     { sourcePort?: DataPortRef; sourceModule?: SpfModuleRef;
//       destinationPort?: DataPortRef; destinationModule?: SpfModuleRef },
//     { sourceInstanceId?: number; sourcePortId?: number;
//       destinationInstanceId?: number; destinationPortId?: number;
//       missing: string; uploadIssueKey: string },
//     {RESOLVE: Context}>
// Per endpoint, at most one ref is set and at most one file ID stays in params (§5.8):
//   module, port and subgraph found → portRef in relatedEntities; no file IDs in params
//   module found, port not          → moduleRef in relatedEntities; portId in params
//   module found, subgraph missing  → moduleRef in relatedEntities; portId in params (even if the port was found)
//   module not found                → no ref; instanceId in params
// missing: comma-separated words from SOURCE_MODULE, DESTINATION_MODULE, SOURCE_PORT,
//   DESTINATION_PORT, SOURCE_SUBGRAPH, DESTINATION_SUBGRAPH
{
  code: ISSUE_CODE.LINK_DATA_ENDPOINT_NOT_FOUND,
  severity: ERROR,
  category: BLOCKING,
  relatedEntities: {
    ...(sourcePortRef ? { sourcePort: sourcePortRef }
        : sourceModuleRef ? { sourceModule: sourceModuleRef } : {}),
    ...(destPortRef   ? { destinationPort: destPortRef }
        : destModuleRef   ? { destinationModule: destModuleRef } : {}),
  },
  params: {
    ...(sourceModuleRef ? {} : { sourceInstanceId }),
    ...(sourceModuleRef && !sourcePortRef ? { sourcePortId } : {}),
    ...(destModuleRef   ? {} : { destinationInstanceId }),
    ...(destModuleRef   && !destPortRef   ? { destinationPortId } : {}),
    missing,
    uploadIssueKey: buildUploadIssueKey('ARC-LINK-002', dataLinkRecordKey(fileIds)),
  },
  fixOptions: [{ id: 'resolve-upload-issue', kind: 'RESOLVE', commandType: 'ResolveUploadIssueCommand',
                 commandPayload: { uploadIssueKey }, requiredClientInputs: [] }],
  // no impactedEntity: the link is never created, so it has no systemId
}
```

**Templates:**
- Message: `Data link from [sourceEndpoint] to [destinationEndpoint] was not loaded: ${describeMissing(missing, refs)} cannot be found.`

  `sourceEndpoint` resolves to the most specific name available:
  - `sourcePort` set → `sourcePort.displayName` (port and module named together via `LinkEndpoint` identity)
  - `sourceModule` set → `${sourceModule.displayName} port ${hex(sourcePortId)}`
  - neither → `module instance ${hex(sourceInstanceId)}`

  `destinationEndpoint` follows the same pattern with `destinationPort`, `destinationModule`, `destinationInstanceId`, `destinationPortId`.

  `describeMissing` uses refs when the missing word implies the module was found (which is deterministic from the word itself):
  - `SOURCE_MODULE` → `module instance ${hex(sourceInstanceId)}`
  - `SOURCE_PORT` → `port ${hex(sourcePortId)} on ${sourceModule.displayName}`
  - `SOURCE_SUBGRAPH` → `subgraph of ${sourceModule.displayName}`
  - same pattern for `DESTINATION_*` words

- `RESOLVE`: `Accept that this data link is not loaded and remove the issue.`

**Unit tests** (`DataLinkBuilder`):
- Modules, ports and subgraphs all found → candidate built, no issue
- Source module missing → no candidate, one issue: `sourceInstanceId` in params, no source ref; the message names the source as `module instance 0x…` with no port
- Destination module missing → no candidate, one issue: `destinationInstanceId` in params, no destination ref
- Both modules missing → one issue: both instance IDs in params, no refs
- Source port missing (module found) → no candidate, one issue: `sourceModule` in `relatedEntities`, `sourcePortId` in params
- Destination port missing (module found) → no candidate, one issue: `destinationModule` in `relatedEntities`, `destinationPortId` in params
- Source module + source port both found, destination module missing → one issue: `sourcePort` in `relatedEntities`, `destinationInstanceId` in params
- Source module and port found, subgraph missing → no candidate, one issue: `sourceModule` in `relatedEntities`, no `sourcePort`, `sourcePortId` in params, `SOURCE_SUBGRAPH` in missing
- Source module missing and destination port missing → one issue: `sourceInstanceId` in params, `destinationModule` in `relatedEntities`, `destinationPortId` in params
- Same link record twice in the input, endpoint missing → one issue

**Upload test:** an upload with a data link whose module instance is not in the file returns one ARC-LINK-002 issue in the response and stores it in `files.upload_issues`. The status stays `READY`, and a following `POST /validate` returns the issue with `blockedSave: true`. Fixing it with `POST /upload-issues/fix` and the resolve option removes the issue without opening a session, and a following `POST /validate` no longer returns it.

---

### 9.2 ARC-LINK-003 — Link Stored as Both a Dangling Link and an SG-Pair Link

**Upload issue type:** 2a — corrected during upload; 2 — when a use case holds both subgraphs but does not list the pair (§5.9.5)
**Class:** `DanglingLinkDuplicatesSgPairRule`
**File:** `packages/core/src/domain/validation/rules/link/dangling-link-duplicates-sg-pair.rule.ts`
**Severity:** `WARNING` when corrected; `ERROR` when the pair is not listed
**Groups:** `UPLOAD_FILE` — run by the upload rule step (§5.9.5), not by `POST /validate`
**Context profile:** `UploadValidationContext`
**QACT Code:** E100
**Description:** The file stores the same data or control link (same modules and ports) both as a dangling link in a subgraph and as an SG-pair link. The link must be one or the other.
**Fix:** None when corrected; "don't load" when the pair is not listed
**DB Constraint:** Yes — the unique port index allows only one copy: (`sourcePortSystemId`, `destinationPortSystemId`) on `data_links`, (`nodeAPortSystemId`, `nodeBPortSystemId`) on `control_links`

**Before:** neither copy was inserted, and the user picked "keep as dangling link" or "keep as SG-pair link". When a use case holds both subgraphs, the create checks refuse the dangling form, so that option could never succeed; and when no use case holds both, the SG-pair form has no use case to belong to.

**New behavior:** the use cases decide the form (§9, "How the link rules decide"). A and B are the link's two subgraphs.

| Use cases | What the upload does | Fact |
|---|---|---|
| A use case holds A and B and lists the pair | Inserts the SG-pair link (`NORMAL`, or `EC`) and drops the dangling copies | `WARNING`, `correction: 'DROPPED_DANGLING_COPIES'` |
| No use case holds A and B, and the dangling copies are complete | Inserts the dangling link (`INTER_USECASE`) and drops the SG-pair copy | `WARNING`, `correction: 'DROPPED_SG_PAIR_COPY'` |
| A use case holds A and B, but no such use case lists the pair | Holds the link back | `ERROR`, `issueForm: 'PAIR_NOT_LISTED'`, option "don't load" |
| No use case holds A and B, and a dangling copy is missing | Holds the link back | ARC-LINK-013 (§9.8), not this code |

*Example:* use case U holds subgraphs A and B and lists the pair A→B. Data link L from a module in A to a module in B is stored as a dangling link in A and in B, and also in the SG-pair data under A→B. The upload inserts L once as a `NORMAL` link and stores an ARC-LINK-003 warning. If U did not list A→B, L would be held back with the "pair not listed" error.

**Why "pair not listed" offers no insert option.** Keeping the SG-pair form would need the pair added to a use case, which the author did not write; the upload never changes a use case (§5.9.5). The dangling form is refused by the create checks while a use case holds both subgraphs. So the user either leaves the link out, or adds the pair to the use case in the designer and then creates the link.

**Control links.** A warning is made only when every copy has the same payload. When the payloads differ and the form was decided, the link is held back with ARC-LINK-007 instead (§9.6). In the "pair not listed" case the payloads do not matter, because the only option is "don't load".

**Algorithm:**

```
For each candidate in context.dataLinkCandidates and context.controlLinkCandidates:
  decision = the candidate's decision from context.dataLinkDecisions / controlLinkDecisions
  if decision.outcome === LOAD and decision.corrections has DROPPED_DANGLING_COPIES or DROPPED_SG_PAIR_COPY:
    → emit the warning
  if decision.outcome === HOLD_BACK and decision.error.code === ARC-LINK-003:
    → emit the error
```

**Issue facts** (§5.8; data link shown — a control link uses `peer1Port` / `peer2Port`):
```typescript
// ISSUE_CODE.LINK_DANGLING_AND_SG_PAIR = 'ARC-LINK-003'
// IssueContextMap row:
//   CodeContext<
//     { sourcePort?: DataPortRef; destinationPort?: DataPortRef;
//       peer1Port?: ControlPortRef; peer2Port?: ControlPortRef;
//       pairSubgraphs?: EntityRef<'Subgraph'>[] },
//     { linkKind: string; issueForm: string; correction?: string; uploadIssueKey: string },
//     { DONT_LOAD: Context }>
// linkKind 'DATA' → sourcePort and destinationPort are set; 'CONTROL' → peer1Port and peer2Port are set.
// issueForm 'CORRECTED' → WARNING, correction is set, no pairSubgraphs, no fix options.
// issueForm 'PAIR_NOT_LISTED' → ERROR, pairSubgraphs is the SG-pair copy's source then destination
//   subgraph, with identity from context.subgraphIdentities; one DONT_LOAD option.

// Warning
{
  code: ISSUE_CODE.LINK_DANGLING_AND_SG_PAIR,
  severity: WARNING,
  category: NON_BLOCKING,
  relatedEntities: { sourcePort: candidate.sourcePort, destinationPort: candidate.destinationPort },
  params: { linkKind: 'DATA', issueForm: 'CORRECTED', correction: 'DROPPED_DANGLING_COPIES', uploadIssueKey },
  fixOptions: [],
}

// Error
{
  code: ISSUE_CODE.LINK_DANGLING_AND_SG_PAIR,
  severity: ERROR,
  category: BLOCKING,
  relatedEntities: { sourcePort: candidate.sourcePort, destinationPort: candidate.destinationPort,
                     pairSubgraphs },
  params: { linkKind: 'DATA', issueForm: 'PAIR_NOT_LISTED', uploadIssueKey },
  fixOptions: [
    { id: 'dont-load-link', kind: 'DONT_LOAD', commandType: 'ResolveUploadIssueCommand',
      commandPayload: { uploadIssueKey }, requiredClientInputs: [] },
  ],
}
// uploadIssueKey: buildUploadIssueKey('ARC-LINK-003', recordKey), with the data or control record key
```

**Templates:** the link text is the type 2 form in "Link upload issue facts" (§9 intro).
- `CORRECTED`, `DROPPED_DANGLING_COPIES`: `${Data|Control} link ${the link} was stored both as a dangling link and as an SG-pair link. It was loaded as an SG-pair link and its dangling copies were removed, because a use case holds both of its subgraphs and lists the pair.`
- `CORRECTED`, `DROPPED_SG_PAIR_COPY`: `${Data|Control} link ${the link} was stored both as a dangling link and as an SG-pair link. It was loaded as a dangling link and its SG-pair copy was removed, because no use case holds both of its subgraphs.`
- `PAIR_NOT_LISTED`: `${Data|Control} link ${the link} was not loaded: the file stores it both as a dangling link and as an SG-pair link, and a use case holds ${pairSubgraphs[0].displayName} and ${pairSubgraphs[1].displayName} but does not list the pair from ${pairSubgraphs[0].displayName} to ${pairSubgraphs[1].displayName}. To keep the link, add the pair to the use case, then create the link.`
- `DONT_LOAD`: `Don't load the link.`

**Unit tests:**
- Normal dangling link (one copy in each of its two subgraphs) → no fact
- SG-pair link only → no fact
- Dangling data link copies plus an SG-pair copy, the pair listed → one warning, `DROPPED_DANGLING_COPIES`, no fix options; `sourcePort` and `destinationPort` in `relatedEntities`, no file IDs in params
- Same, with no use case holding both subgraphs and complete dangling copies → one warning, `DROPPED_SG_PAIR_COPY`
- Same, with a use case holding both subgraphs but not listing the pair → one error, `PAIR_NOT_LISTED`, `pairSubgraphs` set, only the `DONT_LOAD` option
- The same three cases for a control link → `peer1Port` and `peer2Port` in `relatedEntities`
- Control link copies with different payloads and the pair listed → no ARC-LINK-003 fact (ARC-LINK-007 instead)
- A link held back by another code → no ARC-LINK-003 warning

**Upload tests:**
- A dangling data link that is also in the SG-pair data, the pair listed → the link is in `data_links` with `linkType NORMAL`; the ARC-LINK-003 warning is in the upload response and in a later `POST /validate`, and `blockedSave` is false.
- The same with no use case holding both subgraphs → the link is in `data_links` with `linkType INTER_USECASE`, with the warning.
- The same with a use case holding both subgraphs but not listing the pair → the link is not in `data_links`; one ARC-LINK-003 error. Fixing it with "don't load" removes the issue; no session is left open.

---

### 9.3 ARC-LINK-004 — Control Link: Endpoint Not Found

**Upload issue type:** 1 — entity cannot be created (§5.9.4)
**Reported by:** `ControlLinkBuilder` during upload. This is not a `ValidationRule` class.
**Issue fact factory:** `newControlLinkEndpointNotFoundIssue()` (returns an `IssueFact`) in `packages/core/src/domain/validation/upload/upload-build-issue.factory.ts`
**Severity:** `ERROR` (category `BLOCKING`, derived from severity)
**Groups:** none. The issue is created during upload and stored in `files.upload_issues` (§5.9.2).
**QACT Code:** — (not yet confirmed)
**Description:** A control link's peer module instance, control port, or subgraph cannot be found, so the link is not loaded.
**Fix:** `ResolveUploadIssueCommand` — removes the stored issue (§5.9.7). The user can add the link again by hand with the add-link API.
**DB Constraint:** Yes — FKs on the peer node and port columns of `control_links`

**Why it is reported by the builder.** `ControlLinkBuilder.convertControlLinkProperty()` cannot build a `ControlLink` without system IDs for both modules, both control ports and both subgraphs. Today it drops the link, and only writes a log line, when:

| What cannot be found | What happens today |
|---|---|
| Peer 1 or peer 2 module instance | `getSpfModuleSystemId()` throws; `processControlLinkProperty()` catches it and logs `control_link_conversion_failed` |
| Peer 1 or peer 2 control port | `getControlPortSystemId()` throws; caught and logged the same way |
| Subgraph of peer 1's module instance | logs `source_subgraph_mapping_failed` |
| Subgraph of peer 2's module instance | logs `dest_subgraph_mapping_failed` |

No issue reaches the user today. A rule would never see the link, because no entity exists, so the builder creates the issue where it drops the link.

**Not needed at save time.** The add-link API does not create a link to a module or port that does not exist, and the foreign keys on `control_links` do not let one be stored.

**Algorithm** (at the start of `ControlLinkBuilder.convertControlLinkProperty`, before the link is created):

```
missing = []   // fixed words naming what cannot be found; the template turns them into text

// Step 1: modules — use getSpfModuleRef to get a full EntityRef with identity
peer1ModuleRef = foreignKeyMapper.getSpfModuleRef(peer1InstanceNaturalId)   // undefined if not found
peer2ModuleRef = foreignKeyMapper.getSpfModuleRef(peer2InstanceNaturalId)   // undefined if not found

if !peer1ModuleRef: missing.push('PEER1_MODULE')
if !peer2ModuleRef: missing.push('PEER2_MODULE')

// Step 2: control ports — only for a module that was found; use getControlPortRef
peer1PortRef = undefined
peer2PortRef = undefined
if peer1ModuleRef:
  peer1PortRef = foreignKeyMapper.getControlPortRef(peer1InstanceNaturalId, peer1PortNaturalId)
  if !peer1PortRef: missing.push('PEER1_PORT')
if peer2ModuleRef:
  peer2PortRef = foreignKeyMapper.getControlPortRef(peer2InstanceNaturalId, peer2PortNaturalId)
  if !peer2PortRef: missing.push('PEER2_PORT')

// Step 3: subgraphs — only for a module that was found
if peer1ModuleRef and its subgraph not found: missing.push('PEER1_SUBGRAPH')
if peer2ModuleRef and its subgraph not found: missing.push('PEER2_SUBGRAPH')

// Step 4: name an endpoint whose subgraph is missing by its module, so the text can say "subgraph of <module>"
if 'PEER1_SUBGRAPH' in missing: peer1PortRef = undefined
if 'PEER2_SUBGRAPH' in missing: peer2PortRef = undefined

if missing is not empty:
  uploadIssueFacts.push(newControlLinkEndpointNotFoundIssue(
    fileIds, missing.join(','), { peer1ModuleRef, peer1PortRef, peer2ModuleRef, peer2PortRef }))
  logWarn control_link_endpoint_not_found
  return null   // no candidate is built
```

- The module and port checks call `foreignKeyMapper.getSpfModuleRef()` and `foreignKeyMapper.getControlPortRef()` directly instead of the throwing helpers, so a missing endpoint is told apart from other errors. Other errors caught by the `catch` in `processControlLinkProperty()` stay log-only.
- All checks run before returning, so one issue lists everything that is missing for that link.
- The builder groups records with the same peers and ports into one candidate (see "Link candidates and the link rule step" in the §9 intro) before converting, so a link stored twice gives one issue.

**Returning the issues to the upload code:** `ControlLinkBuilder.buildControlLinks()` returns `{candidates, controlPortIntents, uploadIssueFacts}`. `EntityBuilderService.buildControlLinks()` passes all three through, and `UploadFileOrchestrator` adds them to `this.uploadIssueFacts` (§5.9.2).

**Issue fact** (§5.8):
```typescript
// ISSUE_CODE.LINK_CONTROL_ENDPOINT_NOT_FOUND = 'ARC-LINK-004'
// IssueContextMap row:
//   CodeContext<
//     { peer1Port?: ControlPortRef; peer1Module?: SpfModuleRef;
//       peer2Port?: ControlPortRef; peer2Module?: SpfModuleRef },
//     { peer1InstanceId?: number; peer1PortId?: number;
//       peer2InstanceId?: number; peer2PortId?: number;
//       missing: string; uploadIssueKey: string },
//     {RESOLVE: Context}>
// Per endpoint, at most one ref is set and at most one file ID stays in params (§5.8):
//   module, port and subgraph found → portRef in relatedEntities; no file IDs in params
//   module found, port not          → moduleRef in relatedEntities; portId in params
//   module found, subgraph missing  → moduleRef in relatedEntities; portId in params (even if the port was found)
//   module not found                → no ref; instanceId in params
// missing: comma-separated words from PEER1_MODULE, PEER2_MODULE, PEER1_PORT,
//   PEER2_PORT, PEER1_SUBGRAPH, PEER2_SUBGRAPH
{
  code: ISSUE_CODE.LINK_CONTROL_ENDPOINT_NOT_FOUND,
  severity: ERROR,
  category: BLOCKING,
  relatedEntities: {
    ...(peer1PortRef ? { peer1Port: peer1PortRef }
        : peer1ModuleRef ? { peer1Module: peer1ModuleRef } : {}),
    ...(peer2PortRef ? { peer2Port: peer2PortRef }
        : peer2ModuleRef ? { peer2Module: peer2ModuleRef } : {}),
  },
  params: {
    ...(peer1ModuleRef ? {} : { peer1InstanceId }),
    ...(peer1ModuleRef && !peer1PortRef ? { peer1PortId } : {}),
    ...(peer2ModuleRef ? {} : { peer2InstanceId }),
    ...(peer2ModuleRef && !peer2PortRef ? { peer2PortId } : {}),
    missing,
    uploadIssueKey: buildUploadIssueKey('ARC-LINK-004', controlLinkRecordKey(fileIds)),
  },
  fixOptions: [{ id: 'resolve-upload-issue', kind: 'RESOLVE', commandType: 'ResolveUploadIssueCommand',
                 commandPayload: { uploadIssueKey }, requiredClientInputs: [] }],
  // no impactedEntity: the link is never created, so it has no systemId
}
```

**Templates:**
- Message: `Control link between [peer1Endpoint] and [peer2Endpoint] was not loaded: ${describeMissing(missing, refs)} cannot be found.`

  `peer1Endpoint` resolves to the most specific name available:
  - `peer1Port` set → `peer1Port.displayName` (port and module named together via `LinkEndpoint` identity)
  - `peer1Module` set → `${peer1Module.displayName} port ${hex(peer1PortId)}`
  - neither → `module instance ${hex(peer1InstanceId)}`

  `peer2Endpoint` follows the same pattern with `peer2Port`, `peer2Module`, `peer2InstanceId`, `peer2PortId`.

  `describeMissing` uses refs when the missing word implies the module was found:
  - `PEER1_MODULE` → `module instance ${hex(peer1InstanceId)}`
  - `PEER1_PORT` → `port ${hex(peer1PortId)} on ${peer1Module.displayName}`
  - `PEER1_SUBGRAPH` → `subgraph of ${peer1Module.displayName}`
  - same pattern for `PEER2_*` words

- `RESOLVE`: `Accept that this control link is not loaded and remove the issue.`

**Unit tests** (`ControlLinkBuilder`):
- Modules, control ports and subgraphs all found → candidate built, no issue
- Peer 1 module missing → no candidate, one issue: `peer1InstanceId` in params, no peer 1 ref; the message names peer 1 as `module instance 0x…` with no port
- Peer 2 module missing → no candidate, one issue: `peer2InstanceId` in params, no peer 2 ref
- Both modules missing → one issue: both instance IDs in params, no refs
- Peer 1 control port missing (module found) → no candidate, one issue: `peer1Module` in `relatedEntities`, `peer1PortId` in params
- Peer 1 module + port both found, peer 2 module missing → one issue: `peer1Port` in `relatedEntities`, `peer2InstanceId` in params
- Peer 2 module and port found, subgraph missing → no candidate, one issue: `peer2Module` in `relatedEntities`, no `peer2Port`, `peer2PortId` in params, `PEER2_SUBGRAPH` in missing
- Peer 1 module missing and peer 2 control port missing → one issue: `peer1InstanceId` in params, `peer2Module` in `relatedEntities`, `peer2PortId` in params
- Same link record twice in the input, endpoint missing → one issue

**Upload test:** an upload with a control link whose peer module instance is not in the file returns one ARC-LINK-004 issue in the response and stores it in `files.upload_issues`. The status stays `READY`. Fixing it with `POST /upload-issues/fix` and the resolve option removes the issue without opening a session, and a following `POST /validate` no longer returns it.

---

### 9.4 ARC-LINK-005 — Control Link Intent Validity

> **Issue format:** like every validation issue, this rule returns issue facts (§5.8). Its `ISSUE_CODE` entry, context row and templates are written when the rule is implemented; the fix option below becomes a fix-option fact with an `id` and a `kind`.

> **Status: blocked, not in this round.** It needs the module definitions (§5.1), the modules' control ports with their intents (`findModulesByFile()` loads none, §5.6), and `findControlLinksByFile()` (§5.10).

**Class:** `ControlLinkIntentValidityRule`
**File:** `packages/core/src/domain/validation/rules/link/control-link-intent-validity.rule.ts`
**Severity:** `ERROR`
**Groups:** `SAVE_FILE`
**Required entity types:** `SpfModule`, `ControlLink`, `SpfModuleDefinition`
**Context profile:** `LinkValidationContext & ModuleValidationContext` (needs definitions)
**QACT Code:** E101
**Description:** Control link has zero intents, uses an unsupported intent on a static port, or references a dynamic intent not defined for the module.
**Fix:** Yes — remove the invalid control link
**DB Constraint:** No

**Algorithm:**

```
For each controlLink in context.controlLinks:
  moduleA = context.modulesBySystemId.get(controlLink.peerNodeASystemId)
  moduleB = context.modulesBySystemId.get(controlLink.peerNodeBSystemId)
  if moduleA is undefined OR moduleB is undefined: skip (cannot happen for DB data — FKs)

  defA = context.definitions.get(moduleA.definitionSystemId)
  defB = context.definitions.get(moduleB.definitionSystemId)

  For each intent on this control link's port on each peer:
    Case 1 — zero intents: emit issue (link has no intents)
    Case 2 — static port with unsupported intent:
      check intent is in defA.staticControlPorts[portA].supportedIntents
      if not → emit issue
    Case 3 — dynamic intent not defined:
      check intent is in defA.dynamicIntents
      if not → emit issue
```

**Fix option:**
```typescript
{
  systemId: 'delete-invalid-control-link',
  commandType: 'DeleteControlLinkCommand',
  commandPayload: { controlLinkSystemId: String(controlLink.systemId) },
  requiredClientInputs: [],
}
```

---

### 9.5 ARC-LINK-006 — Same Data Link Stored Twice

**Upload issue type:** 2a — corrected during upload (§5.9.5)
**Class:** `DuplicateDataLinkRule`
**File:** `packages/core/src/domain/validation/rules/link/duplicate-data-link.rule.ts`
**Severity:** `WARNING`
**Groups:** `UPLOAD_FILE` — run by the upload rule step (§5.9.5), not by `POST /validate`
**Context profile:** `UploadValidationContext`
**QACT Code:** E119
**Description:** The same data link (same modules and ports) is stored more than once in one subgraph's link property or in one SG-pair.
**Fix:** None — the upload inserts the link once
**DB Constraint:** Yes — the unique index on (`sourcePortSystemId`, `destinationPortSystemId`) allows only one copy

**Before:** the link was held back, and its one fix option inserted it once with the link type of the first copy. When the link was dangling and a use case held both of its subgraphs, the create checks refused that fix every time, so the issue could never be cleared.

**New behavior:** data link copies carry nothing but the link itself, so repeated copies are always the same. The upload merges them (`MERGED_COPIES`) and stores a warning — but only when the link is inserted. The link's form is decided as for any link (§9, "How the link rules decide"); if that holds the link back, for example with ARC-LINK-008 or ARC-LINK-013, only that error is stored.

*Example:* data link L from subgraph A to subgraph B is stored as a dangling link twice in A and once in B, and no use case holds both A and B. The upload inserts L once as `INTER_USECASE` and stores an ARC-LINK-006 warning. If a use case held both A and B, L would be held back with ARC-LINK-008 instead, and no ARC-LINK-006 warning would be stored.

A normal dangling link has one copy in its source subgraph and one in its destination subgraph. Those are two different places, so they are not repeated copies.

**Algorithm:**

```
For each candidate in context.dataLinkCandidates:
  decision = context.dataLinkDecisions.get(candidate)
  if decision.outcome === LOAD and decision.corrections has MERGED_COPIES:
    place = findRepeatedPlace(candidate.copies)
    → emit the warning
```

**Issue fact** (§5.8):
```typescript
// ISSUE_CODE.LINK_DATA_DUPLICATE = 'ARC-LINK-006'
// IssueContextMap row:
//   CodeContext<
//     { sourcePort: DataPortRef; destinationPort: DataPortRef;
//       placeSubgraphs: EntityRef<'Subgraph'>[] },
//     {copyCount: number; placeKind: string; uploadIssueKey: string}>
// placeKind: 'SUBGRAPH' — placeSubgraphs is that one subgraph;
//            'SUBGRAPH_PAIR' — placeSubgraphs is the pair's source and destination subgraphs.
// Each subgraph reference has its identity filled in from context.subgraphIdentities (§5.9.5).
{
  code: ISSUE_CODE.LINK_DATA_DUPLICATE,
  severity: WARNING,
  category: NON_BLOCKING,
  relatedEntities: { sourcePort: candidate.sourcePort, destinationPort: candidate.destinationPort,
                     placeSubgraphs },
  params: { copyCount, placeKind,
            uploadIssueKey: buildUploadIssueKey('ARC-LINK-006', dataLinkRecordKey(fileIds)) },
  fixOptions: [],
}
```

**Template:** `Data link from ${sourcePort.displayName} to ${destinationPort.displayName} was stored ${copyCount} times in ${placeKind === 'SUBGRAPH' ? `the link list of ${placeSubgraphs[0].displayName}` : `the SG-pair from ${placeSubgraphs[0].displayName} to ${placeSubgraphs[1].displayName}`}. It was loaded once.` — for example "…stored 2 times in the link list of subgraph 'Playback' (0x00010001). It was loaded once."

The `INSERT_ONCE` fix kind and its template are removed.

**Unit tests:**
- One copy → no fact
- Normal dangling link (one copy in each of its two subgraphs) → no fact
- Two copies in the same subgraph, the link loaded → one warning, no fix options; `sourcePort`, `destinationPort` and `placeSubgraphs` in `relatedEntities`, no file IDs in params
- Two copies in the same SG-pair → one warning
- Two dangling copies in the same subgraph, and a use case holds both subgraphs → no ARC-LINK-006 fact (the link is held back with ARC-LINK-008)

**Upload test:** an upload with the same data link twice in one subgraph, nothing else wrong → the link is in `data_links` once; the ARC-LINK-006 warning is in the upload response and in a later `POST /validate`, and `blockedSave` is false.

---

### 9.6 ARC-LINK-007 — Same Control Link Stored Twice

**Upload issue type:** 2a — corrected during upload, when the copies have the same payload; 2 — when they differ (§5.9.5)
**Class:** `DuplicateControlLinkRule`
**File:** `packages/core/src/domain/validation/rules/link/duplicate-control-link.rule.ts`
**Severity:** `WARNING` when corrected; `ERROR` when the copies differ
**Groups:** `UPLOAD_FILE` — run by the upload rule step (§5.9.5), not by `POST /validate`
**Context profile:** `UploadValidationContext`
**QACT Code:** E120
**Description:** The same control link (same peers and ports, in either order) is stored more than once in one subgraph's link property or in one SG-pair, or its copies have different heap or intents.
**Fix:** None when corrected; when the copies differ, one option per distinct payload, and "don't load"
**DB Constraint:** Yes — the unique index on (`nodeAPortSystemId`, `nodeBPortSystemId`) allows only one copy

**Before:** the builder kept the heap and intents of the first copy and dropped the others' without telling the user. The link was held back only when two copies were in the same place, and its one fix option inserted it with the first copy's heap; the first copy's intents had already been stored on the ports.

**New behavior:**
- **Copies with the same payload, repeated in one place:** the same as ARC-LINK-006 (§9.5): the upload merges them and stores a warning when the link is inserted.
- **Copies with different payloads** (wherever they are stored), and the form is decided: the link is held back with an ARC-LINK-007 error. The user picks the copy to keep, or leaves the link out. The upload never picks a payload by itself (§9, "How the link rules decide").
- **Different payloads and a form error** (ARC-LINK-003, 008 or 013): that code's error is stored, with its insert options repeated per payload; no ARC-LINK-007 fact.

*Example:* control link L between ports P and Q has two copies: heap 1 with intents {10}, and heap 1 with intents {20}. L is held back with an ARC-LINK-007 error and three options: keep the copy with intents 10, keep the copy with intents 20, or don't load. If the user picks the second, L is created with heap 1 and its ports get intents {20}.

**Algorithm:**

```
For each candidate in context.controlLinkCandidates:
  decision = context.controlLinkDecisions.get(candidate)
  if decision.outcome === LOAD and decision.corrections has MERGED_COPIES:
    → emit the warning (as ARC-LINK-006)
  if decision.outcome === HOLD_BACK and decision.error.code === ARC-LINK-007:
    → emit the error, with one KEEP_COPY option per decision.error.payloads entry
```

**Issue facts** (§5.8):
```typescript
// ISSUE_CODE.LINK_CONTROL_DUPLICATE = 'ARC-LINK-007'
// IssueContextMap row:
//   CodeContext<
//     { peer1Port: ControlPortRef; peer2Port: ControlPortRef;
//       placeSubgraphs?: EntityRef<'Subgraph'>[] },
//     { issueForm: string; copyCount?: number; placeKind?: string;
//       payloadCount?: number; uploadIssueKey: string },
//     { KEEP_COPY: Context; DONT_LOAD: Context }>
// issueForm 'CORRECTED' → WARNING; copyCount, placeKind and placeSubgraphs as ARC-LINK-006; no fix options.
// issueForm 'COPIES_DIFFER' → ERROR; payloadCount is the number of distinct payloads.

// Error
{
  code: ISSUE_CODE.LINK_CONTROL_DUPLICATE,
  severity: ERROR,
  category: BLOCKING,
  relatedEntities: { peer1Port: candidate.peer1Port, peer2Port: candidate.peer2Port },
  params: { issueForm: 'COPIES_DIFFER', payloadCount: 2,
            uploadIssueKey: buildUploadIssueKey('ARC-LINK-007', controlLinkRecordKey(fileIds)) },
  fixOptions: [
    { id: 'keep-copy-1', kind: 'KEEP_COPY', commandType: 'CreateControlLinkWithIntentsCommand',
      commandPayload: { linkType: decision.linkType, ...linkEndpoints, heapId: '1', intentIds: '10' },
      requiredClientInputs: [] },
    { id: 'keep-copy-2', kind: 'KEEP_COPY', commandType: 'CreateControlLinkWithIntentsCommand',
      commandPayload: { linkType: decision.linkType, ...linkEndpoints, heapId: '1', intentIds: '20' },
      requiredClientInputs: [] },
    { id: 'dont-load-link', kind: 'DONT_LOAD', commandType: 'ResolveUploadIssueCommand',
      commandPayload: { uploadIssueKey }, requiredClientInputs: [] },
  ],
}
// linkEndpoints: peerNodeASystemId, nodeAPortSystemId, peerNodeBSystemId, nodeBPortSystemId from
//   candidate.link, as strings. The KEEP_COPY options are numbered in the file order of each
//   payload's first copy.
```

**Templates:**
- `CORRECTED`: as ARC-LINK-006, starting `Control link between ${peer1Port.displayName} and ${peer2Port.displayName} was stored …`.
- `COPIES_DIFFER`: `Control link between ${peer1Port.displayName} and ${peer2Port.displayName} was not loaded: its copies have ${payloadCount} different heap and intent values. Choose which copy to keep.`
- `KEEP_COPY`: `Keep the copy with heap ${heapId} and intents ${intentIds}.`
- `DONT_LOAD`: `Don't load the link.`

**Unit tests:**
- As ARC-LINK-006, for control links, with the same payload on every copy; also two copies with the peers in the opposite order → one warning
- Two copies with different intents → one error with two `KEEP_COPY` options carrying each copy's heap and intents, and a `DONT_LOAD` option; `peer1Port` and `peer2Port` in `relatedEntities`
- Two copies with the same intents in a different order or with a repeated ID → one payload; a warning if they are repeated in one place, otherwise no fact
- Two copies with the same intents and different heaps → one error with two options
- Different payloads with an ARC-LINK-008 or ARC-LINK-013 error → no ARC-LINK-007 fact

**Upload tests:**
- An upload with the same control link twice in one subgraph, same payload, nothing else wrong → the link is in `control_links` once, with the ARC-LINK-007 warning.
- An upload with two copies of a control link with different intents → one ARC-LINK-007 error; the link is not in `control_links` and its ports have no intents from it. Fixing it with the second option → the link exists with the second copy's heap, its ports have the second copy's intents, the issue is gone, and no session is left open. Fixing it with "don't load" removes the issue only.

---

### 9.7 ARC-LINK-008 — Dangling Link Whose Two Subgraphs Are in the Same Use Case

This code is used by two rules: the `SAVE_FILE` rule, described first, which checks the links and use cases in the DB; and an upload rule, described in "Upload shape" below, which checks the links and use cases in the file before anything is inserted. They are separate classes because they check different data: use cases can be edited after upload, and the `SAVE_FILE` rule must then see the edited data.

**Class:** `DanglingLinkSameGkvRule`
**File:** `packages/core/src/domain/validation/rules/link/dangling-link-same-gkv.rule.ts`
**Severity:** `ERROR`
**Groups:** `SAVE_FILE` — runs on DB data. The problem can be seen in the DB, and it can also appear after upload through edits that change use-case membership (§5.9.5, "Which rules run during upload").
**Required entity types:** `DataLink`, `ControlLink`, `UseCase`
**Context profile:** `FileValidationContext` (needs `dataLinks`, `controlLinks` and `usecases`)
**Prerequisite:** §5.10 (`findDataLinksByFile()`, `findControlLinksByFile()`, `findUsecasesByFile()`)
**QACT Code:** E121
**Description:** A dangling data or control link's two subgraphs are both in the same use case (GKV), so it should be an SG-pair link.
**Fix:** None yet — the convert-to-SG-pair command is not designed (see the fix note below)
**DB Constraint:** No

**Background:** a dangling link is a data or control link with `linkType === INTER_USECASE` (see "Kinds of link" above). When both of its subgraphs belong to one use case, the connection belongs to that use case and should be an SG-pair link. The create handlers already reject such a link when it is added (`data-link-endpoint-validation.ts` for data links, `create-control-link-base.handler.ts` for control links); this rule catches files that contain one, and use-case edits made later.

**Algorithm:**

```
Build subgraphToUsecases: Map<subgraphSystemId, Set<usecaseSystemId>>
  from context.usecases: for each uc, for each sgId in uc.subgraphSystemIds → add uc.systemId

For each link in context.dataLinks, then each link in context.controlLinks:
  if link.linkType !== INTER_USECASE: skip
  srcUcs = subgraphToUsecases.get(link.sourceSubgraphSystemId) ?? empty set
  dstUcs = subgraphToUsecases.get(link.destSubgraphSystemId) ?? empty set
  if srcUcs and dstUcs share at least one use case:
    → emit issue; impactedUsecases = the shared use case systemIds
```

**Issue fact** (§5.8):
```typescript
// ISSUE_CODE.LINK_DANGLING_SAME_USECASE = 'ARC-LINK-008'
// IssueContextMap row: shared with the upload shape, see "Upload shape" below.
// This shape sets only impactedEntity, impactedUsecases and sharedUsecases.
{
  code: ISSUE_CODE.LINK_DANGLING_SAME_USECASE,
  severity: ERROR,
  category: BLOCKING,
  impactedEntity: { entityType: 'DataLink' | 'ControlLink', systemId: link.systemId },
  impactedUsecases: sharedUsecaseRefs,
  relatedEntities: { sharedUsecases: sharedUsecaseRefs },
  // no fixOptions yet
}
```

**Template:** `${impactedEntity.displayName} is a dangling link, but both of its subgraphs are in ${describe(sharedUsecases)}. It should be an SG-pair link.`

The link and the use cases are in the DB, so their names are read when the facts are rendered (§3.2, step 5). The same code and template cover both kinds of link; the link's display name says whether it is a data or a control link.

> **Fix:** convert it to an SG-pair link with `ConvertDanglingLinkToSgPairCommand` (payload `dataLinkSystemId`, `sourceSubgraphSystemId`, `destSubgraphSystemId`, as strings). The command does not exist yet (§12), and it covers data links only; control links would need their own convert command. Until they are designed, the rule emits no fix option; adding it later means a `CONVERT_TO_SG_PAIR` fix kind in the context row and its template.

**Unit tests:**
- `NORMAL` cross-subgraph link whose subgraphs share a use case → no issue (it is an SG-pair link)
- `INTER_USECASE` link whose subgraphs are in different use cases → no issue
- `INTER_USECASE` data link whose subgraphs share one use case → one issue, `impactedUsecases` = that use case
- `INTER_USECASE` control link whose subgraphs share one use case → one issue on the control link
- `NORMAL` cross-subgraph control link whose subgraphs share a use case → no issue
- Subgraph-internal link → no issue

**E2E:** seed an `INTER_USECASE` data link and an `INTER_USECASE` control link whose two subgraphs are in the same use case. `POST /validate` with `SAVE_FILE` returns one ARC-LINK-008 issue for each and `blockedSave: true`.

#### Upload shape

**Upload issue type:** 2 — entity created, but a rule finds a problem (§5.9.5)
**Class:** `DanglingLinkSameUsecaseUploadRule`
**File:** `packages/core/src/domain/validation/rules/link/dangling-link-same-usecase-upload.rule.ts`
**Severity:** `ERROR`
**Groups:** `UPLOAD_FILE` — run by the upload rule step (§5.9.5), not by `POST /validate`
**Context profile:** `UploadValidationContext`
**Fix:** "keep as SG-pair link" when a use case lists the pair, and "don't load"

**Why at upload too.** Every copy of the link in the file is dangling, but a use case in the file holds both of its subgraphs. Before this change, the upload inserted such a link as `INTER_USECASE`, which the create checks would refuse for the same link added by hand, and ARC-LINK-008 reported it only at save, with no fix. When the copies had another problem as well (for example the same copy twice in one subgraph, ARC-LINK-006), the link was held back with that other code, whose only fix inserted it as `INTER_USECASE` and was always refused. So the issue could never be cleared.

The file does not say which form the author meant — the link records say dangling, the use case says the two subgraphs belong together — so the upload does not choose. It holds the link back and the user decides.

*Example:* use case U holds subgraphs A and B and lists the pair A→B. Data link L from A to B is stored as a dangling link twice in A and not at all in B. L is held back with ARC-LINK-008 and two options: keep it as an SG-pair link, or don't load it. "Keep as dangling link" is not offered, because the create checks refuse it while U holds A and B. No ARC-LINK-006 warning is stored, because L is not inserted.

**Which options are offered.**
- **The pair is listed** (§9, "What use cases contain"): "keep as SG-pair link" (`NORMAL`, or `EC`), and "don't load".
- **The pair is not listed:** "don't load" only. Keeping the SG-pair form would need the pair added to a use case, which the upload never does (§5.9.5). The message tells the user why, so they can add the pair in the designer and then create the link.
- **A control link whose copies have different payloads:** "keep as SG-pair link" once per payload (when the pair is listed), and "don't load".

**Algorithm:**

```
For each candidate in context.dataLinkCandidates and context.controlLinkCandidates:
  decision = the candidate's decision
  if decision.outcome === HOLD_BACK and decision.error.code === ARC-LINK-008:
    → emit the upload-shape fact
```

**Issue fact** (§5.8; data link shown — a control link uses `peer1Port` / `peer2Port` and `CreateControlLinkWithIntentsCommand` with each payload's `heapId` and `intentIds`):
```typescript
// IssueContextMap row (shared by both shapes):
//   CodeContext<
//     { sharedUsecases?: EntityRef<'UseCase'>[];
//       sourcePort?: DataPortRef; destinationPort?: DataPortRef;
//       peer1Port?: ControlPortRef; peer2Port?: ControlPortRef;
//       pairSubgraphs?: EntityRef<'Subgraph'>[] },
//     { linkKind?: string; pairListed?: string; uploadIssueKey?: string },
//     { KEEP_AS_SG_PAIR: Context; DONT_LOAD: Context }>
// SAVE_FILE shape: impactedEntity and sharedUsecases are set; no params, no fix options.
// Upload shape: uploadIssueKey is set (that is how the two are told apart); the ports and
//   pairSubgraphs (the link's source then destination subgraph) are set; pairListed is 'YES' or 'NO'.
{
  code: ISSUE_CODE.LINK_DANGLING_SAME_USECASE,
  severity: ERROR,
  category: BLOCKING,
  relatedEntities: { sourcePort: candidate.sourcePort, destinationPort: candidate.destinationPort,
                     pairSubgraphs },
  params: { linkKind: 'DATA', pairListed: 'YES',
            uploadIssueKey: buildUploadIssueKey('ARC-LINK-008', dataLinkRecordKey(fileIds)) },
  fixOptions: [
    { id: 'keep-as-sg-pair-link', kind: 'KEEP_AS_SG_PAIR', commandType: 'CreateDataLinkCommand',
      commandPayload: { linkType: decision.linkType, ...linkEndpoints }, requiredClientInputs: [] },
    { id: 'dont-load-link', kind: 'DONT_LOAD', commandType: 'ResolveUploadIssueCommand',
      commandPayload: { uploadIssueKey }, requiredClientInputs: [] },
  ],
}
// decision.linkType: the SG-pair form, NORMAL or EC.
// With pairListed 'NO', only the DONT_LOAD option is present.
// A control link with several payloads has keep-as-sg-pair-link-1, -2, … in file order.
```

**Templates** (the upload shape; the link text is the type 2 form in "Link upload issue facts", §9 intro):
- `pairListed: 'YES'`: `Dangling ${data|control} link ${the link} was not loaded: a use case holds both ${pairSubgraphs[0].displayName} and ${pairSubgraphs[1].displayName}, so it should be an SG-pair link. Choose how to load it.`
- `pairListed: 'NO'`: `Dangling ${data|control} link ${the link} was not loaded: a use case holds both ${pairSubgraphs[0].displayName} and ${pairSubgraphs[1].displayName}, so it should be an SG-pair link, but no use case lists the pair from ${pairSubgraphs[0].displayName} to ${pairSubgraphs[1].displayName}. To keep the link, add the pair to the use case, then create the link.`
- `KEEP_AS_SG_PAIR`: `Load it as an SG-pair link.` For a control link with several payloads: `Load it as an SG-pair link with heap ${heapId} and intents ${intentIds}.`
- `DONT_LOAD`: `Don't load the link.`

**Unit tests:**
- Dangling data link with a copy in each subgraph, a use case holds both and lists the pair → one fact with `KEEP_AS_SG_PAIR` (`linkType NORMAL`) and `DONT_LOAD`; ports and `pairSubgraphs` in `relatedEntities`, no file IDs in params
- Same, marked EC in the UI metadata → `KEEP_AS_SG_PAIR` uses `EC`
- Same, the pair not listed (or listed only in the other direction) → only `DONT_LOAD`, `pairListed: 'NO'`
- Dangling data link stored twice in one subgraph and missing in the other, a use case holds both → one ARC-LINK-008 fact, and no ARC-LINK-006 or ARC-LINK-013 fact
- Dangling control link, a use case holds both and lists peer 1's subgraph → peer 2's subgraph → one fact using `CreateControlLinkWithIntentsCommand` with the copy's heap and intents
- Dangling control link whose copies have two payloads → two `KEEP_AS_SG_PAIR` options and `DONT_LOAD`
- No use case holds both subgraphs → no ARC-LINK-008 fact
- No insert option in any fact is refused by the create checks for the file's use cases

**Upload tests:**
- A dangling data link stored twice in subgraph A, and a use case holds A and B and lists A→B → one ARC-LINK-008 issue; the link is not in `data_links`. Fixing it with "keep as SG-pair link" → the link exists with `linkType NORMAL`, the issue is gone, and no session is left open.
- The same, but the use case does not list A→B → one ARC-LINK-008 issue with only "don't load"; fixing it removes the issue only.

---

### 9.8 ARC-LINK-013 — Dangling Link Missing a Copy

**Upload issue type:** 2 — entity created, but a rule finds a problem (§5.9.5)
**Class:** `DanglingLinkMissingCopyRule`
**File:** `packages/core/src/domain/validation/rules/link/dangling-link-missing-copy.rule.ts`
**Severity:** `ERROR`
**Groups:** `UPLOAD_FILE` — run by the upload rule step (§5.9.5), not by `POST /validate`
**Context profile:** `UploadValidationContext`
**QACT Code:** none
**Description:** A dangling data or control link is stored in only one of its two subgraphs. A dangling link must be stored in both its source and its destination subgraph.
**Fix:** Yes — insert the link, or don't load it
**DB Constraint:** No — the DB stores one row per link and does not record copies

**Today:** the builder loads the link normally. The user gets no issue.

**New behavior:** the link is held back until the user applies a fix. If the user inserts it, the next save writes a data link into both subgraphs. For a control link this depends on the separate fix to the save code, which today does not write dangling control links at all.

This code is used only when no use case holds both of the link's subgraphs. When a use case does hold both, a dangling link cannot be inserted at all, so the link gets ARC-LINK-008 instead (§9.7), whether or not a copy is missing. A link that also has an SG-pair copy gets this code when no use case holds both subgraphs and a dangling copy is missing (§9.2).

*Example:* dangling data link L from subgraph A to subgraph B is stored only in A, and no use case holds both A and B. L is held back with ARC-LINK-013; "load the link" creates it as `INTER_USECASE`, which the create checks accept.

**Control links.** The "load the link" option uses `CreateControlLinkWithIntentsCommand` with the copy's heap and intents (§9, "Link fix commands"). When the copies have different payloads, it is offered once per payload, in file order (`insert-dangling-link-1`, `-2`, …), followed by "don't load".

**Algorithm:**

```
For each candidate in context.dataLinkCandidates and context.controlLinkCandidates:
  decision = the candidate's decision
  if decision.outcome === HOLD_BACK and decision.error.code === ARC-LINK-013:
    missingCopySubgraphs = the subgraphs among candidate.link.sourceSubgraphSystemId and
      candidate.link.destSubgraphSystemId that hold no dangling copy, in that order
    → emit issue naming those subgraphs
```

**Issue fact** (§5.8; data link shown — a control link uses `peer1Port` / `peer2Port` and `CreateControlLinkWithIntentsCommand`):
```typescript
// ISSUE_CODE.LINK_DANGLING_MISSING_COPY = 'ARC-LINK-013'
// IssueContextMap row:
//   CodeContext<
//     { sourcePort?: DataPortRef; destinationPort?: DataPortRef;
//       peer1Port?: ControlPortRef; peer2Port?: ControlPortRef;
//       missingCopySubgraphs: EntityRef<'Subgraph'>[] },
//     {linkKind: string; uploadIssueKey: string},
//     {INSERT_LINK: Context; DONT_LOAD: Context}>
// linkKind 'DATA' → sourcePort and destinationPort are set; 'CONTROL' → peer1Port and peer2Port are set.
// missingCopySubgraphs: the subgraphs with no copy (one or two). Each reference has its identity
//   filled in from context.subgraphIdentities (§5.9.5).
{
  code: ISSUE_CODE.LINK_DANGLING_MISSING_COPY,
  severity: ERROR,
  category: BLOCKING,
  relatedEntities: { sourcePort: candidate.sourcePort, destinationPort: candidate.destinationPort,
                     missingCopySubgraphs },
  params: { linkKind: 'DATA', uploadIssueKey },
  fixOptions: [
    { id: 'insert-dangling-link', kind: 'INSERT_LINK', commandType: 'CreateDataLinkCommand',
      commandPayload: { linkType: 'INTER_USECASE', ...linkEndpoints }, requiredClientInputs: [] },
    { id: 'dont-load-dangling-link', kind: 'DONT_LOAD', commandType: 'ResolveUploadIssueCommand',
      commandPayload: { uploadIssueKey }, requiredClientInputs: [] },
  ],
}
```

**Templates:**
- Message: `Dangling ${data|control} link ${the link, named by its two ports} was not loaded: its copy in ${missingCopySubgraphs[0].displayName} is missing.` When both subgraphs have no copy: `its copies in ${missingCopySubgraphs[0].displayName} and ${missingCopySubgraphs[1].displayName} are missing.` The link text is the type 2 form in "Link upload issue facts" (§9 intro).
- `INSERT_LINK`: `Load the link.`
- `DONT_LOAD`: `Don't load the link.`

**Unit tests:**
- Dangling link with a copy in each of its two subgraphs → no issue
- Dangling data link with a copy only in the source subgraph → one issue: `sourcePort` and `destinationPort` in `relatedEntities`, `missingCopySubgraphs` is the destination subgraph, no file IDs in params
- Dangling control link with a copy only in its destination subgraph → one issue: `peer1Port` and `peer2Port` in `relatedEntities`, `missingCopySubgraphs` is the source subgraph
- Subgraph-internal link (one copy) → no issue
- SG-pair link (one copy) → no issue
- Dangling data link with a copy only in the source subgraph, and a use case holds both subgraphs → no ARC-LINK-013 issue (ARC-LINK-008 instead)
- Dangling control link with a copy only in one subgraph and two copies there with different payloads → one issue with two "load the link" options carrying each copy's heap and intents, and "don't load"

**Upload test:** an upload with a dangling data link stored only in its source subgraph returns one ARC-LINK-013 issue; the link is not in `data_links`. Fixing it with `POST /upload-issues/fix` and "insert" removes the issue, and the link exists with `linkType INTER_USECASE`; fixing it with "don't load" removes the issue only. No session is left open in either case.

---

## 10. Rule Designs — Subgraph Rules

> **Issue format:** like every validation issue, the rules in this section return issue facts (§5.8), not issues with a written `message`. Their `ISSUE_CODE` entries, context rows and templates are written when each rule is implemented. Each fix option shown below becomes a fix-option fact: its `systemId` field is the fact's `id`, and it gets a `kind`. The issue structure in §10.5 shows the intended text, which becomes that code's template.

### 10.1 ARC-SG-001 — Missing Required Subgraph Property

**Class:** `MissingSubgraphPropertyRule`
**File:** `packages/core/src/domain/validation/rules/subgraph/missing-subgraph-property.rule.ts`
**Severity:** `ERROR`
**Groups:** `SAVE_FILE`
**Required entity types:** `Subgraph`, `SubgraphPropertyDefinition`
**Context profile:** `SubgraphPropertyValidationContext` + subgraph fields from `FileValidationContext`
**QACT Code:** E113
**Description:** Required subgraph property is absent; voice-only properties are only required for voice subgraphs.
**Fix:** Yes — add missing subgraph property with default data
**DB Constraint:** No

**Prerequisite:** §5.4 must be complete.

**Algorithm:**

```
For each subgraph in context.subgraphs:
  isVoiceSubgraph = determineIsVoice(subgraph)  // see note below

  For each propDef in context.subgraphPropertyDefinitions:
    if propDef.isVoice && !isVoiceSubgraph: skip (not required for non-voice)
    presentIds = Set(subgraph.properties.map(p => p.propertyDefinitionSystemId))
    if !presentIds.has(propDef.systemId):
      → emit issue
```

> **Note on `isVoiceSubgraph`:** The determination of whether a subgraph is a "voice" subgraph is not exposed as a direct field on `Subgraph`. The mechanism must be identified during implementation — likely based on a subgraph property value or use-case category. Flag this as an open question if the mechanism is not obvious from the data model.

**Fix option:**
```typescript
{
  systemId: 'add-missing-subgraph-property',
  commandType: 'AddSubgraphPropertyWithDefaultCommand',
  commandPayload: {
    subgraphSystemId: subgraph.systemId,
    propertyDefinitionSystemId: propDef.systemId,
  },
  requiredClientInputs: [],
}
```

---

### 10.2 ARC-SG-002 — Subgraph Property Payload Parse Failure

**Class:** `SubgraphPropertyParseRule`
**File:** `packages/core/src/domain/validation/rules/subgraph/subgraph-property-parse.rule.ts`
**Severity:** `ERROR`
**Groups:** `SAVE_FILE`
**Required entity types:** `Subgraph`, `SubgraphPropertyDefinition`
**Context profile:** `SubgraphPropertyValidationContext` + subgraph fields
**QACT Code:** E114
**Description:** Subgraph property payload fails to parse.
**Fix:** Yes — overwrite corrupt subgraph property with default data
**DB Constraint:** No

**Algorithm:**

```
Build propDefBySystemId: Map<systemId, SubgraphPropertyDefinition>
  from context.subgraphPropertyDefinitions

For each subgraph in context.subgraphs:
  For each propertyData in subgraph.properties:
    propDef = propDefBySystemId.get(propertyData.propertyDefinitionSystemId)
    if propDef is undefined: skip

    Try to parse propertyData.data per propDef.elementsStructure
    If parse fails:
      → emit issue
```

**Fix option:**
```typescript
{
  systemId: 'overwrite-subgraph-property-with-default',
  commandType: 'OverwriteSubgraphPropertyWithDefaultCommand',
  commandPayload: {
    subgraphSystemId: subgraph.systemId,
    propertyDefinitionSystemId: propertyData.propertyDefinitionSystemId,
  },
  requiredClientInputs: [],
}
```

---

### 10.3 ARC-SG-005 — Duplicate KV Entry in Subgraph

**Class:** `DuplicateSgkvRule`
**File:** `packages/core/src/domain/validation/rules/subgraph/duplicate-sgkv.rule.ts`
**Severity:** `ERROR`
**Groups:** `SAVE_FILE`
**Required entity types:** `Subgraph`
**Context profile:** subgraph fields from `FileValidationContext`
**QACT Code:** E183
**Description:** Subgraph has the same KV entry assigned more than once.
**Fix:** Yes — remove all duplicate KV occurrences, restoring exactly one
**DB Constraint:** No

**Algorithm:**

```
For each subgraph in context.subgraphs:
  seen = Map<string, Sgkv>  // canonical key → first occurrence
  For each sgkv in subgraph.sgkvs:
    key = [...sgkv.valueDefinitionSystemIds].sort().join(',')
    if seen.has(key):
      → emit issue for the duplicate sgkv
    else:
      seen.set(key, sgkv)
```

**Fix option:**
```typescript
{
  systemId: 'remove-duplicate-sgkv',
  commandType: 'RemoveSgkvCommand',
  commandPayload: {
    subgraphSystemId: subgraph.systemId,
    sgkvSystemId: duplicateSgkv.systemId,
  },
  requiredClientInputs: [],
}
```

---

### 10.4 ARC-SG-006 — Use Case GKV Does Not Match Any Subgraph KV Combination

**Class:** `UsecaseGkvMismatchRule`
**File:** `packages/core/src/domain/validation/rules/subgraph/usecase-gkv-mismatch.rule.ts`
**Severity:** `ERROR`
**Groups:** `SAVE_FILE`
**Required entity types:** `Subgraph`, `UseCase`
**Context profile:** subgraph fields + `usecases` from `FileValidationContext`
**QACT Code:** E184
**Description:** Usecase GKV does not match any combination of subgraph KVs.
**Fix:** Yes — add missing KV entries to the best-matching subgraph
**DB Constraint:** No

**Background:** Each `UseCase` has a `keyVector.valueSystemIds` — the GKV (Graph Key-Value combination) that uniquely identifies the use case. Each `Subgraph` has `sgkvs` — sets of key-value IDs that the subgraph participates in. The union of all subgraph KVs across subgraphs in the use case must be able to form the use-case GKV. If a KV in the GKV is not covered by any subgraph KV, the GKV is unresolvable.

**Algorithm:**

```
For each useCase in context.usecases:
  gkvValueIds = Set(useCase.keyVector.valueSystemIds)
  coveredValueIds = new Set<number>()

  For each sgId in useCase.subgraphSystemIds:
    subgraph = context.subgraphsBySystemId.get(sgId)
    if not found: skip
    For each sgkv in subgraph.sgkvs:
      for each vId in sgkv.valueDefinitionSystemIds:
        coveredValueIds.add(vId)

  missingValueIds = gkvValueIds - coveredValueIds
  if missingValueIds.size > 0:
    → emit issue
```

**Fix option:**
```typescript
{
  systemId: 'add-missing-kv-to-subgraph',
  commandType: 'AddKvToSubgraphCommand',
  commandPayload: {
    usecaseSystemId: useCase.systemId,
    missingValueDefinitionSystemIds: [...missingValueIds],
  },
  requiredClientInputs: [
    {
      field: 'targetSubgraphSystemId',
      label: 'Select target subgraph',
      type: 'NUMBER',
    }
  ],
}
```

---

### 10.5 ARC-SG-007 — Connected Subgraphs Cannot Generate Use Case GKV

**Class:** `SgConnectivityGkvRule`
**File:** `packages/core/src/domain/validation/rules/subgraph/sg-connectivity-gkv.rule.ts`
**Severity:** `ERROR`
**Groups:** `SAVE_FILE`
**Required entity types:** `Subgraph`, `UseCase`, `DataLink`
**Context profile:** subgraph fields + `usecases` + `dataLinks` from `FileValidationContext`
**QACT Code:** E185
**Description:** Connected subgraphs cannot generate the usecase GKV via active SG-pair connections; not reported when ARC-SG-006 is already present for the same GKV.
**Fix:** No
**DB Constraint:** No

**Background:** Even if all KV entries exist across subgraphs (ARC-SG-006 not triggered), the subgraphs carrying those KVs must be connected via SG-pair connections to produce the GKV at runtime. This rule checks connectivity. It is suppressed (not emitted) when ARC-SG-006 is already present for the same use case.

**Algorithm:**

```
For each useCase in context.usecases:
  // Skip if ARC-SG-006 would be reported for this use case
  // (reuse ARC-SG-006 detection logic inline or call a shared helper)
  if gkvHasMissingCoverage(useCase, context): skip

  // Build subgraph connectivity graph using SG-pair connections
  // UseCase.subgraphPairs defines the valid SG-pair connections
  sgPairsForUseCase = useCase.subgraphPairs

  // Check: for each KV entry in the GKV, the subgraph holding that KV
  // must be reachable (directly or transitively) from the "root" subgraph
  // of the use case via the SG-pair connections.
  //
  // Determine which subgraphs hold which GKV value IDs,
  // then verify they are all connected in the pair graph.
  if connectivity check fails:
    → emit issue
```

> **Implementation note:** The precise connectivity check algorithm requires understanding how "root" subgraphs and SG-pair traversal work at runtime. Refer to `PreValidationService` and `TopologyChangeAnalysisService` for analogous connectivity logic (those are separate from the validation framework but may contain reference implementations).

**Issue structure:**
```typescript
{
  code: 'ARC-SG-007',
  name: 'SG Connectivity Cannot Generate GKV',
  message: `Use case '${alias}' (${hex(useCase.systemId)}) GKV cannot be generated — ` +
           `the subgraphs holding its KV entries are not connected via SG-pair connections.`,
  severity: ERROR,
  impactedEntity: { entityType: UseCase, systemId: useCase.systemId },
  fixOptions: [],
}
```

---

## 11. P2/P3 Rule Catalog

> **TODO — future phase.** The P2 and P3 rules below are listed for completeness. Detailed algorithm designs, context profiles, and fix-option schemas will be added before P2/P3 implementation begins. Groups columns for P2/P3 rules must also be expanded to the detailed format used for P1 rules.

### 11.1 Module Rules (P2/P3)

| ARC Code | QACT | Description | Sev | Groups | Fix | DB Constraint | Priority |
|----------|------|-------------|-----|--------|-----|---------------|----------|
| ARC-MOD-002 | E109 | Calibration or tag data payload fails to parse against the parameter definition | ERROR | SAVE_FILE, SESSION_UPDATE | Yes | No | P3 |
| ARC-MOD-003 | E118 | Calibration/tag entry references a parameter ID not in the module definition | ERROR | SAVE_FILE, SESSION_UPDATE | Yes | Yes | P2 |
| ARC-MOD-004 | E182 | Within a GKV, all modules that share the same CKV key dimensions must have CKV data for exactly the same set of CKV value combinations. For example, if module1 has cal data for `ckv1 = {key1=val1, key2=val2}` and module2 only has cal data for `ckv2 = {key1=val1, key2=val3}`, they are inconsistent: on device, when this use case is running, a CKV for `{key1, key2}` (either ckv1 or ckv2) will be queried, and only one module will have cal data returned from AML. QACT UI cannot avoid such a scenario. Modules using non-overlapping key dimensions (e.g. module1 uses `{key1, key2}`, module2 uses `{key3}`, `{key1, key3}`, or `{key1}` only) are **not** inconsistent. | ERROR | SAVE_FILE | No | No | P2 |
| ARC-MOD-006 | E111 | Channel mask inconsistency in multichannel module parameters | WARNING | SAVE_FILE, SESSION_UPDATE | No | No | P3 |
| ARC-MOD-007 | E134 | Module's container types do not intersect with the container's supported types | ERROR | SAVE_FILE, SESSION_UPDATE | No | No | P2 |
| ARC-MOD-008 | E135 | Non-island-friendly module in Low Power heap container | ERROR | SAVE_FILE, SESSION_UPDATE | No | No | P2 |
| ARC-MOD-009 | E158 | Module heap-ID inconsistent with container heap-ID | ERROR | SAVE_FILE, SESSION_UPDATE | Yes | No | P2 |
| ARC-MOD-010 | E112 | Max port index exceeds max ports in module definition | ERROR | SAVE_FILE, SESSION_UPDATE | Yes | No | P2 |
| ARC-MOD-011 | E112 | Port count exceeds MaxInputPorts/MaxOutputPorts | ERROR | SAVE_FILE, SESSION_UPDATE | Yes | No | P2 |
| ARC-MOD-012 | W107 | Dynamic control port ID outside valid range | WARNING | SAVE_FILE | Yes | No | P2 |
| ARC-MOD-013 | E128 | Replace: fewer input/output ports than original | ERROR | SESSION_UPDATE | No | No | P3 |
| ARC-MOD-014 | E127 | Replace: static control port count/IDs differ | ERROR | SESSION_UPDATE | No | No | P3 |
| ARC-MOD-015 | E129 | Replace: control port intents missing in replacement | ERROR | SESSION_UPDATE | No | No | P3 |
| ARC-MOD-016 | E174 | GROUP_INTF_CFG/GLOBAL_SYNC_CFG differs across module's own CKV entries | ERROR | SAVE_FILE, SESSION_UPDATE | No | No | P3 |
| ARC-MOD-017 | E175 | Modules in same group have different GROUP_INTF_CFG/GLOBAL_SYNC_CFG | ERROR | SAVE_FILE, SESSION_UPDATE | No | No | P3 |
| ARC-MOD-018 | E176 | num_intfs does not match actual module count | ERROR | SAVE_FILE, SESSION_UPDATE | Yes | No | P3 |
| ARC-MOD-019 | E177 | SYNC_ALIGNED: different frame_duration_in_us within same group | ERROR | SAVE_FILE, SESSION_UPDATE | No | No | P3 |
| ARC-MOD-020 | E178 | SYNC_ALIGNED: allow_frame_duration_normalization is TRUE | ERROR | SAVE_FILE, SESSION_UPDATE | No | No | P3 |
| ARC-MOD-021 | E172 | PARAM_ID_IPC_DATA_LINK_INFO payload does not match connection topology | ERROR | SAVE_FILE, SESSION_UPDATE | Yes | No | P3 |
| ARC-MOD-022 | E103 | Offload: selected modules not contiguous in data-flow sequence | ERROR | SESSION_UPDATE | No | No | P3 |
| ARC-MOD-023 | E105 | Offload: endpoint module has zero max input/output ports | ERROR | SESSION_UPDATE | No | No | P3 |
| ARC-MOD-024 | E106 | Offload: voice subgraph or satellite DSP limit exceeded | ERROR | SESSION_UPDATE | No | No | P3 |
| ARC-MOD-025 | E155 | Offload: module has IsOffloadable = false | ERROR | SESSION_UPDATE | No | No | P3 |
| ARC-MOD-026 | E156 | Offload: control link to third processor domain | ERROR | SESSION_UPDATE | No | No | P3 |

### 11.2 Container Rules (P2/P3)

| ARC Code | QACT | Description | Sev | Groups | Fix | DB Constraint | Priority |
|----------|------|-------------|-----|--------|-----|---------------|----------|
| ARC-CON-003 | E117 | Container ID in module-instance list not in container list of same subgraph | ERROR | SAVE_FILE, SESSION_UPDATE | No | No | P2 |
| ARC-CON-004 | W104 | Container stack size is 0xFFFFFFFF or below calculated required size | WARNING | SAVE_FILE, SESSION_UPDATE | Yes | No | P2 |

### 11.3 Link Rules (P2/P3)

| ARC Code | QACT | Description | Sev | Groups | Fix | DB Constraint | Priority |
|----------|------|-------------|-----|--------|-----|---------------|----------|
| ARC-LINK-001 | E157 | Control link between two different satellite DSPs (future-phase) | ERROR | SAVE_FILE, SESSION_UPDATE | No | No | P3 |
| ARC-LINK-009 | W100 | Multiple connections share same input/output port | WARNING | SAVE_FILE | Conditional | No | P3 |
| ARC-LINK-010 | W108 | Data-link path contains container sequence A→B→A | WARNING | SAVE_FILE | No | No | P3 |
| ARC-LINK-011 | E124 | Sync Module: input port connected but corresponding output port is not | ERROR | SAVE_FILE | No | No | P3 |
| ARC-LINK-012 | E126 | MailBox control link has more than one intent | ERROR | SAVE_FILE | No | No | P3 |

### 11.4 Subgraph Rules (P2/P3)

| ARC Code | QACT | Description | Sev | Groups | Fix | DB Constraint | Priority |
|----------|------|-------------|-----|--------|-----|---------------|----------|
| ARC-SG-003 | E173 | Subgraph has no associated GKVs (orphan) | ERROR | SAVE_FILE | Yes | No | P3 |
| ARC-SG-004 | W105 | Same container ID in multiple subgraphs | WARNING | SAVE_FILE | No | No | P3 |

### 11.5 GSL Rules (P2/P3)

| ARC Code | QACT | Description | Sev | Groups | Fix | DB Constraint | Priority |
|----------|------|-------------|-----|--------|-----|---------------|----------|
| ARC-GSL-001 | E115 | Missing required GSL property in subgraph driver data | ERROR | SAVE_FILE, SESSION_UPDATE | Yes | No | P2 |
| ARC-GSL-002 | E122 | GSL property payload parse failure | ERROR | SAVE_FILE, SESSION_UPDATE | Yes | No | P2 |

### 11.6 Subsystem Rules (P2/P3)

| ARC Code | QACT | Description | Sev | Groups | Fix | DB Constraint | Priority |
|----------|------|-------------|-----|--------|-----|---------------|----------|
| ARC-SS-001 | E165 | Subsystem data-port: non-existent module or both endpoints same side | ERROR | SAVE_FILE, SESSION_UPDATE | Yes | No | P2 |
| ARC-SS-002 | E166 | Subsystem control-link port invalid | ERROR | SAVE_FILE, SESSION_UPDATE | No | No | P2 |
| ARC-SS-003 | E168 | Subsystem references non-existent child subsystem or subgraph ID | ERROR | SAVE_FILE, SESSION_UPDATE | Yes | No | P2 |
| ARC-SS-004 | E169 | Subsystem contains no subgraphs | ERROR | SAVE_FILE | Yes | No | P2 |
| ARC-SS-005 | E170 | Malformed subsystem port connection | ERROR | SAVE_FILE, SESSION_UPDATE | Yes | No | P2 |
| ARC-SS-006 | W106 | Subsystem has no FilteredGraphKeys | WARNING | SAVE_FILE | No | No | P3 |

### 11.7 Preload Rules (P2/P3)

| ARC Code | QACT | Description | Sev | Groups | Fix | DB Constraint | Priority |
|----------|------|-------------|-----|--------|-----|---------------|----------|
| ARC-PRELOAD-001 | E181 | Invalid preload use case (GKV not found, zero GKV, voice, missing CKV, or concurrent port conflict) | ERROR | SAVE_FILE | Yes | No | P3 |

---

## 12. Fix Command Catalog

All fix commands emitted by P1 rules. A fix of a stored upload issue is run by `POST /upload-issues/fix` (FR-REST-006); every other fix is dispatched by `POST /apply-fix` with `commandType` and `commandPayload`. In an issue fact, each fix option also has an `id` and a `kind`, and its description comes from the fix-option template of that kind (§5.8); the fix-option kinds are listed in each rule section.

| Command Type | Emitted By | Endpoint | Payload Fields | Description |
|---|---|---|---|---|
| `ResolveUploadIssueCommand` | ARC-MOD-001, ARC-LINK-002, ARC-LINK-004, the "don't load the link" option of ARC-LINK-003, 007, 008 (upload shape) and 013, every `ARC-INSERT-*` code | `/upload-issues/fix` | `uploadIssueKey: string` | Remove one stored upload issue, with no session (§5.9.7) |
| `CreateDataLinkCommand` | ARC-LINK-008 (upload shape), ARC-LINK-013 | `/upload-issues/fix` | `linkType`, `sourceModuleSystemId`, `sourcePortSystemId`, `destinationModuleSystemId`, `destinationPortSystemId` (strings) | Create a data link held back during upload; the runner removes its stored issue in the same transaction (§5.9.7) |
| `CreateControlLinkWithIntentsCommand` | ARC-LINK-007, ARC-LINK-008 (upload shape), ARC-LINK-013 | `/upload-issues/fix` | `linkType`, `peerNodeASystemId`, `nodeAPortSystemId`, `peerNodeBSystemId`, `nodeBPortSystemId`, `heapId`, `intentIds` (strings) | Create a control link held back during upload, then set its intents, with the checks of both handlers; the runner removes its stored issue in the same transaction (§5.9.7, §9 "Link fix commands") |
| `DeleteControlLinkCommand` | ARC-LINK-005 | `/apply-fix` | `controlLinkSystemId: string` | Remove a control link by systemId |
| `RemoveCkvsCommand` | ARC-MOD-005 | `/apply-fix` | `spfModuleSystemId: string`, `ckvSystemIds: string[]` | Remove CKV entries from a module |
| `AddContainerPropertyWithDefaultCommand` | ARC-CON-001 (not emitted yet: blocked, §8.1) | `/apply-fix` | `containerSystemId`, `propertyDefinitionSystemId` | Add a missing container property with its default value |
| `AddSubgraphPropertyWithDefaultCommand` | ARC-SG-001 | `/apply-fix` | `subgraphSystemId`, `propertyDefinitionSystemId` | Add a missing subgraph property with its default value |
| `OverwriteSubgraphPropertyWithDefaultCommand` | ARC-SG-002 | `/apply-fix` | `subgraphSystemId`, `propertyDefinitionSystemId` | Overwrite a corrupt subgraph property with the definition default |
| `RemoveSgkvCommand` | ARC-SG-005 | `/apply-fix` | `subgraphSystemId`, `sgkvSystemId` | Remove a duplicate SGKV entry from a subgraph |
| `AddKvToSubgraphCommand` | ARC-SG-006 | `/apply-fix` | `usecaseSystemId`, `missingValueDefinitionSystemIds[]`, `targetSubgraphSystemId` (client input) | Add missing KV entries to a subgraph to cover the use-case GKV |
| `ConvertDanglingLinkToSgPairCommand` | ARC-LINK-008 | `/apply-fix` | `dataLinkSystemId`, `sourceSubgraphSystemId`, `destSubgraphSystemId` | Remove dangling link and create proper SG-pair connection |

> **Note:** The upload fixes (`ResolveUploadIssueCommand`, the existing `CreateDataLinkCommand`, and `CreateControlLinkWithIntentsCommand`, all run by the upload-fix runner) are designed in §5.9.7 and §9. The ARC-LINK-003, 006 and 007 warnings (type 2a, §5.9.1) have no fix command. The other fix command handlers are implemented separately from the validation rules; they operate on DB state and will be designed as a follow-on. `ConvertDanglingLinkToSgPairCommand` does not exist yet, so ARC-LINK-008 emits no fix option until it is designed.

---

## 13. Rule Registration

Rules that run on DB data are registered in `ValidationEngine` at the call site in `ValidateFileQueryHandler`. The engine is constructed with the full list of rule instances:

```typescript
const engine = new ValidationEngine([
  new CalibrationPayloadParseRule(),
  new CkvIidConsistencyRule(),
  new ZeroCkvMixRule(),
  new MissingContainerPropertyRule(),
  new ContainerPropertyParseRule(),
  new ControlLinkIntentValidityRule(),
  new DanglingLinkSameGkvRule(),
  new MissingSubgraphPropertyRule(),
  new SubgraphPropertyParseRule(),
  new DuplicateSgkvRule(),
  new UsecaseGkvMismatchRule(),
  new SgConnectivityGkvRule(),
]);
```

Future-phase rules (ARC-MOD-022 through ARC-MOD-026, ARC-LINK-001) are implemented and unit-tested but **not registered** in the engine until the corresponding feature is delivered.

**Upload issues are not registered in the engine** (§5.9.1):
- Type 1 (ARC-MOD-001, ARC-LINK-002, ARC-LINK-004) are created by the builders.
- Type 2 and 2a rules (ARC-LINK-003, 006, 007, the ARC-LINK-008 upload shape, 013) are listed in `UPLOAD_RULES` and called by the upload rule step (§5.9.5). The ARC-LINK-008 `SAVE_FILE` rule stays registered in the engine above.
- Type 3 (`ARC-INSERT-*`) are created by the upload's insert step (§5.9.6).

---

## 14. Testing Strategy

### Per-rule unit tests (required for every P1 rule)

Each rule has a companion spec file at the same path as the rule file, with `.spec.ts` suffix. Tests inject a hand-crafted context object directly into `rule.validate(context)` — no DB, no framework.

**Minimum test cases per rule:**
- Happy path — valid data, zero issues emitted
- Single violation — one invalid entity, correct issue fact emitted (code, severity, impactedEntity, relatedEntities, params)
- Fix options — if rule emits fixOptions, verify each fix-option fact's `kind`, `commandType` and `commandPayload`
- No message text — rules return issue facts; text is checked in the template tests below
- Edge cases — empty arrays, boundary conditions specific to the rule

**Template tests** (§5.8): one test per code renders a sample fact and checks the message and each fix-option description, including entity names.

**Upload issues** (§5.9.1):
- **Type 1** (ARC-MOD-001, ARC-LINK-002, ARC-LINK-004): tested through the builder that creates them, with the cases listed in §7.1, §9.1 and §9.3. The stub `missing-definition.rule.spec.ts` is deleted.
- **Types 2 and 2a** (ARC-LINK-003, 006, 007, the ARC-LINK-008 upload shape, 013): rule unit tests with a hand-made `UploadValidationContext` holding decisions, plus unit tests for `decideLinkCopies()` and `UsecaseContents` covering every row of the form table and the payload step (§9, "How the link rules decide").
- **Each upload issue** also needs one upload test, listed in its section, and its fix command tests (§5.9.7).

### Integration test — `findDefinitionsByFile()`

After §5.1 is implemented, add an integration test in:
`packages/infrastructure/persistence/tests/integration/`

The test verifies that `TypeOrmValidationQueryRepository.findDefinitionsByFile()` returns correctly structured `SpfModuleDefinition` objects (with parameter defs, port defs, intents) against a real in-memory SQLite DB fixture.

### File structure

```
packages/core/src/domain/validation/rules/
  module/
    calibration-payload-parse.rule.ts   (ARC-MOD-002)
    calibration-payload-parse.rule.spec.ts
    zero-ckv-mix.rule.ts                (ARC-MOD-005)
    zero-ckv-mix.rule.spec.ts
  container/
    missing-container-property.rule.ts  (ARC-CON-001)
    missing-container-property.rule.spec.ts
    container-property-parse.rule.ts    (ARC-CON-002)
    container-property-parse.rule.spec.ts
  link/
    dangling-link-duplicates-sg-pair.rule.ts  (ARC-LINK-003, upload types 2 and 2a)
    dangling-link-duplicates-sg-pair.rule.spec.ts
    control-link-intent-validity.rule.ts  (ARC-LINK-005, SAVE_FILE, blocked)
    control-link-intent-validity.rule.spec.ts
    duplicate-data-link.rule.ts          (ARC-LINK-006, upload type 2a)
    duplicate-data-link.rule.spec.ts
    duplicate-control-link.rule.ts       (ARC-LINK-007, upload types 2 and 2a)
    duplicate-control-link.rule.spec.ts
    dangling-link-same-gkv.rule.ts       (ARC-LINK-008, SAVE_FILE)
    dangling-link-same-gkv.rule.spec.ts
    dangling-link-same-usecase-upload.rule.ts  (ARC-LINK-008, upload type 2)
    dangling-link-same-usecase-upload.rule.spec.ts
    dangling-link-missing-copy.rule.ts   (ARC-LINK-013, upload type 2)
    dangling-link-missing-copy.rule.spec.ts
  subgraph/
    missing-subgraph-property.rule.ts   (ARC-SG-001)
    missing-subgraph-property.rule.spec.ts
    subgraph-property-parse.rule.ts     (ARC-SG-002)
    subgraph-property-parse.rule.spec.ts
    duplicate-sgkv.rule.ts              (ARC-SG-005)
    duplicate-sgkv.rule.spec.ts
    usecase-gkv-mismatch.rule.ts        (ARC-SG-006)
    usecase-gkv-mismatch.rule.spec.ts
    sg-connectivity-gkv.rule.ts         (ARC-SG-007)
    sg-connectivity-gkv.rule.spec.ts
```

Upload-time support code (§5.9, §5.9.5, §7.1, §9):

```
packages/core/src/domain/validation/upload/
  upload-issue-key.ts             (uploadIssueKey builders, §5.9.3)
  upload-link-candidate.ts        (link candidates and their copies, §9)
  link-copy-decision.ts           (decideLinkCopies, LinkCopyDecision, §9)
  usecase-contents.ts             (UsecaseContents, §9)
  upload-build-issue.factory.ts   (type 1 issue facts: ARC-MOD-001, ARC-LINK-002, ARC-LINK-004)
packages/core/src/application/file-operations/upload-file/services/
  upload-rules.ts            (UPLOAD_RULES, §5.9.5)
```

Issue codes, context rows and templates go into the existing issue files (§5.8): `packages/core/src/shared/issues/operational-codes.ts`, `packages/core/src/domain/issues/issue-context-map.ts`, `packages/core/src/application/issues/issue-templates.ts`, and `packages/api/src/presentation/rest/common/dto/api-response/issue-context.docs.ts`.

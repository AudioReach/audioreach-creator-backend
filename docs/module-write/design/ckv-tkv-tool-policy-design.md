# Design: CKV / TKV Parameter Tool Policy

Requirements: [../requirements/requirements-ckv-tkv-tool-policy.md](../requirements/requirements-ckv-tkv-tool-policy.md)

Builds on: [ckv-tkv-write-apis-design.md](ckv-tkv-write-apis-design.md)

---

## 1. Overview

This design introduces a persisted, per-module-instance **CKV policy**, meaning the set of calibratable parameters every CKV of the module carries:
- it is derived at upload;
- it is validated at upload and at save;
- it is maintained by all CKV writes through edit actions;
- it is exposed with the overlay applied on the key-config GET APIs.

The **TKV policy** is per TKV and is derived from that TKV's payload rows. It has no table.

### 1.1 Decisions

| # | Decision | REQ |
|---|---|---|
| D1 | Upload mismatch: policy = union of CKV params, payloads untouched, warning per CKV that is missing params | UP-01, UP-02, VAL-01 |
| D2 | Upload warning **and** SaveFile rule, sharing one issue code, with fix "add missing params to CKV" | VAL-01…04 |
| D3 | TKV policy is per TKV and derived from payloads; no table | DB-04, TKV-01 |
| D4 | CKV policy survives CKV removal. Zero CKV and new CKVs are seeded from the policy. A new module starts with all calibratable params | CKV-01…03, CKV-08 |
| D5 | Each CKV's `supportedParameters` = module policy (overlaid). GET /ckv-parameters returns the policy | GET-01, GET-03 |
| D6 | Policy also maintained by POST ckv-parameters, create-module, delete-module | CKV-05, CKV-08, CKV-09 |
| D7 | No export change; re-derived on upload | DB-05, UP-05 |
| D8 | DELETE ckv-parameters removes from policy + **all** CKVs incl. zero. Empty policy → every CKV deleted, zero CKV included (matches upload, REQ-POL-UP-03) | CKV-06, CKV-07 |
| D9 | DELETE tkv-parameters deletes TKVs left with no params | TKV-03, TKV-04 |
| D10 | Only calibratable params are accepted into the CKV policy | CKV-04, XC-02 |

---

## 2. Schema (REQ-POL-DB-01…03)

### 2.1 New table `ckv_supported_parameter`

**File:** `packages/infrastructure/persistence/src/persistence-typeorm-sqllite/entity-schema/usecase-data/module/spf-module-calibration-data.schema.ts`. It goes next to `ckv` and `ckv_parameter_payload`, and copies their base-column block.

| Column | Type | Notes |
|---|---|---|
| base columns | — | `JunctionColumnSchemaPart`: `systemId` PK only, the same as `ckv_parameter_payload` (no `fileSystemId`, no version) |
| `spf_module_system_id` | integer | FK → `spf_modules.systemId`, `ON DELETE CASCADE` |
| `parameter_system_id` | integer | FK → `SpfModuleParameterDefinition.systemId`, `ON DELETE CASCADE` |

- Unique: `(spfModuleSystemId, parameterSystemId)`.
- Index: `spfModuleSystemId`.

**Entity name:** add `CkvSupportedParameter: 'CkvSupportedParameter'` to `ENTITY_NAMES` in `entity-schema/entity-table-names.ts`, in the "Module data" block.

The migration is the regenerated single `initial-create` (`1797435092772-initial-create.ts`), following the CLAUDE.md workflow. Against the previous migration, the diff only adds this table, its two FKs and its two indexes.

### 2.2 Edit-action conventions

| Field | Value |
|---|---|
| `targetTable` | `CkvSupportedParameter` |
| `aggregateId` | `spfModuleSystemId` (same as `Ckv` / `CkvParameterPayload`) |
| `targetSystemId` | row `systemId` (from `IdGenerationPort.getNextId(fileSystemId)`) |
| CREATE payload | `{spfModuleSystemId, parameterSystemId}` (the row systemId is the action's `targetSystemId`) |
| DELETE | `writeDelete` on the row systemId |
| UPDATE | not used (rows are immutable; a change is a DELETE + CREATE) |

Existing reducer rules give the in-session semantics for free (`pending-target-reducer.ts`): a CREATE followed by a DELETE in the same session collapses to nothing.

### 2.3 Commit and discard

`services/apply-changes/fixed-order-executor.ts`:
- **Create order:** after `SpfModule` and before `Ckv`, so that when a module is created and seeded in one session, the module row exists first.
- **Delete order:** in the CKV delete block (~L231-245), alongside `CkvParameterPayload`, and before `SpfModule`.
- Add it to `SPF_RUNTIME_TABLES` (~L945). Without this, commit fails with "No fixed execution path exists".

`typeorm-discard-changes.service.ts` has no table whitelist. It drops every edit action of the session, so it needs no change.

---

## 3. Domain + upload (REQ-POL-UP-*, VAL-01)

### 3.1 Aggregate

`SpfModule` gains `ckvSupportedParameterSystemIds: ReadonlySet<number>`, set through `setCkvSupportedParameters(ids)` and serialized in `toJSON`. It is only set by builders. Runtime handlers go through `ModuleRepository` (§5), following the existing pattern that runtime writes are edit actions.

### 3.2 Derivation helper

**File:** `packages/core/src/domain/entities/usecase-data/module/ckv-policy.ts`. It is pure domain code, so it works over plain parameter sets, not `KvData` or read models.

```ts
export interface CkvParameterSet { systemId: number; parameterSystemIds: readonly number[] }
export interface CkvPolicyMismatch { ckvSystemId: number; missing: number[]; extra: number[] }

export function deriveCkvPolicy(ckvs: readonly CkvParameterSet[]): CkvPolicyDerivation; // {policy (union, sorted), mismatches}
export function findCkvPolicyMismatches(ckvs: readonly CkvParameterSet[], policy: readonly number[]): CkvPolicyMismatch[];
```

Upload uses `deriveCkvPolicy` (by construction, `extra` is always empty there). The SaveFile rule uses `findCkvPolicyMismatches` against the stored policy.

### 3.3 Builder hook and upload issue

- `applyDerivedCkvPolicy(spfModule)` is exported from `upload-file/services/entity-builders/spf-module-builder.ts`. `SpfModuleBuilder` calls it once all CKVs of a module are attached, and it sets the union with `module.setCkvSupportedParameters(policy)`. The builder does **not** emit issues.
- `buildCkvPolicyUploadIssues(modules, moduleDefinitions, keyDefinitions)` is in `upload-file/services/ckv-policy-upload-issues.ts`. `UploadFileOrchestrator` calls it after the SPF modules are built.
  - The entities are not in the database yet, so every reference carries its `identity` from the parsed definitions: module alias / definition name / natural id, CKV key:value names, parameter names.
  - The facts are rendered with `IssueRenderer.renderWithoutReads`.
  - A reference whose definition is unknown falls back to `<Type> with systemId: 0x…`.
  - Modules with an empty policy are skipped.
- The upload issue list type was widened to `UploadIssue = LegacyIssue | Issue` (`upload-file/types/issue-collection.ts`), so rendered issues and legacy issues share the collector.

A module with no CKVs ends up with an empty policy (REQ-POL-UP-03).

**HRF lane (REQ-POL-UP-05):** deferred, because the HRF import lane does not exist yet. When it is built, it must call `applyDerivedCkvPolicy` and `buildCkvPolicyUploadIssues` at the point where it attaches module calibration.

### 3.4 Bulk insert (REQ-POL-UP-04)

`SpfModuleInserter.insertCkvSupportedParameters` (`repositories/bulk-import/spf-module/spf-module.inserter.ts`):
- runs in the same `Promise.all` as `insertModuleTagIdMaps` and `insertCkvs`, because its only FK is `spf_modules`;
- receives only modules whose own row was inserted (the existing module skip-set);
- is **not** skipped when a CKV fails, because the policy describes the module;
- allocates row ids with `IdGenerationPort.getNextId(fileSystemId)`;
- inserts with `BatchInserterWithoutRetry`, retries failed rows one by one, and reports failures with `groupRawFailures` → `newInsertFailureIssue` against the module.

### 3.5 Issue ARC-MOD-006 `MODULE_CKV_PARAMS_NOT_COMMON`

This was added with the add-issue skill (IssueFact framework).

| Aspect | Value |
|---|---|
| Code | `ISSUE_CODE.MODULE_CKV_PARAMS_NOT_COMMON = 'ARC-MOD-006'` |
| Severity | Warning |
| Impacted entity | SpfModule instance |
| Related entities | `ckv` (one CKV), `missingParameters` (list), `extraParameters` (list, optional; SaveFile only) |
| Params | none |
| Fact builder | `buildCkvParamsNotCommonFact` in `domain/validation/rules/module/ckv-params-common.rule.ts`, shared by upload and the rule |
| Fix option | kind `ADD_MISSING_PARAMETERS` → `FIX_COMMAND_TYPE.AddCkvParameters` with payload `{spfModuleSystemId, parameterSystemIds}`. Only offered when `missingParameters` is non-empty |

The parameters are related-entity **references**, not params. The client highlights them, and the message only counts them (add-issue rule: lists are not repeated in text).

**Messages** (rendered):
- Missing only: `CKV [SampleRate:48k] of Module 'mic-proc' (0x00004001) is missing 2 parameter(s) of the module's CKV parameter list. Every CKV of a module must carry the same parameters.`
- Extra only: `… carries 1 parameter(s) outside the module's CKV parameter list. …`
- Both: `… is missing 1 parameter(s) of the module's CKV parameter list and carries 2 parameter(s) outside that list. …`
- Zero CKV: `CKV [] of Module 'mic-proc' (0x00004001) …`
- Fix option: `Add the missing parameters to the CKVs of Module 'mic-proc' (0x00004001).`

**Fix command:** this reuses `AddCkvParametersCommand` rather than adding a new command. `AddCkvParametersCommand.fromPayload` is registered in `FixCommandDispatcher` (api). The handler adds default payloads to every CKV of the module that lacks the parameters. The parameters are already in the policy, so `addCkvPolicyParams` is a no-op for them.

---

## 4. SaveFile rule (REQ-POL-VAL-02…04)

**File:** `packages/core/src/domain/validation/rules/module/ckv-params-common.rule.ts` (`CkvParamsCommonRule`), modelled on `zero-ckv-mix.rule.ts`. It is registered in `validate-file.handler.ts` in the SaveFile group.

- **Input:** `ModuleValidationContext`.
  - `module.ckvSupportedParameterSystemIds` is filled by `findModulesByFile` from `ckv_supported_parameter`.
  - The new `context.ckvParameterSystemIds: Map<ckvSystemId, paramIds[]>` comes from `ValidationQueryRepository.findCkvParameterSystemIdsByFile`.
  - Like every SaveFile rule, it reads the **committed** tables, not the session overlay.
- **Check:** `findCkvPolicyMismatches`. It emits one ARC-MOD-006 per CKV with missing or extra parameters. Extra parameters (drift) have no fix option.
- A module with an empty policy is skipped.

---

## 5. Write side

### 5.1 Port additions: `ModuleRepository`

Core port: `core/src/application/ports/persistence/repositories/module/module.repository.ts`.
Implementation: `persist/repositories/module/module.repository.ts`.

```ts
getCkvPolicy(moduleSystemId: number): Promise<number[]>;   // overlaid paramSystemIds
addCkvPolicyParams(moduleSystemId: number, parameterSystemIds: readonly number[],
                   options?: EditOptions): Promise<number[]>; // returns actually added
removeCkvPolicyParams(moduleSystemId: number, parameterSystemIds: readonly number[],
                      options?: EditOptions): Promise<number[]>; // returns actually removed
```

- `add` is idempotent: it skips params already in the policy and de-duplicates its input. The row id comes from `IdGenerationPort` and the file id from the write context.
- `remove` skips params that are absent.
- Both read through `CkvSupportedParameterFetcher` (§6.1), so session-created rows are seen, and a CREATE followed by a DELETE in one session collapses.
- `deleteModule` writes DELETE edit actions for the module's policy rows, next to the CKV/payload deletes (REQ-POL-CKV-09).

### 5.2 Seed helpers (`spf-module/shared/kv-seed-helpers.ts`)

| Helper | Purpose |
|---|---|
| `isCalibratable(def)` | `def.toolPolicy === TOOL_POLICY.Calibration`. `pickFirstToolPolicy` gives priority to CALIBRATION, so this matches "toolPolicies includes CALIBRATION" (REQ-POL-XC-02) |
| `getCalibratableParamDefinitions(defId, defRepo)` | All calibratable params of a definition (create-module, empty-policy seeding) |
| `getCkvPolicyParamDefinitions(moduleId, defId, moduleRepo, defRepo)` | Definitions of the overlaid policy. Throws `Parameter definitions missing for CKV policy of module …` if any is missing |
| `resolveCkvSeedParams(…)` | The policy defs if the policy is non-empty. Otherwise it stages the calibratable params as the policy and returns them (REQ-POL-CKV-01/02) |
| `createZeroCkv(paramDefs, …)` | Takes the defs to seed; `[]` creates an empty zero CKV (REQ-POL-CKV-03) |

### 5.3 Handlers

| Handler | Current | New | REQ |
|---|---|---|---|
| `add-ckvs` | Params from `existingCkvs[0]` | `resolveCkvSeedParams` → seed each new CKV. Zero-CKV removal unchanged | CKV-01, CKV-02 |
| `remove-ckvs` | Zero CKV restored with all CALIBRATION params | Restore with `getCkvPolicy` defs; policy untouched | CKV-03 |
| `add-ckv-parameters` | Validates param in definition, adds payload to target CKVs | Also rejects non-calibratable params (`notCalibratable` issue), then `addCkvPolicyParams`, then adds payloads to **all** CKVs lacking them | CKV-04, CKV-05 |
| `remove-ckv-parameters` | Keyed CKVs only; empty CKV deleted; zero CKV re-created with all CALIBRATION | `removeCkvPolicyParams`, then delete payloads from **all** CKVs incl. zero. If the policy is now empty: `deleteAllCkvs` deletes every CKV, zero CKV included, and creates none. If the policy is non-empty, a keyed CKV can only become empty through drift: `deleteEmptiedCkvs` deletes it and restores the zero CKV from the remaining policy when no CKV is left | CKV-06, CKV-07 |
| `create-module` (`create-module.handler.ts:160`) | `createZeroCkv` with all CALIBRATION | `addCkvPolicyParams(calibratable)` then `createZeroCkv(policyDefs)` | CKV-08 |
| `delete` (delete module) | Deletes CKVs/payloads | Also deletes policy rows (in `ModuleRepository.deleteModule`) | CKV-09 |
| `remove-tkv-parameters` | Deletes payloads per TKV | Then counts overlaid payloads per affected TKV; `deleteTkv` when 0; response adds `removedTkvSystemIds` | TKV-03, TKV-04 |
| `add-tkv-parameters` | Response re-queries module; `supportedParameters` is `[]` | No logic change. The response is now populated through §6 | TKV-02 |
| `add-tkvs`, `remove-tkvs`, `remove-tags`, `put-cal-data`, `update-tag-data` | — | No change | TKV-01, CKV-10 |

All policy writes use the handler's existing `EditOptions` (groupId), so they land in the same edit-action group as the CKV changes (REQ-POL-XC-01).

**Response DTO changes** in `api/.../spf-module/dto/response/spf-module-response.dto.ts`:
- `TkvParameterRemovalResponseDto` gets `removedTkvSystemIds: string[]`.
- `CkvParameterRemovalResponseDto` keeps its existing fields; `removedCkvSystemIds` now carries the CKVs deleted by the empty-policy path.

---

## 6. Read side (REQ-POL-GET-*)

### 6.1 Overlay fetcher

**File:** `persist/fetchers/ckv-supported-parameter-fetcher.ts` (`CkvSupportedParameterFetcher`).

- `fetchForModules(moduleSystemIds, sessionId)` makes one `IN` query for the base rows and one `edit_actions` query for the table, filtered to the modules' `aggregateId`s. It applies `OverlayMergeImpl.applyToCollection` and groups the rows by module. Every requested module is present in the result, possibly empty.
- `fetchForModule(moduleSystemId, sessionId)` is a convenience wrapper around it.

### 6.2 Query service

The CKV policy is attached where CKVs and tags are already loaded. This replaces the two batched port methods in the original design.

`SpfTuningConfigService` (`db-spf-tuning-config-service.ts`):
- `getModuleCkvs` sets each CKV's `supportedParameters` to the module's overlaid policy, which is the same list for every CKV (REQ-POL-GET-01).
- `getModuleTags` sets each TKV's `supportedParameters` from its overlaid payload rows (REQ-POL-GET-02).
- The new `getModuleCkvPolicy(spfModuleSystemId, fileSystemId): Result<ParamInfoReadModel[]>` returns `ERROR_CODES.ENTITY_NOT_FOUND` for an unknown module (REQ-POL-GET-03).
- Parameter info is joined from the parameter definitions and sorted by `naturalId` (REQ-POL-GET-06).
- **Gap fix (REQ-POL-GET-05):** `resolveCkvModuleSystemId` falls back to the session overlay, so CKVs created in the session are found.

### 6.3 Read models and mapping

- `ParamInfoReadModel {systemId, naturalId, name, description?}` is new in `tuning-config-read-model.ts`.
- `CkvReadModel` / `TkvReadModel` get an optional `supportedParameters`. It is optional because calibration read paths do not fill it.
- `mapCkv` / `mapTkv` / `mapParamInfo` (`spf-module/query/spf-module-dto.ts`) map it, defaulting to `[]`. On the wire each entry is `{systemId: string, naturalId, name, description}`.

### 6.4 New queries

| Endpoint | Query / handler | Response |
|---|---|---|
| GET `/:id/ckv-parameters` | `GetCkvParametersQuery` → `getModuleCkvPolicy` | `CkvParametersResponseDto {parameters}` |
| GET `/:id/tkv-parameters` | `GetTkvParametersQuery` → all module TKVs (`getModuleTags`, `CONFIGURATION_INCLUDES.Summary`), flattened across tags | `TkvParametersResponseDto {tkvParameters}` |

- Both live in `spf-module/get-ckv-parameters/` and `spf-module/get-tkv-parameters/` and are registered in `QueryHandlerRegistry`.
- A missing module gives 404.
- The DTOs follow the Option-2 pattern: a Zod schema plus mapper in the core dto file, with the controller as a passthrough.

---

## 7. Data flow: POST /ckvs on a module with no policy

```
AddCkvsHandler
  ├─ validate module
  ├─ uow.startTransaction()
  ├─ resolveCkvSeedParams
  │    ├─ moduleRepo.getCkvPolicy(m)           → []   (fetcher: base ∅ + overlay ∅)
  │    ├─ defRepo.getParameterDefinitions(def) → filter isCalibratable → [P1,P2]
  │    └─ moduleRepo.addCkvPolicyParams(m,[P1,P2])
  │          → edit_actions CREATE CkvSupportedParameter ×2 (aggregateId=m, groupId=g)
  ├─ delete zero CKV (if any)                  → DELETE Ckv/CkvValues/CkvParameterPayload
  ├─ for each new CKV: createCkv + buildDefaultPayloads([P1,P2])
  └─ uow.commit()
GET /spf-modules?include=ckvs  → each CKV.supportedParameters = [P1,P2] (overlay)
POST apply-changes             → fixed-order executor inserts CkvSupportedParameter after SpfModule, before Ckv
```

---

## 8. Key-config API impact matrix

| API | Change |
|---|---|
| GET `/spf-modules?include=ckvs\|tags` | `supportedParameters` populated (§6.3) |
| GET `/ckv-parameters`, GET `/tkv-parameters` | Implemented (§6.4) |
| POST/DELETE `/ckvs` | Seed / restore from policy (§5.3) |
| POST/DELETE `/ckv-parameters` | Policy maintenance, calibratable gate, empty-policy collapse |
| POST `/tkv-parameters` | Response now populated |
| DELETE `/tkv-parameters` | Empty-TKV deletion + `removedTkvSystemIds` |
| POST `/spf-modules`, DELETE `/:id` | Seed / delete policy |
| POST/DELETE `/tkvs`, POST/DELETE `/tags` | No change (derived TKV policy) |
| GET/PUT `/cal-data`, `/tag-data` | No change (payload updates only) |
| Subsystem `filtered-keys`, key/tag definitions | No change |
| VCPM CKV APIs | Out of scope (separate tables) |
| Driver module `CkvTuningConfigDto` | Out of scope; `supportedParameters` should become an array when implemented |
| Download / export | No change (D7) |

---

## 9. Error handling and Result contract

The handlers keep the existing best-effort batch contract from [ckv-tkv-write-apis-design.md §9](ckv-tkv-write-apis-design.md):
- per-item issues (`notFound`, plus the new `notCalibratable`) go into the result;
- unexpected errors roll back the UoW;
- a policy write failure is unexpected and rolls back with the CKV writes (REQ-POL-XC-01);
- the GET handlers raise 404 for an unknown module.

---

## 10. Verification (as built)

| Layer | Spec | REQ |
|---|---|---|
| Core unit | `domain/entities/usecase-data/module/ckv-policy.spec.ts`: union, mismatches, empty | UP-01, UP-03 |
| Core unit | `upload-file/services/ckv-policy-upload-issues.spec.ts`: `applyDerivedCkvPolicy`, ARC-MOD-006 text/refs/fix, zero CKV, systemId fallback, empty policy | UP-01…03, VAL-01, VAL-03 |
| Core unit | `domain/validation/rules/ckv-params-common.rule.spec.ts`, `validation-rule-templates.spec.ts`, `validate-file.handler.spec.ts` | VAL-02…04 |
| Core unit | Handler specs: add-ckvs, remove-ckvs, add-ckv-parameters (+ `add-ckv-parameters.command.spec.ts`), remove-ckv-parameters, create-module, remove-tkv-parameters | CKV-01…08, TKV-03/04, XC-02 |
| API unit | `fix-command-dispatcher.spec.ts`: `AddCkvParametersCommand` built from the fix payload | VAL-03 |
| Persistence integration | `bulk-import/spf-module-ckv.spec.ts`: policy rows inserted, skip on failed module | UP-04 |
| Persistence integration | `fetchers/ckv-supported-parameter-fetcher.spec.ts`: base + CREATE + DELETE + collapse | DB-03, GET-05 |
| Persistence integration | `module-ckv-cal-data.repository.spec.ts` (CKV policy block); `find-modules-by-file.spec.ts` | DB-03, CKV-09, VAL-02 |
| Persistence unit + integration | `fixed-order-executor.spec.ts` (ordering); `typeorm-apply-discard-changes.service.spec.ts` (commit) | DB-03 |
| API e2e | `spf-module/ckv-tkv-policy.e2e-spec.ts`: policy on every CKV = GET ckv-parameters; 404s; tkv-parameters shape; remove → re-add → commit → re-GET | GET-01, GET-03, GET-04, CKV-05/06, XC-01 |
| API e2e | `spf-module/query-spf-modules.e2e-spec.ts`: `supportedParameters` entries use `systemId` | GET-01 |

**Not covered by e2e:** there is no fixture with mismatched CKVs, so the upload warning and validate-file → apply-fix flow are covered only by the unit tests above. The HRF lane (UP-05) is deferred.

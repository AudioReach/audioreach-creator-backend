# Requirements: CKV / TKV Parameter Tool Policy

Design: [../design/ckv-tkv-tool-policy-design.md](../design/ckv-tkv-tool-policy-design.md)

## Scope

These requirements make the set of parameters that a module instance supports under its calibration key vectors (CKVs) and tag key vectors (TKVs) **explicit, validated, and visible to the client**.

Today that set is implicit. It is just the `ckv_parameter_payload` / `tkv_parameter_payload` rows that happen to exist. As a result:

- `add-ckvs` copies its parameters from the first existing CKV (`TODO: cache this in db`).
- Upload never checks that every CKV of a module has the same parameters.
- `supportedParameters` in the key-config GET responses is always `[]`.
- GET `/ckv-parameters` and GET `/tkv-parameters` are `NotImplementedException` stubs.

**Affected endpoints** (all under `/arc-api/v1/projects/:projectId/spf-modules`):

| Endpoint | Impact |
|---|---|
| `GET /` (`include=ckvs`, `include=tags`) | `supportedParameters` populated |
| `GET /:id/ckv-parameters` | Implemented (returns CKV policy) |
| `GET /:id/tkv-parameters` | Implemented (returns per-TKV policy) |
| `POST /:id/ckvs`, `DELETE /:id/ckvs` | Seed from / preserve CKV policy |
| `POST /:id/ckv-parameters` | Add parameters to all CKVs |
| `DELETE /:id/ckv-parameters` | Remove selected parameters from all CKVs |
| `POST /:id/tags/:tagId/tkvs` | Response reflects derived TKV policy |
| `DELETE …/tkvs/:tkvSystemId` | Removes one TKV and returns its system ID |
| `DELETE /:id/tags/:tagSystemId` | Removes one tag and its TKVs, and returns the tag system ID |
| `PUT /:id/tkv-parameters` | Replaces parameter lists for specified TKVs and deletes empty TKVs |
| `POST /` (create module), `DELETE /:id` | Seed / delete CKV policy |
| `POST /projects/offline/upload-files` | Derives CKV policy, raises mismatch warnings |
| Validate file (SaveFile rule group) | New CKV-parameter consistency rule |

**Reference source:** the C# QACT behaviour in [requirements-module-ckv-tkv.md](requirements-module-ckv-tkv.md): `UpdatePidCkvPolicy` (§2.7), `UpdatePidTkvPolicy` (§2.8), and cross-cutting note CI-05 ("PID policy is stored implicitly as 'PID present in `ParamDataStates`'").

**Builds on:** [requirements-ckv-tkv-write-apis.md](requirements-ckv-tkv-write-apis.md). Requirements that this document supersedes are listed in [Superseded requirements](#superseded-requirements).

---

## Glossary

| Term | Meaning |
|---|---|
| Tool policy | `toolPolicies` on a parameter definition (`CALIBRATION`, `RTC`, `RTC_READONLY`, `RTM`, …). It comes from the AWSP. |
| Calibratable parameter | A parameter whose definition `toolPolicies` include `CALIBRATION`. |
| CKV policy | The set of calibratable parameters a **module instance** supports under its CKVs. One set per module instance, which every CKV of the module (zero CKV included) should carry. |
| TKV policy | The set of parameters a **single TKV** supports. It is per TKV and derived from that TKV's payload rows. |
| Zero CKV | The CKV with no key-value pairs (`valueDefinitionSystemIds: []`). Present only when the module has no keyed CKV. |
| Keyed CKV | A CKV with at least one key-value pair. |
| Overlay | Pending edit actions of the active session applied over the committed base tables when reading. |

---

## 1. Storage

### REQ-POL-DB-01: Persisted CKV policy
The CKV policy for each module instance is stored as a first-class relation `(moduleInstance, parameterDefinition)`. Each parameter appears at most once per module.

### REQ-POL-DB-02: Referential integrity
Deleting a module instance or a parameter definition removes its CKV policy rows (cascade).

### REQ-POL-DB-03: Edit-session semantics
All runtime changes to the CKV policy are staged as edit actions in the active session. Like the other CKV tables, they:
- are visible through the overlay before commit;
- are applied on commit (apply-changes);
- are dropped on discard.

### REQ-POL-DB-04: TKV policy not stored
The TKV policy is not stored separately. It is always derived from the TKV's (overlaid) `tkv_parameter_payload` rows.

### REQ-POL-DB-05: No file-format change
The CKV policy is not written to AWSP, ACDB, or HRF exports. It is re-derived on every upload (REQ-POL-UP-01).

---

## 2. Upload derivation

### REQ-POL-UP-01: Derive CKV policy as union
During upload, the CKV policy of each module instance is the **union** of parameters across all of the module's CKVs from the calibration data (ACDB, or HRF module calibration).

### REQ-POL-UP-02: Payloads are not modified
Upload does not add, remove, or default-fill payloads to make CKVs consistent. Calibration data is loaded as found.

### REQ-POL-UP-03: Module with no CKVs
A module instance with no CKVs in the calibration data gets an empty CKV policy. Upload does not invent a zero CKV or policy rows.

### REQ-POL-UP-04: Persist with the module
CKV policy rows are inserted in the same bulk import as the module's CKVs and payloads. Policy rows depend only on the module row:
- if the module's own insert fails, its policy rows are skipped (existing skip-set semantics);
- a failed CKV insert does **not** skip the policy, because the policy describes the module, not one CKV;
- a policy row that fails to insert is reported against its module as data loss, and the module's other data stays.

### REQ-POL-UP-05: All upload lanes
REQ-POL-UP-01…04 apply to every upload lane that produces module calibration data (ACDB + AWSP, HRF).

> **Status:** implemented for ACDB + AWSP. The HRF import lane does not exist yet. When it is built, it must call the same `applyDerivedCkvPolicy` helper and `buildCkvPolicyUploadIssues` (design §3.3).

---

## 3. Validation

### REQ-POL-VAL-01: Upload warning for non-common parameters
For each CKV whose parameter set differs from the module's CKV policy, upload raises one **Warning**:
- impacted entity: the module instance;
- related entity: the CKV (its key-value pairs rendered by name);
- parameters: the names of the policy parameters missing from that CKV.

Upload still succeeds.

### REQ-POL-VAL-02: SaveFile rule
A validation rule in the SaveFile group (alongside ARC-MOD-005 Zero-CKV mix) reports the same condition, using the same issue code, against the committed file state. This matches every other SaveFile rule: the validation query repository reads base tables only. Every CKV of a module (zero CKV included) must carry exactly the CKV policy parameters. A module whose policy is empty is skipped, since there is no list to compare against.

### REQ-POL-VAL-03: Fix option
The issue offers a fix option, "Add the missing parameters to the CKVs of Module …". It runs `AddCkvParametersCommand` with the missing policy parameters. That command adds default payloads (`serializeDefaultParameterData`) to every CKV of the module that lacks them, the affected CKV included. The same command backs POST `/ckv-parameters`.

Parameters a CKV carries **outside** the policy (drift) are reported in the same issue but have no fix option.

### REQ-POL-VAL-04: Readable messages
The message shows the module instance, CKV, and parameters by name and natural id, never by systemId alone (issue-framework rule).

---

## 4. Read APIs

### REQ-POL-GET-01: CKV supportedParameters
In `GET /spf-modules?include=ckvs`, every CKV's `supportedParameters` is the module's **CKV policy** with the overlay applied. Each entry has `{systemId, naturalId, name, description}`.

### REQ-POL-GET-02: TKV supportedParameters
In `GET /spf-modules?include=tags`, every TKV's `supportedParameters` is that TKV's derived TKV policy (overlaid payload rows, joined with parameter definitions).

### REQ-POL-GET-03: GET /ckv-parameters
Returns `CkvParametersResponseDto { parameters }`, which is the module's overlaid CKV policy. It returns 404 if the module does not exist.

### REQ-POL-GET-04: GET /tkv-parameters
Returns `TkvParametersResponseDto { tkvParameters: [{tkvSystemId, parameters}] }` for every TKV of the module (across all tags), using the overlay. It returns 404 if the module does not exist.

### REQ-POL-GET-05: Session-created entities
The read APIs reflect CKVs, TKVs, and policy rows created in the current session, not only committed rows.

### REQ-POL-GET-06: Ordering
Parameter lists are ordered by parameter natural id, ascending.

---

## 5. CKV write APIs

### REQ-POL-CKV-01: POST /ckvs: seed from policy
New CKVs are seeded with default payloads for exactly the module's overlaid CKV policy. Parameters are no longer inherited from an existing CKV.

### REQ-POL-CKV-02: POST /ckvs: first CKV
If the module's CKV policy is empty, the handler does two things in the same transaction and edit-action group:
- stages CKV policy rows for every calibratable parameter of the module definition;
- seeds the new CKVs from that set.

### REQ-POL-CKV-03: DELETE /ckvs: policy preserved
Removing CKVs never changes the CKV policy. Removing the last CKV leaves the module with no CKVs; DELETE /ckvs does not create a replacement zero CKV.

### REQ-POL-CKV-04: Internal AddCkvParametersCommand: calibratable only
Each requested parameter must belong to the module definition and be calibratable. Otherwise a per-parameter issue is returned and the parameter is skipped (best-effort batch).

### REQ-POL-CKV-05: POST /ckv-parameters: add missing payloads
For each requested calibratable parameter, add it to the module policy and add a default payload to every CKV that lacks one, keyed and zero alike. Preserve existing payloads. If at least one valid parameter is accepted and the module has no CKVs, create a zero CKV and seed it with defaults for the accepted parameters. The operation is idempotent and is also used by the validation fix.

### REQ-POL-CKV-06: DELETE /ckv-parameters: remove selected parameters everywhere
Every requested parameter is removed from the CKV policy and from every CKV of the module, the zero CKV included.

### REQ-POL-CKV-07: DELETE /ckv-parameters: CKV cleanup
If the requested removals empty the module policy, every CKV is deleted, the zero CKV included, and no replacement zero CKV is created. A later POST creates a zero CKV when it adds at least one valid parameter. If the policy remains non-empty, delete keyed CKVs left without payloads; if no CKV remains, create a zero CKV seeded from the remaining policy.

### REQ-POL-CKV-08: Create module
Creating a module instance stages a CKV policy containing every calibratable parameter of its definition. The initial zero CKV is seeded from that policy.

### REQ-POL-CKV-09: Delete module
Deleting a module instance stages deletion of its CKV policy rows together with its CKVs.

### REQ-POL-CKV-10: Cal-data writes unaffected
`PUT /cal-data/:ckvSystemId` only updates existing payloads and does not change the CKV policy.

---

## 6. TKV write APIs

### REQ-POL-TKV-01: Derived policy
The TKV policy is the TKV's parameter payload set. The existing TKV writes (POST/DELETE tkvs, PUT tkv-parameters, DELETE tags) need no policy bookkeeping beyond their payload edits.

### REQ-POL-TKV-02: PUT /tkv-parameters replaces selected TKV parameter lists
Each update contains the complete desired parameter list for one TKV. Existing payloads for listed parameters are preserved, missing parameters are added with default data, and omitted parameters are removed. TKVs omitted from `updates` are unchanged. Any TKV response that carries `supportedParameters` reflects the derived policy.

### REQ-POL-TKV-03: PUT /tkv-parameters: empty TKV deletion
If an update has an empty desired parameter list, the TKV and its key values are deleted. Its tag association stays as a bare tag (REQ-RTV-04).

### REQ-POL-TKV-04: PUT /tkv-parameters: response
The response reports added and removed parameter IDs per updated TKV, plus `removedTkvSystemIds` for TKVs deleted under REQ-POL-TKV-03 (an empty array if none).

---

## Cross-cutting

### REQ-POL-XC-01: Atomicity
Every policy change happens in the same unit of work and edit-action group (`groupId`) as the CKV/payload changes that caused it.

### REQ-POL-XC-02: Calibratable filter
A parameter is calibratable when its definition's `toolPolicies` contain `CALIBRATION`. This single predicate is used for create-module, first-CKV seeding, and REQ-POL-CKV-04.

---

## Superseded requirements

| Existing requirement ([requirements-ckv-tkv-write-apis.md](requirements-ckv-tkv-write-apis.md)) | Superseded by | Change |
|---|---|---|
| REQ-PARAMLIST-01 (CKV param list read from an existing CKV) | REQ-POL-CKV-01 | Read from the CKV policy instead. |
| REQ-PARAMLIST-02 (all CALIBRATION params when no keyed CKV) | REQ-POL-CKV-02 / -03 | Used only when the policy is empty. |
| REQ-RCK-04 (zero CKV re-seeded after final CKV deletion) | REQ-POL-CKV-03 | No replacement CKV is created; the module remains without CKVs. |
| REQ-ACP-02 (parameter validation) | REQ-POL-CKV-04 | Adds the calibratable check. |
| REQ-DCP-02 (remove from non-zero CKVs only) | REQ-POL-CKV-06 | The zero CKV is included. |
| REQ-DCP-03 (empty CKV collapse + zero-CKV restore with CALIBRATION params) | REQ-POL-CKV-07 | Collapse is driven by an empty policy; no CKV remains, the zero CKV included. |
| REQ-PTP-01..04 (replace parameters for specified TKVs) | REQ-POL-TKV-02..04 | One PUT reconciles each listed TKV to its desired parameter list. |

## C# discrepancies resolved

| C# ref | Resolution |
|---|---|
| D-04 (`UpdatePidCkvPolicy(true)` may create a zero CKV alongside populated CKVs) | REQ-POL-CKV-05 creates a zero CKV only when the module has no CKV. |
| D-05 (duplicated `CALIBRATION_AND_RTC` filter) | REQ-POL-XC-02 defines a single calibratable predicate. |
| CI-05 (policy implicit in `ParamDataStates`) | The CKV policy is made explicit (REQ-POL-DB-01). The TKV policy stays implicit by design (REQ-POL-DB-04). |

## Out of scope

- VCPM CKVs (`/subgraphs/:id/vcpm-ckv*`). These use separate `VcpmCkv*` tables, and a similar policy can follow later.
- `CkvTuningConfigDto` (driver-module response). Its `supportedParameters` is typed as a single object; it should become an array when `getDriverModules` is implemented.
- Persisting the policy in export formats (REQ-POL-DB-05).

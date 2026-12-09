<!--
 Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 SPDX-License-Identifier: BSD-3-Clause
-->

# CREATE-Then-DELETE State Management: Problem and Design Options

**Status:** Superseded decision record — Approach C selected for the current release

**Date:** 2026-10-09

**Audience:** Engineers reviewing the edit-session storage model without prior context

**Decision:** The frozen requirements in `../requirements/current-state-and-future-undo-requirements.md` select current-state-only pending storage now and a separate future undo extension. This document is retained as option-analysis history; its “decision pending” and retained-history assumptions are no longer authoritative.

**Related documents:**

- Requirements currently frozen with server-side history support: `../requirements/create-delete-cancellation-requirements.md`
- General edit framework: `../overall-design.md`
- Existing edit requirements: `../requirements.md`
- Module deletion requirements: `../../module-write/requirements/delete-module-requirements.md`

**Authority for this decision:** `../requirements/current-state-and-future-undo-requirements.md` takes precedence over this options paper and the older CREATE-then-DELETE retained-history requirements. The module deletion requirements remain authoritative for which owned and related rows belong to that operation's cascade.

---

## 1. Purpose of This Document

This document captures an unresolved architecture decision for pending edits. It explains:

1. the CREATE-then-DELETE problem;
2. why the current representation is ambiguous for overlay, commit, and future undo/redo;
3. the behavior shared by any correct solution;
4. three possible approaches:
   - **Approach A:** enhance the current `validUntil` model;
   - **Approach B:** introduce an explicit current-action frontier;
   - **Approach C:** remove backend edit history and server-side undo/redo support;
5. the trade-offs and decision criteria.

This paper did not originally select an option. The later frozen requirements named above selected Approach C for the current release; the analysis is retained so the rationale and rejected alternatives remain available.

---

## 2. Terminology

### 2.1 Target

A target is one concrete persistence row identified by:

```text
(sessionId, targetTable, targetSystemId)
```

Examples:

```text
(session 7, SpfModule, 50)
(session 7, Node, 50)
(session 7, DataPort, 70)
(session 7, ModuleCkv, 80)
```

The target is the boundary at which row lifecycle is evaluated. It is not an aggregate boundary.

### 2.2 Aggregate scope

`aggregateId` groups a root and its owned rows for efficient reads. For example, a module aggregate may include its Node, DataPorts, ControlPorts, CKV/TKV rows, and other module-owned records.

Aggregate scope answers:

> Which pending rows should be fetched together?

It does not answer whether an individual target was originally committed or created during the session.

### 2.3 API-call group

`groupId` identifies all edit actions produced by one API call. A module deletion may produce DELETE or UPDATE actions across many tables, all sharing one `groupId`.

Group identity is the atomic boundary intended for client-managed undo/redo.

### 2.4 Field slot

An entity may have several simultaneously effective pending field changes. `fieldPath` identifies an independently replaceable slot, such as:

```text
alias
instanceId
elements[gain]
null              // accumulator slot in the current design
$                 // currently used for whole-entity CREATE/replacement
```

### 2.5 Baseline

The baseline records whether the target existed in committed storage when the session first touched it:

```text
PRESENT(baseVersion)
ABSENT(originCreateChangeId)
```

Baseline presence is different from current database presence. A target that was originally PRESENT but later disappears externally is a conflict, not a session-created cancellation.

### 2.6 Effective pending state

The effective pending state is what the user should see after committed data and current pending actions are combined.

### 2.7 Historical action

A historical action is retained for undo, redo, diagnostics, or audit, but no longer determines the current effective pending state.

---

## 3. Current Implementation

### 3.1 `edit_actions`

The current schema is defined in:

```text
packages/infrastructure/persistence/src/persistence-typeorm-sqllite/
  entity-schema/edit-session/edit-action.schema.ts
```

Relevant columns include:

```text
changeId
sessionId
aggregateId
targetTable
targetSystemId
operation            CREATE | UPDATE | DELETE
fieldPath
newValue
source
changeStatus         STAGED | UNSTAGED
groupId
linkedEntityGroupId
createdAt
validUntil
```

The current convention is:

```text
validUntil IS NULL      => current action for that field slot
validUntil IS NOT NULL  => superseded historical action
```

Partial indexes enforce at most one current row per target and field path. The normal active key includes `(sessionId, targetTable, targetSystemId, fieldPath)`. A separate partial index on `(sessionId, targetTable, targetSystemId)` handles `fieldPath IS NULL` because SQLite treats NULL values as distinct in unique indexes.

### 3.2 Current writer behavior

`PendingChangeWriter.writeCreate()` writes:

```text
operation = CREATE
fieldPath = "$"
validUntil = NULL
```

`PendingChangeWriter.writeDelete()` currently:

1. supersedes only the target's current `fieldPath = null` row;
2. inserts:

```text
operation = DELETE
fieldPath = null
validUntil = NULL
```

Consequently, a CREATE at `"$"`, scalar UPDATE rows, and a DELETE at `null` may all remain current simultaneously.

### 3.3 Current active-action queries

`EditActionsQueryService` defines current pending data as rows satisfying:

```sql
valid_until IS NULL
```

This predicate is used by aggregate, table, source, and current-slot queries. Session cleanup and staged-count operations also rely on the same definition.

### 3.4 Current overlay behavior

`OverlayMergeImpl`:

1. starts from a committed row, or an empty row for a pending CREATE;
2. sorts pending rows by `createdAt`, then `changeId`;
3. applies CREATE and UPDATE actions;
4. returns a tombstone when it encounters DELETE.

For a session-created entity, this can appear to work because both CREATE and DELETE may remain current: overlay applies CREATE and then encounters DELETE. However, the correctness depends on retaining and ordering actions that are semantically no longer current.

### 3.5 Current baseline limitation

`session_entity_versions` currently stores only:

```text
(sessionId, targetSystemId, baseVersion)
```

It cannot represent:

- the target table;
- an explicitly absent baseline;
- the originating CREATE action.

A missing version row is therefore ambiguous. It may mean:

- the target was created during the session;
- the table has no version column;
- version capture was skipped;
- the edit history is corrupted.

### 3.6 Commit and undo status

General commit, stage/unstage, discard, and undo/redo behavior is not yet implemented end to end. The corresponding project controller endpoints are still stubs. This means the persistence model can still be changed before commit and undo behavior becomes entrenched.

---

## 4. The Problem

Assume a user performs these operations in one session:

```text
G1: Add Module
G2: Rename Module
G3: Delete Module
```

The module and its owned rows have never been inserted into their committed entity tables.

The history for one target might be:

```text
A1: CREATE Module:50 { alias: "M1" }
A2: UPDATE Module:50 alias = "M2"
A3: DELETE Module:50
```

The required effective result is simple:

```text
Before session: module absent
After G1/G2/G3: module absent
Net committed mutation: none
```

The implementation problem is not merely hiding the module from a GET response. The framework must answer four different questions consistently.

### 4.1 Read overlay

Should the module appear in effective session state?

```text
No.
```

The same answer must apply to single-row reads, collections, aggregate reads, relationship traversal, existence validation, and occupancy calculations.

### 4.2 Commit

Should commit execute DELETE against `spf_modules`?

```text
No. The row was never inserted.
```

Blindly replaying the latest DELETE would target a row that does not exist.

### 4.3 Conflict classification

Does a missing committed row mean cancellation?

```text
Not necessarily.
```

The framework must distinguish:

1. expected CREATE-then-DELETE cancellation;
2. deletion of an originally committed row;
3. an originally committed row that disappeared externally;
4. a malformed DELETE with no baseline and no preceding CREATE.

### 4.4 Undo/redo

If undo is supported, undoing G3 should restore the exact state immediately before deletion:

```text
Module:50 exists in pending state with alias "M2"
```

For Delete Module, the same restoration must cover every row affected by the API call, including owned rows and cascade-selected relationships.

---

## 5. Target Outcomes When Backend Undo History Is Retained

The frozen CREATE-then-DELETE requirements currently expect the following reduction model:

| Baseline | Current effective state | Commit result |
|---|---|---|
| ABSENT | PRESENT | INSERT |
| ABSENT | ABSENT after pending DELETE | No-op |
| PRESENT(version) | PRESENT with changes | UPDATE |
| PRESENT(version) | ABSENT after pending DELETE | DELETE |

For a valid cancellation:

```text
baseline = ABSENT(originCreate=A1)
current effective state = ABSENT because of A3
A3 has valid lineage back to A1
committed table still has no row for the target
```

Commit must:

- perform no entity-table write;
- perform no optimistic-version comparison for the session-created target;
- remove the consumed pending chain after successful commit;
- record zero applied mutations for that target.

---

## 6. Requirements Shared by Approaches A and B

Approaches A and B differ primarily in how they identify current actions. They share most of the difficult requirements.

### 6.1 Explicit baseline state

Both require replacing or expanding `session_entity_versions` into a target-qualified baseline table, conceptually:

```text
session_entity_baselines
────────────────────────────────────────────────────
session_id
target_table
target_system_id
baseline_state             PRESENT | ABSENT
base_version               nullable
origin_create_change_id    nullable
```

The key must include `targetTable`; different tables may reuse the same numeric system ID.

Examples:

| Session | Target | Baseline | Version | Origin CREATE |
|---:|---|---|---:|---:|
| 7 | Module:50 | ABSENT | — | 101 |
| 7 | Module:60 | PRESENT | 4 | — |

### 6.2 Target-wide DELETE

A whole-entity DELETE must dominate every current field slot for the target. It cannot supersede only `fieldPath = null`.

Before DELETE:

```text
CREATE anchor
alias UPDATE
instanceId UPDATE
```

After DELETE, none of those actions may remain independently current or committable.

### 6.3 Replacement lineage

Both approaches need a durable record of exactly what a replacement displaced:

```text
edit_action_replacements
────────────────────────────────
replacing_change_id
replaced_change_id
replaced_slot_key       // only needed if the slot cannot be derived unambiguously
```

Example:

| Replacing action | Replaced action |
|---:|---:|
| DELETE 103 | CREATE 101 |
| DELETE 103 | UPDATE 102 |

Using timestamp equality to infer this set is fragile. Explicit lineage is safer for undo, redo, integrity checks, and diagnostics.

Under strict LIFO, each replaced action already carries its target, field path, status, group, and creation order. The replacement edge may therefore remain compact if those fields identify the displaced slot unambiguously. A group undo must process its actions in reverse action order and restore the complete displaced set in one transaction. If slot identity cannot be reconstructed from the action itself, lineage must store it explicitly.

### 6.4 Baseline-to-effective commit reduction

Neither approach should commit by blindly replaying all STAGED history. Commit must first identify the current effective state and compare it with the baseline.

### 6.5 Transactional group transitions

For a multi-row API call, action creation, current-state replacement, baseline capture, and lineage recording must succeed or fail in one transaction.

### 6.6 Corruption and conflict checks

After the selected design begins writing an explicit baseline row for every first-touched target, both approaches must classify:

- `ABSENT + valid CREATE lineage + current DELETE` as expected cancellation;
- `PRESENT(version) + matching committed row + current DELETE` as real deletion;
- `PRESENT + missing or changed committed row` as conflict;
- `ABSENT + no valid CREATE lineage + current DELETE` as inconsistent history;
- missing baseline metadata as inconsistent history.

Under the current schema, a missing `session_entity_versions` row remains ambiguous and must not yet be treated as corruption. That classification becomes valid only after explicit baseline capture is an enforced invariant.

---

## 7. Approach A — Enhanced `validUntil`

### 7.1 Summary

Approach A keeps the existing model:

```text
validUntil IS NULL      => current
validUntil IS NOT NULL  => historical
```

It corrects DELETE so that DELETE supersedes every current action for the target, not only one field slot.

### 7.2 Schema

Approach A keeps `validUntil` and the existing active-row indexes. It adds:

1. `session_entity_baselines`;
2. `edit_action_replacements` or equivalent explicit lineage.

No separate current-state table is introduced.

### 7.3 CREATE and UPDATE example

After CREATE and rename:

| Action | Operation | Slot | validUntil |
|---:|---|---|---|
| 101 | CREATE | `$` | NULL |
| 102 | UPDATE | `alias` | NULL |

Both are current because CREATE supplies the pending row and UPDATE supplies its latest alias.

### 7.4 DELETE transition

Recording DELETE 103 performs one transaction:

1. load all current actions for `(session 7, Module, 50)`;
2. set `validUntil` on actions 101 and 102;
3. insert lineage `103 → 101` and `103 → 102`;
4. insert DELETE 103 with `validUntil = NULL`.

Result:

| Action | Operation | validUntil |
|---:|---|---|
| 101 | CREATE | delete transition time |
| 102 | UPDATE | delete transition time |
| 103 | DELETE | NULL |

DELETE must remain current. If DELETE were also timestamped immediately, the target would have no current action. That would hide the target, but commit, Stage/Unstage, pending summaries, and undo would have no explicit current cancellation to operate on.

DELETE is a target-scoped terminal action because of its `operation`, regardless of the field path used to store it. Once effective DELETE is current, another DELETE or an UPDATE against that target must fail existing effective-state existence validation. CREATE with the same target identity must also be rejected unless a future design explicitly introduces restoration/resurrection semantics.

### 7.5 Overlay

Existing active queries continue to use:

```sql
WHERE valid_until IS NULL
```

For this target, overlay receives only DELETE 103 and omits the entity. Historical CREATE/UPDATE actions are not loaded during normal reads.

### 7.6 Commit

Commit sees current DELETE 103 and baseline `ABSENT(originCreate=101)`.

It verifies lineage from 103 to 101 and confirms that no committed row unexpectedly exists. It then reduces:

```text
ABSENT baseline → ABSENT effective state = no-op
```

For baseline `PRESENT(version=4)`, the same current DELETE becomes a physical DELETE after optimistic-version validation.

### 7.7 Future undo/redo

Undo DELETE 103:

```text
DELETE 103   validUntil = undo time
CREATE 101   validUntil = NULL
UPDATE 102   validUntil = NULL
```

Redo DELETE 103 reverses those activations.

For an API-call group, undo processes that group's actions in reverse `changeId` order, restores all replacement edges atomically, and preserves each restored action's stored status. This is sufficient only while the client respects strict LIFO and every write path uses the same transition service.

This can support strict client-managed LIFO. However, `validUntil` becomes a reversible activation marker rather than a permanent historical validity interval.

### 7.8 Staging

Stage/Unstage and commit operate only on current rows where `validUntil IS NULL`.

If a prior CREATE was STAGED but a current DELETE is UNSTAGED:

- overlay remains absent because overlay includes both statuses;
- CREATE cannot commit because it is historical;
- DELETE does not commit because it is UNSTAGED;
- undoing DELETE restores CREATE and its stored status.

### 7.9 Aggregate deletion

Delete Module still records actions for each selected target row. For every target, Approach A bulk-expires its current actions and inserts a current DELETE. All actions produced by the API call share one `groupId`.

The framework does not hard-code module ownership into `validUntil`; domain deletion services remain responsible for selecting children and relationships.

### 7.10 Advantages

- Preserves current `validUntil IS NULL` query contracts.
- Preserves existing partial active indexes.
- Minimizes changes to overlay fetchers and repositories.
- Normal reads require no additional join.
- Can fit strict LIFO undo when complete lineage, reverse group ordering, status preservation, and atomic transition rules are enforced.
- Provides a straightforward migration path from current code.

### 7.11 Disadvantages

- Undo/redo mutates historical rows by reopening them.
- `validUntil` no longer represents one immutable validity interval.
- Branching history, non-LIFO undo, and arbitrary undo-to-point are more difficult.
- A whole-target invariant must be enforced transactionally: current DELETE must not coexist with other current slots.
- Correctness remains distributed between row timestamps, lineage, baseline metadata, and application logic.

### 7.12 Existing-code impact

Approach A can retain most of:

- `EditActionsQueryService` active queries;
- session staged counts and cleanup predicates;
- active-row indexes;
- `OverlayMerge`'s input contract.

Primary changes are concentrated in:

- `PendingChangeWriter.writeDelete()`;
- target-wide supersession logic;
- baseline persistence;
- lineage persistence;
- future commit reduction;
- future undo activation changes.

---

## 8. Approach B — Explicit Frontier

### 8.1 Summary

Approach B separates retained action content from the current working state:

```text
edit_actions   = action history/content
edit_frontier  = pointers to actions that currently determine effective state
```

The frontier answers:

> Of all actions retained for this session, which actions currently count?

### 8.2 Target and slot boundary

The frontier operates per target row, not per aggregate:

```text
(sessionId, targetTable, targetSystemId, slotKey)
```

Example slots:

```text
@entity          CREATE or DELETE lifecycle
alias            alias update
instanceId       instance ID update
@accumulator     whole-row accumulator update
elements[gain]   structured element update
```

`aggregateId` remains only a query scope. `groupId` remains API-call atomicity.

### 8.3 Schema

Conceptually:

```text
edit_frontier
────────────────────────────────────────────────────
session_id
target_table
target_system_id
slot_key
change_id
```

The primary or unique key is:

```text
(sessionId, targetTable, targetSystemId, slotKey)
```

Approach B also requires the same baseline and lineage structures as Approach A.

To avoid two sources of truth, `validUntil` should no longer define currentness. It should be removed or explicitly retired from active-state semantics.

Action payload and provenance can remain append-only. `changeStatus` is selection metadata and may remain mutable on the action row or move to a separate mutable state representation; that is a secondary design decision.

### 8.4 CREATE and UPDATE example

Actions:

| Action | Operation | Slot |
|---:|---|---|
| 101 | CREATE | `@entity` |
| 102 | UPDATE | `alias` |

Frontier:

| Target | Slot | Current action |
|---|---|---:|
| Module:50 | `@entity` | 101 |
| Module:50 | `alias` | 102 |

### 8.5 DELETE transition

Recording DELETE 103 performs one transaction:

1. load all frontier mappings for Module:50;
2. record lineage from 103 to actions 101 and 102;
3. remove those mappings;
4. add one terminal mapping:

```text
Module:50 / @entity → DELETE 103
```

The action rows do not change.

As in Approach A, DELETE is terminal for the target because of its operation. The transition service must remove every field mapping for the target, and effective-state validation must reject repeated DELETE, UPDATE-after-DELETE, and conflicting CREATE operations.

### 8.6 Overlay

Normal overlay queries obtain current actions by joining frontier mappings to actions:

```sql
FROM edit_frontier f
JOIN edit_actions a ON a.change_id = f.change_id
```

Overlay behavior is then:

| Frontier state | Effective result |
|---|---|
| `@entity → DELETE` | Entity absent |
| `@entity → CREATE` | Synthesize session-created entity |
| CREATE plus update slots | Synthesize CREATE and apply current updates |
| Update slots without lifecycle action | Start from committed row and apply updates |
| No frontier rows | Return committed row unchanged, or absence if no committed row |

History and replacement rows are not loaded for ordinary overlay reads.

### 8.7 Commit

Commit reduces baseline against the actions referenced by the frontier. Cancellation and corruption classification are identical to Approach A.

The frontier does not eliminate the need for baseline state, origin CREATE identity, lineage, optimistic concurrency, or target-wide validation.

### 8.8 Future undo/redo

Undo DELETE 103 changes pointers:

```text
Frontier {DELETE 103} → {CREATE 101, UPDATE 102}
```

Redo restores:

```text
Frontier {CREATE 101, UPDATE 102} → {DELETE 103}
```

Historical action rows are not reopened or rewritten. This is easier to extend to server-authoritative cursors, branches, restore points, or undo-to-point.

### 8.9 Staging

Only actions referenced by the frontier are eligible as current work. Historical actions retain metadata but cannot commit independently.

Active-action query contracts can remain externally similar if `EditActionsQueryService` hides the frontier join and continues returning `EditActionRow[]`.

### 8.10 Aggregate deletion

Domain deletion services still enumerate affected targets. For each target, DELETE replaces all of that target's frontier mappings. All actions from one API call share a group.

The frontier does not remove cascade enumeration or domain-specific lifecycle decisions.

### 8.11 Advantages

- Clean separation between historical content and current state.
- Historical action content need not be mutated during undo/redo.
- Currentness is explicit and directly queryable.
- Easier foundation for branching, non-LIFO undo, restore points, and server-side cursors.
- Easier to compare a current projection against replayed history in model-based tests.
- Current-state corruption such as dangling pointers is explicit and diagnosable.

### 8.12 Disadvantages

- Adds a projection table that must remain transactionally consistent with actions and lineage.
- Requires replacing all `validUntil IS NULL` active-query semantics.
- Normal reads generally require an additional join or denormalized frontier indexes.
- Existing partial active indexes must be redesigned.
- Session staged counts, cleanup, source filtering, and current-slot lookups must become frontier-aware.
- Whole DELETE still requires target-wide mapping replacement and explicit lineage.
- The frontier can diverge from history if any write path bypasses the central transition service.

### 8.13 Existing-code impact

Approach B changes or substantially revises:

- `PendingChangeWriter.supersedeCurrent()`;
- `EditActionsQueryService` active methods;
- `findCurrentRow()`;
- session staged counts and cleanup;
- active uniqueness and query indexes;
- overlay action acquisition;
- every persistence path that assumes `validUntil IS NULL` means current.

The internal fold performed by `OverlayMerge` may remain largely reusable if the query layer supplies only frontier actions.

### 8.14 Is Approach B an audit table?

No. Approach B preserves action content during the active session, but it does not automatically record every frontier transition. If undo and redo move pointers without appending transition events, the sequence of those user operations is not an audit log.

Furthermore, current requirements clean consumed action history after commit. Long-term audit therefore requires a separate append-only table.

---

## 9. Future Lightweight Audit for Approaches A or B

If the future requirement is only to track user action order and validate undo sequencing, a lightweight audit can be added independently:

```text
edit_group_events
────────────────────────────────────────────────────
event_id
session_id
group_id
sequence_number
event_type       RECORDED | UNDONE | REDONE | COMMITTED | DISCARDED
actor_id
created_at
```

Example:

| Sequence | Group | Event |
|---:|---|---|
| 1 | G1 | RECORDED |
| 2 | G2 | RECORDED |
| 3 | G3 | RECORDED |
| 4 | G3 | UNDONE |
| 5 | G3 | REDONE |

This table tracks order but does not reconstruct data after `edit_actions` cleanup. Full long-term reconstruction would require retaining payloads, snapshots, or an immutable event archive, which is explicitly not the current audit goal.

Adding this lightweight audit later works with either A or B. It reduces the importance of using B solely for audit purposes.

---

## 10. Approach C — No Backend History or Server Undo/Redo

### 10.1 Summary

Approach C removes the requirement that the backend retain prior pending states for undo/redo. `edit_actions` stores only the current net pending work.

Superseded rows are deleted or overwritten instead of retained as historical versions.

This is a requirements change, not merely a different implementation of the currently frozen requirements.

### 10.2 Meaning of “remove versioning”

Two different concepts must not be conflated:

1. **Pending-edit history/versioning:** superseded CREATE/UPDATE/DELETE actions retained for undo.
2. **Optimistic concurrency versioning:** committed entity `version` captured so commit can reject external drift.

Approach C can remove pending-edit history while still retaining optimistic concurrency. Removing optimistic concurrency as well would permit lost updates and missed deletes and is not recommended.

The recommended interpretation of C is therefore:

```text
Remove pending-edit historical versions and server undo/redo.
Keep committed baseline/version checks for safe commit.
```

### 10.3 Storage model

Possible simplified state:

- `edit_actions` contains only current effective slots;
- there is no `validUntil` history;
- there is no replacement-lineage table;
- there is no frontier table because every stored action is current;
- baseline metadata remains only where needed for commit conflict detection.

### 10.4 CREATE and UPDATE

CREATE stores the pending full row. Subsequent updates either:

- update/merge the current CREATE payload; or
- replace the current action for the affected field slot.

Earlier values are discarded.

### 10.5 CREATE-then-DELETE

When DELETE targets an entity whose current pending state originated from an uncommitted CREATE:

1. remove all current pending actions for that target;
2. remove any now-unused baseline metadata;
3. do not insert DELETE.

For an originally committed target, capture-once optimistic-concurrency metadata must survive every rewrite of current pending state until commit or session end. Approach C removes pending history, not the original committed baseline. Baseline metadata may be removed immediately only for a target proven to have been created in the session and fully cancelled before commit.

The result is:

```text
No committed row
No pending row
No commit mutation
No backend undo information
```

For a target that existed in committed storage, DELETE replaces its pending updates and remains as current pending work with the captured base version.

### 10.6 Overlay

Overlay becomes straightforward:

- pending CREATE synthesizes a row;
- pending UPDATE overlays committed state;
- pending DELETE hides committed state;
- no pending action means committed state is unchanged.

A cancelled session-created entity has no pending action and no committed row, so it is naturally absent.

### 10.7 Commit

Commit applies only current actions. CREATE-then-DELETE cancellation has already been collapsed during the DELETE request and therefore does not appear at commit.

This changes the current requirement that an all-no-op commit create a zero-change commit record. With no pending work, commit may instead report “nothing to commit.” The desired API behavior must be re-decided if C is selected.

### 10.8 UI-owned undo/redo variant

The UI may keep a local stack of inverse operations or snapshots. This is not equivalent to server-guaranteed undo.

Simple example:

```text
Rename M1 → M2
UI inverse: rename M2 → M1
```

Complex Delete Module example requires restoring:

- Module and Node;
- ports;
- CKV/TKV rows;
- canonical and subsystem links;
- cascade-deleted Container/Subgraph rows;
- property rows and derived values;
- original system IDs;
- every server-calculated side effect.

The UI cannot reliably derive all of this unless the server returns a complete compensation payload. That payload effectively transfers pending history to the client.

### 10.9 Limitations of UI-only undo

- Undo may be lost after refresh, crash, logout, or device switch.
- Multiple clients cannot share one authoritative undo stack.
- Server-generated cascades and derived values are difficult to invert.
- The UI and server may run different versions of compensation logic.
- Replaying several inverse APIs may not be atomic.
- Original generated IDs may not be accepted by normal CREATE APIs.
- Concurrent committed changes can make the inverse operation invalid.

A dedicated server compensation command could validate and apply an inverse atomically, but that begins to reintroduce backend undo infrastructure.

### 10.10 Advantages

- Simplest backend storage model.
- No retained superseded edit rows.
- No lineage or frontier consistency concerns.
- Lowest ordinary-read complexity.
- CREATE-then-DELETE is collapsed immediately.
- Lower database growth during long sessions.

### 10.11 Disadvantages

- Violates currently frozen history and server undo requirements.
- Exact prior states cannot be reconstructed by the backend.
- Delete Module is difficult to undo correctly in the UI.
- Undo becomes client-local and best-effort unless substantial compensation support is added.
- Adding server-guaranteed undo later requires a new history/lineage model and changes to every write path.

### 10.12 Requirements that must change

If C is selected, at least these existing expectations must be revised:

- retain all prior session states;
- reconstruct any intermediate effective state;
- activate/deactivate prior server-side pending changes;
- preserve API-call groups for backend undo/redo;
- restore a deleted session-created aggregate from retained backend history;
- produce a zero-change commit record for fully cancelled pending work.

The CREATE-then-DELETE requirements document must be unfrozen and rewritten before designing or implementing C.

---

## 11. Side-by-Side Comparison

| Dimension | A: Enhanced `validUntil` | B: Explicit frontier | C: Current state only |
|---|---|---|---|
| Backend history retained | Yes | Yes | No |
| Currentness representation | `validUntil IS NULL` | Frontier pointer rows | Every stored action is current |
| Explicit baseline required | Yes | Yes | Recommended for commit safety |
| Replacement lineage required | Yes | Yes | No |
| CREATE→DELETE commit | Baseline reduction to no-op | Baseline reduction to no-op | Collapsed during DELETE write |
| Normal overlay query | Existing active-row predicate | Frontier/action join | Direct current-action query |
| Undo mechanics | Reopen historical rows | Move frontier pointers | UI inverse only or unsupported |
| Strict LIFO support | Good | Excellent | Client-local only |
| Non-LIFO/branching future | Awkward | Best fit | Requires redesign |
| Historical action mutation | Yes during undo/redo | No for action content | History absent |
| Long-term audit included | No | No | No |
| Additional tables | Baseline + lineage | Baseline + lineage + frontier | Baseline only, depending on commit model |
| Existing-code impact | Moderate | High | Moderate/high write simplification |
| Existing active queries retained | Mostly | No, internals change | No, history semantics removed |
| Ordinary-read cost | Lowest among history models | Additional join/projection lookup | Lowest overall |
| Server-guaranteed exact undo | Feasible | Strongest foundation | No |
| Future undo migration cost | Low if lineage added now | Lowest | High |
| Corruption classification | Baseline + lineage | Baseline + lineage | Pending-history integrity is simpler; baseline, identity, and concurrency checks remain |
| Best when | Strict LIFO and lower migration cost matter | Future server undo/branching justifies foundational change | Backend undo is explicitly abandoned |

---

## 12. What Approach B Actually Adds Beyond A

Approach B does not uniquely solve:

- CREATE-then-DELETE cancellation;
- missing-row classification;
- optimistic concurrency;
- commit reduction;
- API group atomicity;
- cascade enumeration;
- replacement lineage;
- audit logging.

Both A and B require those features.

B uniquely provides a cleaner separation between:

```text
historical action content
and
current working-state projection
```

That separation is most valuable when future undo becomes server-authoritative, non-LIFO, branch-aware, or auditable through replay.

If undo remains strict LIFO and a separate lightweight audit tracks order, A can satisfy the same observable requirements with less disruption.

---

## 13. Decision Guidance

### Choose A when

- strict client-managed LIFO remains the intended undo model;
- undo-to-point and branching are distant or unlikely;
- a separate audit table will track user operation order;
- preserving existing active-action queries is important;
- lower implementation breadth is preferred;
- the team accepts that `validUntil` is a reversible activation marker, not immutable temporal history.

### Choose B when

- server-guaranteed undo is expected eventually;
- avoiding a future current-state storage migration is more important than near-term implementation cost;
- branching, restore points, or non-LIFO undo may arrive later;
- immutable action content and explicit current-state pointers are considered foundational;
- the team is willing to refactor active-action queries now, before commit and undo are implemented;
- all pending-action access can be centralized so the frontier cannot be bypassed.

### Choose C when

- backend undo/redo is intentionally removed as a requirement;
- losing undo across refresh/device/client boundaries is acceptable;
- complex destructive actions do not need exact server-side restoration;
- UI-only undo is explicitly considered best-effort;
- the organization accepts a larger future redesign if server undo is later requested.

---

## 14. Conditional Recommendation

There is no universally best answer.

### If server-side undo is a credible future feature

Choose **B**, preferably now while:

- the schema is not in production;
- general commit and undo are unimplemented;
- fewer future readers depend on `validUntil`.

Capture baseline and replacement lineage from the beginning so old pending sessions have enough information when undo is implemented.

### If undo remains strict LIFO and lightweight audit is sufficient

Choose **A**. It is a proper design when target-wide supersession, explicit baseline state, and explicit lineage are implemented. It is not merely a workaround.

### If backend undo is no longer required

Choose **C**, but first revise the frozen requirements. Do not retain historical complexity for an unsupported feature.

---

## 15. Open Questions for the Next Discussion

1. Is future undo required to be server-guaranteed, or may it be client-local and best-effort?
2. Must undo survive browser refresh, reconnect, and device changes?
3. Is strict LIFO permanent, or are undo-to-point and branching credible future requirements?
4. Will a future audit store only operation order, or full reconstructable payloads?
5. Should a fully cancelled session produce a zero-change commit record or simply have nothing to commit?
6. Is DELETE followed by a new CREATE using the same target identity legal restoration or an invalid resurrection?
7. May STAGED and UNSTAGED current changes compete for the same target slot, and how should partial commits rebase retained work?
8. Should `changeStatus` remain mutable on `edit_actions` under B, or move into current-selection state?
9. Can every current-action query be centralized behind `EditActionsQueryService`, or do some repositories require direct access?
10. How long are historical edit actions retained after commit or session end?

---

## 16. Suggested Restart Prompt

When resuming this discussion, provide this document and ask:

> Review `docs/edit-crud/design/create-delete-state-management-options.md`. Confirm the current code assumptions, resolve the open questions in Section 15 one at a time, then recommend A, B, or C. Do not implement until requirements are updated and the selected design is approved.

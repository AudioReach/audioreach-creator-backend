<!--
 Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 SPDX-License-Identifier: BSD-3-Clause
-->

# CREATE-Then-DELETE Cancellation: Requirements

**Date:** 2026-10-09
**Status:** Superseded by `current-state-and-future-undo-requirements.md`

This document is retained as historical context. Its requirements to retain pending history and support server activation/deactivation no longer apply to the current release.

**Builds on:**
- `docs/edit-crud/requirements.md`
- `docs/edit-crud/overall-design.md`
- `docs/module-write/requirements/delete-module-requirements.md`

---

## 1. Context

An entity may be created and subsequently deleted in the same edit session before it ever exists in a committed entity table. The edit framework must preserve both API-call groups for client-managed undo/redo while treating their latest effective result as absence. Read overlay and commit must therefore reduce the action history to its net state instead of blindly replaying the latest `DELETE` against committed storage.

This behavior applies generically to every entity represented through `edit_actions`, including aggregate roots, owned children, property rows, and relationship rows. The persistence representation may be changed because the framework is not yet in production.

## 2. Definitions

| Term | Definition |
|---|---|
| Committed baseline | Whether, and at what version when applicable, the target row existed in committed storage when first touched by the session. |
| Effective frontier | The current pending actions that determine the target's effective session state. Superseded actions remain history but are not independently stageable or committable. |
| Cancellation chain | A target with no committed baseline whose pending history creates it and whose current effective frontier deletes it. Its net state is absent before and after the session changes. |
| History-only action | A retained action needed for undo/redo or historical reconstruction that does not belong to the current effective frontier. |
| Net no-op | A pending history whose effective result equals its committed baseline and therefore requires no entity-table mutation. |

## 3. Functional Requirements

### 3.1 Generic effective-state semantics

**FR-CD-01 — Generic behavior:** CREATE-then-DELETE cancellation shall apply consistently to every target table managed by `edit_actions`; it shall not be special-cased to modules.

**FR-CD-02 — Latest effective state:** When a whole-entity `DELETE` follows a pending `CREATE` for the same session, target table, and target system ID, the entity's current effective state shall be absent.

**FR-CD-03 — Terminal delete frontier:** A whole-entity `DELETE` shall replace all prior current pending slots for that target in the effective frontier. Those prior CREATE or UPDATE actions shall remain retained as history-only actions and shall not be independently staged or committed while the DELETE remains current.

**FR-CD-04 — Read consistency:** Every effective-state read shall omit a cancelled entity, including single-entity reads, collections, aggregate reads, summaries/counts, component lookups, and relationship traversal. Raw history retrieval may still return the retained CREATE, intermediate modifications, and DELETE in their original order.

**FR-CD-05 — Writes against an absent effective target:** A repeated DELETE or an UPDATE against an entity already absent in effective session state shall follow the existing not-found behavior. The framework shall not create an orphan action chain.

### 3.2 Staging and selection

**FR-CD-06 — Frontier-only eligibility:** Stage, unstage, and commit selection shall operate only on the current effective frontier. A history-only action's stored status shall not make it independently eligible while a later whole-entity DELETE is current.

**FR-CD-07 — Unstaged current DELETE:** If the current DELETE is UNSTAGED, neither it nor any superseded STAGED predecessor shall be applied by commit. The DELETE shall continue to determine read-overlay state because effective reads include both STAGED and UNSTAGED actions.

**FR-CD-08 — Mixed groups:** An API-call group may contain both cancellation chains and ordinary effective changes. Group identity shall remain intact; net reduction shall occur per target without splitting or rewriting the original API-call group.

### 3.3 Commit

**FR-CD-09 — Net-state reduction:** Commit shall derive each target's required mutation from its committed baseline and current effective state. It shall not assume every current DELETE maps to a committed row.

**FR-CD-10 — Cancellation commit:** A STAGED cancellation chain shall produce no INSERT, UPDATE, or DELETE against entity tables and shall require no optimistic-version comparison for that session-created target.

**FR-CD-11 — Mixed commit count:** Cancelled targets shall contribute zero to `appliedCount`. Ordinary mutations in the same commit shall be applied and counted normally.

**FR-CD-12 — All-no-op commit:** If all STAGED work reduces to net no-ops, commit shall still succeed transactionally, create a `session_commits` record with `appliedCount = 0`, and perform no entity-table writes.

**FR-CD-13 — Post-commit cleanup:** After a successful commit, each consumed cancellation chain—including its current action, superseded predecessors, associated version/baseline metadata, and no-longer-needed group associations—shall be removed from pending edit storage. Undo/redo shall not cross the commit boundary.

**FR-CD-14 — Transactionality:** Reduction, ordinary entity mutations, cancellation cleanup, and commit-record insertion shall participate in the same all-or-nothing database transaction. A conflict or error in any ordinary action shall roll back cleanup of valid cancellation chains in that commit.

### 3.4 Undo and redo support

**FR-CD-15 — Preserve original groups:** CREATE, intermediate modifications, and DELETE shall retain their original API-call group identities. Recording DELETE shall not erase, rewrite, or merge the earlier groups.

**FR-CD-16 — Undo DELETE:** Undoing the current DELETE group shall restore the exact effective frontier that existed immediately before that DELETE, including the pending CREATE and all intervening modifications.

**FR-CD-17 — Redo DELETE:** Redoing that DELETE group shall restore the absent effective state without losing the preceding history.

**FR-CD-18 — Client-managed order:** In DESIGNER mode the client shall issue undo and redo in strict stack order. Server-side LIFO validation, undo-to-point, and server-owned undo-stack sequencing are not required by this scope.

### 3.5 Aggregate deletion

**FR-CD-19 — Aggregate effective absence:** Deleting an aggregate root shall make every row selected by its domain cascade absent from effective state. This includes module-owned Node, port, CKV/TKV, property, and relationship rows when the module deletion rules select them.

**FR-CD-20 — Atomic aggregate undo:** All actions produced by one aggregate-delete API call shall share its undo group so that undo restores the root and every cascade-deleted row atomically. The storage design may use explicit child DELETE actions or another representation that provides the same observable behavior.

**FR-CD-21 — Per-target reduction:** Commit shall reduce each cascaded target against its own committed baseline. A single delete group may therefore contain net no-ops for session-created rows and real DELETE or UPDATE mutations for rows that existed in committed storage.

### 3.6 Validation and consistency failures

**FR-CD-22 — Valid cancellation classification:** A target with a known absent committed baseline, a retained pending CREATE, and a current DELETE shall be classified as an expected cancellation, not as a missing-row error.

**FR-CD-23 — External disappearance:** If a target known to have existed in the committed baseline disappears or changes incompatibly before commit, commit shall reject it as a concurrency conflict rather than silently accepting a missed DELETE.

**FR-CD-24 — Orphan DELETE:** A current DELETE with neither a committed baseline nor valid preceding CREATE history shall be rejected as inconsistent edit history. It shall not be silently converted into a no-op.

**FR-CD-25 — Existing-ID CREATE:** A pending CREATE whose target identity already exists incompatibly in committed storage at commit time shall reject the transaction rather than overwrite or reinterpret that row.

## 4. Invariants

**I-CD-01 — History preservation:** No action needed to restore a pre-delete effective state may be discarded before successful commit, explicit session discard/end, or the future undo-retention policy.

**I-CD-02 — Baseline distinction:** The framework must always distinguish "never committed" from "was committed but is now missing." Absence from the entity table at commit time alone is insufficient.

**I-CD-03 — Single effective truth:** Effective reads, validation, commit reduction, and undo restoration must derive the same current state for a target.

**I-CD-04 — No replay of history-only actions:** Superseded history cannot mutate committed storage unless undo/redo first makes that history current again.

**I-CD-05 — Aggregate atomicity:** Undo/redo acts at API-call group granularity even when a delete spans multiple tables and aggregate roots.

## 5. Non-Functional Requirements

**NFR-CD-01 — Bounded persistence access:** Commit and aggregate overlay shall batch-load baseline and action information. They shall not issue one history or baseline query per target in high-fan-out cascades.

**NFR-CD-02 — Ordinary-read fast path:** Normal effective reads shall not need to load an entity's complete historical chain merely to determine that a current whole-entity DELETE makes it absent.

**NFR-CD-03 — Verification:** Tests shall cover generic single-row cancellation, CREATE-modify-DELETE, undo/redo frontier restoration, mixed STAGED/UNSTAGED history, mixed no-op and real mutations, aggregate cascades, conflicts, orphan DELETE rejection, cleanup, and zero-change commit records.

## 6. Out of Scope

- General undo/redo API implementation.
- Server-owned undo/redo stacks, server-side LIFO validation, and undo-to-point behavior.
- A separate long-term audit table or audit-retention policy.
- Undo/redo in DIFF_MERGE mode.
- Undo after a successful commit.
- Backward compatibility with the current draft schema or edit-action representation.

## 7. Open Questions for Design

**OQ-CD-01:** Which representation should identify the committed baseline and current effective frontier: temporal rows, an explicit chain/head model, a baseline side table, or a hybrid?

**OQ-CD-02:** Should aggregate deletion continue recording explicit DELETE actions for every selected child row, or should part of the cascade be represented by an aggregate-level operation and expanded during overlay/commit?

**OQ-CD-03:** How should a partially cancelled API-call group appear in future history/audit responses while preserving its original group identity?

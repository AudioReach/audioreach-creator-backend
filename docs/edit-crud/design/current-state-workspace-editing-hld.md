<!--
 Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 SPDX-License-Identifier: BSD-3-Clause
-->

# Current-State Workspace Editing — High-Level Design

**Status:** Proposal for management review

**Date:** 2026-10-09

**Decision requested:** Approve removal of backend undo/redo history from the current scope and simplify edit-session storage to retain only the user's current pending workspace state.

---

## 1. Executive Summary

AudioReach Creator is primarily a workspace application. A user uploads project data, edits it over a period that may span several days, commits the desired result, and downloads files for use on an audio-processing device.

The current backend design retains multiple historical versions of pending edits, primarily to support a future undo/redo feature. Undo/redo is not currently implemented, and maintaining those versions introduces significant complexity into reads, commits, deletion, and data cleanup.

This proposal simplifies the backend:

- Store only the current uncommitted workspace state.
- Do not retain prior edit versions for undo/redo.
- Continue isolating uncommitted changes from committed project data.
- Continue protecting committed data through item locks and optimistic version checks.
- Defer undo/redo until it becomes an approved product feature.

If undo/redo is added later, it will be introduced during a controlled upgrade when projects are read-only and no edit sessions are active. New edit sessions created after that upgrade will support undo from their first edit; no historical conversion will be required.

---

## 2. Business Context

The backend supports a workspace lifecycle:

```text
Upload project
    ↓
Open an edit session
    ↓
Make and review changes over time
    ↓
Commit the desired workspace state
    ↓
Download the resulting files
```

Uncommitted edits must remain durable across normal browser sessions and backend restarts, but users do not currently require the backend to retain every intermediate state visited while editing.

The project is open source. A simpler and more predictable design is valuable because external contributors must be able to understand how pending edits, reads, and commits work without first understanding an unfinished undo framework.

---

## 3. Current Challenge

The existing design treats pending edits as a version history. When the same entity is changed repeatedly, old versions are retained even though only the latest state is visible to the user.

This causes avoidable complexity. For example:

```text
User adds a module
User modifies the module
User deletes the module before commit
```

The correct business result is simple: the module never reaches committed storage. However, a versioned model must interpret CREATE, UPDATE, and DELETE history to discover that the net result is no change.

The same historical complexity affects:

- effective workspace reads;
- commit processing;
- stage and unstage behavior;
- cascade deletion of owned data;
- session cleanup;
- database indexes and integrity rules;
- future maintenance and contributor understanding.

Most of this complexity exists only to preserve the possibility of undo/redo.

---

## 4. Proposed Solution

The backend will store the **current pending workspace state**, not the sequence of states that produced it.

Committed project data remains unchanged until the user commits. Pending storage represents only the latest uncommitted result.

### Examples

#### Repeated update

```text
Rename module from A to B
Rename module from B to C
```

The backend retains only the current pending value `C`.

#### Add and then delete before commit

```text
Add module
Delete the same module
```

The two pending operations cancel each other. No pending module change remains, and commit performs no operation for that module.

#### Modify and then delete a committed module

```text
Rename committed module
Delete the module
```

The current pending result is DELETE. The earlier pending rename is no longer relevant.

#### Cascade deletion

When deleting a module, the backend continues to determine which owned and related data must be removed. For each affected item:

- an item created only in the current workspace is removed from pending state;
- an item that exists in committed data retains a pending DELETE or UPDATE as appropriate.

---

## 5. High-Level Architecture

The solution keeps three concerns separate.

### 5.1 Committed project data

The authoritative project data currently available for download.

### 5.2 Current pending changes

The latest uncommitted state for an edit session. This supports:

- durable workspace editing;
- effective reads;
- stage and unstage;
- validation;
- commit and discard;
- DiffMerge and algorithm-generated proposals.

It does not contain historical versions.

### 5.3 Committed-version protection

The backend continues to capture the committed version of an item when it is first modified. At commit time, this detects whether committed data changed while the user was editing.

This concurrency protection is independent of undo/redo and remains required.

---

## 6. Multi-Client Behavior

Each client edits through its own session. Pending edits are private to that session and are not visible to other clients until committed.

The existing protection model remains:

- item locks prevent conflicting edits where possible;
- committed base versions detect stale data at commit time;
- conflicting commits are rejected rather than silently overwriting newer data.

Removing pending-history versions does not weaken these protections.

---

## 7. User Experience

### Included

- Work can remain uncommitted for an extended period.
- The current workspace survives normal reconnects and backend restarts.
- Users can continue editing an item to correct an earlier value.
- Users can commit or discard pending work according to session rules.
- Destructive actions continue to use validation and confirmation where appropriate.

### Not included in the current scope

- Step-by-step backend undo.
- Backend redo.
- Restoration of earlier intermediate workspace states.
- Undo history surviving commit.

The product and API documentation must state this explicitly so users and integrators do not infer an undo guarantee.

---

## 8. Future Undo/Redo

Undo/redo remains possible as a future enhancement, but no infrastructure will be built speculatively now.

If approved later, undo/redo will be separately designed and introduced through a controlled upgrade. This document does not prescribe its storage model, APIs, or restoration strategy. The current pending-state store can remain the materialized workspace state, so introducing undo need not require redesigning normal workspace reads and commits.

### Upgrade assumption

If undo/redo is introduced, that feature and its schema changes will be deployed when:

- projects are in read-only mode;
- no edit sessions are active;
- no pending workspace changes exist;
- a database backup has been completed.

The undo release will therefore require no conversion of active sessions. Every new session created after the upgrade will support undo from its first operation.

---

## 9. Benefits

### Reduced delivery risk

The backend implements only currently approved behavior rather than an incomplete future feature.

### Simpler correctness model

Reads and commits use the latest pending state directly instead of reconstructing it from historical versions.

### Easier maintenance

There are fewer storage states, indexes, cleanup paths, and failure modes.

### Better open-source readability

Contributors can understand pending changes as a staging area rather than a partial event-sourcing or undo framework.

### Lower storage growth

Long-running sessions retain only current pending data, not every prior version.

### Clear future path

Undo can later be added as a dedicated, approved feature using a recognizable command-history pattern.

---

## 10. Trade-Offs and Risks

| Risk or trade-off | Mitigation |
|---|---|
| Users cannot step backward through prior edits | Clearly document current behavior; allow users to issue a correcting edit or discard work according to session rules. |
| A future undo release requires new persistence and APIs | Deliver through a controlled read-only upgrade with no active sessions. |
| Earlier values are unavailable for troubleshooting | Earlier pending values are not guaranteed to be recoverable. Existing operational logs support diagnostics only and are not an audit or edit-history system. |
| Multiple clients may edit from different committed versions | Continue item locking and commit-time optimistic version checks. |
| Complex deletes cannot be reversed automatically | Use appropriate confirmation and validation; exact restoration is deferred with undo/redo. |
| Requirements and existing design documents currently describe backend history | Update them before implementation so the simplified behavior becomes the single source of truth. |

---

## 11. Alternatives Considered

### Retain the current versioned pending model

Preserves potential undo history but continues carrying complexity for a feature that is not implemented or scheduled.

### Add an explicit current-action frontier

Provides a strong foundation for future server undo, branching, and restore points. It also introduces additional tables and requires broad changes to current pending-action queries.

### Return undo snapshots to the UI

Rejected as the default backend contract. Returning complete cascade snapshots from destructive APIs would create a specialized and difficult-to-maintain public API, especially for third-party clients.

### Per-entity shadow tables

Provides stronger database typing but duplicates schemas and migrations across many entity types. A generic current pending-change store remains the preferred staging model.

---

## 12. Scope and Non-Goals

### In scope

- Simplifying pending edit storage to current state only.
- Preserving overlay, staging, commit, discard, locking, and conflict detection.
- Cancelling session-created entities that are deleted before commit.
- Updating requirements and documentation to remove backend undo guarantees.

### Out of scope

- Implementing undo/redo now.
- Long-term edit-history reconstruction.
- Event sourcing.
- Full project database copies per session.
- A persistent audit trail of every intermediate edit.
- Changing committed project versioning or conflict detection.

---

## 13. Success Criteria

The proposal is successful when:

1. Effective reads always return the latest workspace state.
2. CREATE followed by DELETE before commit leaves no committed or pending entity.
3. DELETE of committed data remains a valid pending deletion.
4. Commit applies only the current pending result.
5. Stale committed data is still detected through version checks.
6. No superseded pending versions remain in storage.
7. Session cleanup does not require historical-chain processing.
8. Requirements, Swagger documentation, and implementation describe the same behavior.

---

## 14. Management Decision

Approval confirms that:

1. backend undo/redo is not part of the current product scope;
2. the backend will retain only current pending workspace state;
3. undo/redo, if later approved, will be delivered as a separately designed feature;
4. future schema upgrades may require a controlled read-only maintenance window with no active edit sessions;
5. project requirements and design documents will be revised before implementation begins.

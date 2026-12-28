<!--
 Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 SPDX-License-Identifier: BSD-3-Clause
-->

# Delete Use Cases: Design

**Feature:** `docs/usecase-apis/`
**Status:** Agreed; implemented on 2026-12-28 (§10)
**Review:** Developer authorized implementation on 2026-12-19; external review not requested. The changes the developer agreed during implementation (2026-12-21 to 2026-12-27) are folded into D5, D8, FR-DU-04, FR-DU-08, §4.1, §4.2, §5, §9 and §11. After code review (2026-12-28), the request body is flat (D4, §4.1).
**Requirements:** Agreed with the developer in the design discussion of 2026-12-18 (§2). Stakeholder review is the developer's call.
**Suggested reviewers:** an architect (REST contract, `UsecaseRepository` port); the use-case-creator owner (§8); the frontend owner (request, response and confirmation flow).
**Related:** [Delete Module design](../../module-write/design/delete-module-design.md) (Approved) and [requirements](../../module-write/requirements/delete-module-requirements.md); [current-state requirements](../../edit-crud/requirements/current-state-and-future-undo-requirements.md) (Frozen, FR-CS-*); [commit safety](../../use-case-creator/design/commit.md); [routing requirements](../../use-case-creator/reqs/requirements.md); [error handling](../../apis/api-error-handling-design.md).
**Next:** The follow-ups in §11.

## Decision summary

| # | Decision | Status |
|---|---|---|
| D1 | `POST /usecases/delete`, batch, all-or-nothing; 404 for unknown or already-deleted IDs | Agreed (developer, 2026-12-19) |
| D2 | Also delete what only the deleted use cases use: subgraphs, links, emptied subsystems | Agreed (developer, 2026-12-18) |
| D3 | "Used by another use case" is decided in effective state, unstaged use cases included | Agreed (developer, 2026-12-18) |
| D4 | Imported subgraphs are removed whole, only after explicit confirmation in the request; no fix option | Agreed (developer, 2026-12-18) |
| D5 | Subgraphs are deleted by a new `SubgraphDeletionService` that reuses `ModuleDeletionService` per module, with one change; two planned optimizations were dropped after measurement | Agreed (developer, 2026-12-18; revised 2026-12-21) |
| D6 | The use case aggregate is deleted by a new `UsecaseRepository` method; routing keeps `delete()` | Agreed (developer, 2026-12-18) |
| D7 | Routing is not changed; its handling of pending deletes is documented as a limitation | Agreed (developer, 2026-12-18) |
| D8 | Response uses Delete Module's summary shape, merged, plus use cases and subsystems, and lists every deleted module and link | Agreed (developer, 2026-12-19; revised 2026-12-26) |
| D9 | Designer sessions only | Agreed (developer, 2026-12-19) |

## 1. Context

`POST /arc-api/v1/projects/{projectId}/usecases/delete` was a stub that returned 501 (`packages/api/src/presentation/rest/modules/usecase/usecase.controller.ts`); this design replaced it. Below the API, a use case delete already works: `UsecaseRepository.delete()` records a pending delete (routing uses it), the overlay hides the use case, and commit applies the delete. Deleting only the use case is not enough, because commit check (c) blocks every subgraph, link or subsystem that a commit leaves in no use case (`commit-orphan-validator.ts`). This design deletes the requested use cases together with everything only they use, in one transaction, and reports the result so the client can update its state.

## 2. Requirements

- **FR-DU-01:** Delete one or more requested use cases of the active session's file.
- **FR-DU-02:** Also delete every subgraph that is a member of a requested use case and of no other use case. A subgraph is deleted by deleting its modules, with every Delete Module side effect: connected links, subsystem link segments, routed-control intents, empty containers and container stack sizes.
- **FR-DU-03:** Also delete every data or control link between two different surviving subgraphs that a requested use case's pair covers and no other use case's pair covers. A data link is covered by a pair in its own direction; a control link by a pair in either direction.
- **FR-DU-04:** Also delete every subsystem that the request leaves with no modules, directly or in child subsystems. Subsystems that were already empty stay, unless they sit inside a subsystem the request deletes: a parent cannot be deleted while it has a child, and keeping the parent would leave an orphan that commit blocks.
- **FR-DU-05:** Remove an imported subgraph only when the request confirms it, and then as a whole: all its modules and internal links together. Without confirmation the request fails, nothing changes, and the failure names the imported subgraphs that would be removed.
- **FR-DU-06:** "Another use case" is any use case in the session's effective state that is not in the request: committed or session-created, STAGED or UNSTAGED.
- **FR-DU-07:** The request succeeds or fails as a whole.
- **FR-DU-08:** The response reports everything that was deleted and updated, every module and link included, so a client learns the whole result from the response alone.
- **Invariants:**
  - **I-DU-01:** No surviving use case changes: none of its members, pairs or supporting links is deleted.
  - **I-DU-02:** After success, the request introduces no orphan subgraph, link or subsystem that commit check (c) blocks, except a subgraph kept only by an unstaged use case (D3).
  - **I-DU-03:** An imported subgraph is never partly modified. It stays whole, or is removed whole with confirmation.
  - **I-DU-04:** A failed request records nothing.
- **Out of scope:** changes to routing (§8); fix options for the new issue; a dry-run preview; subgraph or subsystem delete endpoints; DiffMerge sessions.

## 3. Decisions

### D1: Endpoint and batch semantics — Agreed (developer, 2026-12-19)

- Keep the stub's `POST /usecases/delete` with a body of IDs. A body on DELETE has no defined semantics (RFC 9110 §9.3.5), and one call keeps one user action in one transaction.
- All-or-nothing: an unknown or already-deleted ID fails the request with 404, as Delete Module does for modules (FR-DM-05).
- The stub's documented 207 and "404 project not found" are removed. 207 is defined for bulk reads (`api-error-handling-design.md` FR-EH-21), and a missing project or session is a 403 from `SessionGuard`.
- Any effective use case can be deleted: committed or session-created, STAGED or UNSTAGED, any type. A use case created in this session, including an unstaged routing proposal, follows the same rule, so its exclusive subgraphs are deleted too.

### D2: Delete what only the deleted use cases use — Agreed (developer, 2026-12-18)

Deleting only the use case leaves subgraphs, links and subsystems that block the commit. FR-DU-02 to FR-DU-04 use the coverage rules of the commit orphan check (`packages/core/src/application/usecase-designer/use-case-creator/shared/orphan-predicates.ts`), so the commit cannot flag what this request leaves. Delete Module's I-DM-04 (its cascades never delete a use case) still holds: here use cases are deleted on request.

### D3: Effective state, unstaged included — Agreed (developer, 2026-12-18)

This matches Delete Module (FR-DM-21) and the current-state rule that effective reads include STAGED and UNSTAGED rows. Consequence: a subgraph kept only by an unstaged use case survives, and commit fails with `ARC-COMMIT-ORPHAN-SUBGRAPH` until that use case is staged, because commit checks staged changes only.

### D4: Confirmation for imported subgraphs — Agreed (developer, 2026-12-18; request flattened after review, 2026-12-28)

An imported subgraph comes from another file and is read-only for structural changes (`add-module-design.md` §3.1, FR-DM-07). It cannot exist without a use case, so when the request leaves it in none it must leave the file, whole.

- The request carries the optional `confirmedImportedSubgraphSystemIds`, a flat list next to `usecaseSystemIds`. A reviewer asked for a flat body instead of a nested `confirmations` object; no other confirmation is planned that would need the grouping.
- The server works out the deletion on every call. If it would remove an imported subgraph that is not confirmed, it rolls back and returns 422 with one issue per unconfirmed subgraph, `details.requiredConfirmations` (what to send back) and `details.wouldDelete` (the summary the confirmed request returns).
- Confirmed IDs that are not needed are ignored.
- No fix option: running a fix through `apply-fix` returns only issues (`project.controller.ts:857–859`), so the client would not get the summary.

Rejected: a fix-only command; making `apply-fix` return data (a contract change for every fix command); a separate remove-from-file step (not atomic).

### D5: Subgraph deletion reuses Delete Module — Agreed (developer, 2026-12-18; revised 2026-12-21)

A new `SubgraphDeletionService` calls `ModuleDeletionService.deleteModule` for every module of every subgraph to delete, in full link-deletion mode, with one change: `allowImportedSubgraph` skips the imported check. Only an imported subgraph that the request removes whole uses it.

Two more changes were planned and dropped, because measurement on the e2e fixture (2026-12-21) showed little gain, and a delete is rare enough that a slight delay is fine:

- **Deferred container lifecycle:** running container deletion or stack-size recalculation once per container, after all modules are deleted. It saves at most 0.16 s of about 1.6 s for the worst use case (15 modules). The summary reports each container once with its final state instead (§4.1).
- **Batch FR-DU-03 link deletes:** reading the link graph once per link kind. It saves at most 11.5 ms; no use case has more than 2 such data links and 1 control link. Each link is deleted with the existing `deleteBySystemId`.

A subgraph with no modules can exist after upload (`subgraph-builder.ts` builds subgraphs without checking modules). It is deleted directly with `SubgraphRepository.deleteSubgraph` and `UsecaseRepository.removeSubgraphReferences`.

Rejected for now: a set-based cascade service, which would duplicate Delete Module's cascade. Query count grows with the number of modules (NFR-CS-02, NFR-DM-03); measure it on the largest e2e fixture (F-5).

### D6: New repository method for the use case aggregate — Agreed (developer, 2026-12-18)

`UsecaseRepository.delete()` records only the root delete. For a session-created use case, the reducer then removes only the root CREATE (`pending-target-reducer.ts:364–366, 398–406`). The key-value, membership and pair CREATE rows written by `create()` (`use-case.repository.ts:245–298`) stay, and commit applies them on their own. FR-CS-05, FR-CS-06 and FR-CS-08 require a deletion to select every owned row and resolve each one. A new method does this for this command. Routing keeps `delete()` unchanged, because changing it would alter what routing's `cancelPendingDelete` restores (F-2).

### D7: Routing unchanged — Agreed (developer, 2026-12-18)

See §8.

### D8: Response shape — Agreed (developer, 2026-12-19; revised 2026-12-26)

Use Delete Module's summary shape (`packages/core/src/application/usecase-designer/spf-module/dto/delete-spf-module-result.schema.ts`), merged across all module deletes, plus `deleted.usecases` and `deleted.subsystems`. Like Delete Module, it lists every deleted module and link (FR-DU-08). Clients then parse one delete-summary shape, and learn everything from the response: deleted entities can no longer be read, and a missing ID means only "not deleted".

The first version left out modules and links inside one subgraph, as implied by the deleted subgraphs. Leaving out those links needed each link's two subgraph IDs, which Delete Module's results do not carry, so it cost an extra read before the delete and a filter. The full list costs a larger response.

### D9: Designer sessions only — Agreed (developer, 2026-12-19)

As for Delete Module: in DiffMerge a manual delete can depend on unstaged tool changes, which needs the change-selection dependency mechanism. DiffMerge enablement waits for that work.

## 4. Contracts

### 4.1 REST

`POST /arc-api/v1/projects/{projectId}/usecases/delete`, guarded by `SessionGuard`.

Request (`DeleteUsecasesRequestSchema`, Zod in `@arc/core`, `createZodDto` wrapper in `@arc/api`):

```json
{
  "usecaseSystemIds": ["101", "102"],
  "confirmedImportedSubgraphSystemIds": ["2001"]
}
```

- `usecaseSystemIds`: required, at least one. Duplicates are ignored.
- `confirmedImportedSubgraphSystemIds`: optional, defaults to `[]`. The imported subgraphs the user confirmed removing; IDs the request does not remove are ignored. The fields match `DeleteUsecasesCommand`'s.
- Every ID in both lists is a decimal integer string. Unknown fields are rejected.
- The controller parses the body with the schema. The `createZodDto` class documents it in Swagger only, because the global class-validator `ValidationPipe` would reject a class with no class-validator metadata. A failure is a 400 with one message per problem, prefixed with its field path (`usecaseSystemIds.0: must be a decimal integer string`). It has the same shape as a class-validator failure.

Response 200, the `data` of an `ApiResult`:

```ts
const Id = z.object({systemId: z.string()});
const DeletedLink = z.object({
  systemId: z.string(),
  subsystemLinks: z.array(Id).optional(),
});

export const DeleteUsecasesResultSchema = z.object({
  deleted: z.object({
    usecases: z.array(Id),
    spfModules: z.array(Id),
    subgraphs: z.array(Id),
    containers: z.array(Id),
    dataLinks: z.array(DeletedLink),
    controlLinks: z.array(DeletedLink),
    subsystems: z.array(Id).optional(),
    unresolvedSubsystemDataLinks: z.array(Id).optional(),
    unresolvedSubsystemControlLinks: z.array(Id).optional(),
  }),
  updated: z.object({
    containers: z.array(
      z.object({systemId: z.string(), stackSize: z.number().int().nonnegative()}),
    ),
    subsystems: z
      .array(z.object({systemId: z.string(), intentsClearedControlPorts: z.array(Id)}))
      .optional(),
  }),
});
```

- `spfModules`, `dataLinks` and `controlLinks` list every deleted module and canonical link: those deleted with a subgraph's modules, and the FR-DU-03 links.
- A subsystem segment deleted with its link is listed under that link's `subsystemLinks`, as in Delete Module. A segment deleted on its own is in the unresolved arrays.
- The subsystem fields (`subsystemLinks`, `deleted.subsystems`, the unresolved arrays, `updated.subsystems`) appear only for files that have subsystems, as in Delete Module (FR-DM-28, FR-DM-29).
- `updated.containers` lists each surviving affected container once, with its final stack size. No container or subsystem appears in both `deleted` and `updated`.
- Every array is duplicate-free. The order of entries is not specified, unlike Delete Module, whose requirements sort its arrays. IDs are decimal strings. `groupId` is not returned.
- `Id`, `DeletedLink` and the container and subsystem shapes are shared with Delete Module's result schema (`usecase-designer/shared/delete-result.schema.ts`).

| Status | When | Body |
|---|---|---|
| 200 | Deleted | `ApiResult` with the summary |
| 400 | `usecaseSystemIds` missing or empty, an ID is not a decimal integer string, or the body has an unknown field | Standard error, one message per problem |
| 403 | No active session, including an unknown project (`SESSION_NOT_OPEN`); session mode not allowed | Standard error |
| 404 | A requested use case is absent from effective state, including one already deleted in the session | `RESOURCE_NOT_FOUND`, one `ENTITY_NOT_FOUND` issue per missing ID |
| 422 | An imported subgraph would be removed without confirmation | `DOMAIN_RULE_VIOLATION`, one issue per unconfirmed subgraph, `details` below |
| 500 | Unexpected failure | Standard error |

The 422 `details`:

```ts
details: {
  requiredConfirmations: {confirmedImportedSubgraphSystemIds: string[]};
  wouldDelete: DeleteUsecasesResult;
}
```

`requiredConfirmations` lists every imported subgraph the request would remove, under the request's own field name, so the client can merge it into its original request unchanged. `wouldDelete` is what the confirmed request returns if nothing changes in between.

### 4.2 Issues

- New code `ARC-UC-IMPORTED-SUBGRAPH-REMOVAL-UNCONFIRMED` (`ISSUE_CODE.UC_IMPORTED_SUBGRAPH_REMOVAL_UNCONFIRMED`), added through the add-issue skill.
  - Severity Error; HTTP 422 through `DomainRuleViolationException`.
  - Impacted entity: the imported subgraph. `impactedUsecases`: the requested use cases that contain it. The client already marks these in the use-case list, so the issue needs no `usecases` role. No params, no fix options.
  - Message: `Subgraph 'Mic in' (0x00000002) is imported, and no other use case uses it, so deleting the selected use cases removes it from this file. Confirm its removal to delete the use cases.` It describes the use cases instead of naming them, because a use case's name includes its full key list. Names only, no system IDs.
  - One issue per unconfirmed imported subgraph, including one without modules. The handler builds the fact; a use-case issue factory waits for a second use-case issue.
- Existing `ENTITY_NOT_FOUND` (`EntityIssueFactory.notFound`) for missing use cases.
- `DomainRuleViolationException` gains an optional `details` argument. `AllExceptionsFilter` passed `details` on for other domain exceptions but dropped it for this class, so it now passes it on here too. No earlier thrower sets `details`, so their responses are unchanged.

### 4.3 Ports

`UsecaseRepository` (`packages/core/src/application/ports/persistence/repositories/usecase/usecase.repository.ts`) gains:

```ts
/**
 * Deletes each use case with its key values, subgraph memberships, subgraph
 * pairs and category links. A row created in this session loses its pending
 * CREATE; a committed row gets a DELETE. Rows already absent from effective
 * state are skipped. Subgraphs and category definitions are not touched.
 */
deleteUsecaseAggregates(
  usecaseSystemIds: readonly number[],
  fileSystemId: number,
  options?: EditOptions,
): Promise<void>;
```

No other port changes. The cascade uses existing methods: `findUseCases`, `findAllUseCases`, `findSubgraphAggregates`, `findModulesBySubgraphIds`, `findIntraUcLinks`, `getAllLinks`, `findOrphanSubsystemSystemIds`, `hasSubsystems`, `getSubsystems`, `deleteSubsystem`, `deleteSubgraph`, `removeSubgraphReferences`.

### 4.4 Transactions

`DeleteUsecasesHandler` owns one transaction. Validation, planning, every write, the confirmation check and issue rendering happen inside it. It commits only when every requested use case exists and every imported subgraph to remove is confirmed; any other outcome rolls back.

### 4.5 Persistence

No schema change. Committed relationship rows get explicit DELETE actions. The fixed-order executor already deletes `UsecaseGkvValues`, `UseCaseCategoryJoin`, `UseCaseSubgraph` and `UseCaseSubgraphPair` before `UseCase` (`fixed-order-executor.ts:90–136`).

## 5. Design

### 5.1 Components

All in `@arc/core` (`packages/core/src/application/usecase-designer/`) unless noted.

| Component | Location | Role |
|---|---|---|
| `DeleteUsecasesCommand`, `DeleteUsecasesHandler` | `usecase/delete/` | Command with `requiresSession` and `allowedModes = [Designer]`; handler owns the transaction, and its deletion services are optional constructor parameters, as in `ApplyChangesHandler`. Registered in `CommandHandlerRegistry` |
| `UsecaseDeletionPlanner` | `usecase/delete/` | Pure: works out exclusive subgraphs, imported ones and FR-DU-03 links from effective reads |
| Request and result schemas | `usecase/dto/delete-usecases.schema.ts` | §4.1 |
| Summary builder | `usecase/delete/usecase-deletion-summary.ts` | Pure: merges the results of every delete into the §4.1 summary |
| `SubgraphDeletionService` | `subgraph/delete/` | Deletes subgraphs through `ModuleDeletionService`, and module-less ones directly; returns each module's result in deletion order, unmerged |
| `SubsystemDeletionService` | `subsystem/delete/` | Check-and-delete moved out of `DeleteSubsystemHandler`, which then uses it; adds emptied-subsystem cleanup |
| D5 change | `ModuleDeletionService` | `allowImportedSubgraph` option; Delete Module behaviour unchanged by default |
| `deleteUsecaseAggregates` | `@arc/persistence`, `use-case.repository.ts` | D6 |
| Controller, DTOs | `@arc/api`, `usecase.controller.ts`, `usecase/dto/` | Replace the stub; inject `CommandBus` |

### 5.2 Flow

1. Start the transaction and deduplicate the IDs. Read the requested use cases with `findUseCases` (effective). Any missing ID fails with 404.
2. Plan, with reads only:
   - survivors: `findAllUseCases` (effective) minus the requested use cases;
   - exclusive subgraphs: members of requested use cases that no survivor contains;
   - imported: exclusive subgraphs whose aggregate (`findSubgraphAggregates`) has `isImported`;
   - FR-DU-03 links: data and control links from `findIntraUcLinks` whose two subgraphs both survive, and whose pair a requested use case covers and no survivor covers (`buildUsecaseCoverage`);
   - subsystems that are already empty (`findOrphanSubsystemSystemIds`), and whether the file has subsystems (`hasSubsystems`).
3. If an imported subgraph is unconfirmed, render its issues now, so names come from the state before the delete. The names for the logs are read before any write too, because a use case created in this session cannot be named once it is deleted.
4. Delete the use cases with `deleteUsecaseAggregates`.
5. Delete the FR-DU-03 links one at a time with `deleteBySystemId`. Subsystem segments and control intents are handled as in Delete Module.
6. Delete the exclusive subgraphs through `SubgraphDeletionService`, in full link-deletion mode. `allowImportedSubgraph` is set for every planned imported subgraph, confirmed or not, so the summary is complete; an unconfirmed one makes step 9 roll back.
7. Delete subsystems that are now empty and were not before, with any already-empty subsystem inside them, children first. Before deleting each one, delete any segment that still has it as an endpoint, so no segment is left pointing at its ports. Such segments exist only as pending edits; committed ones are deleted with their links.
8. Build the summary under the §4.1 rules (`buildUsecaseDeletionSummary`). Drop `updated.usecases` from the module results (step 4 already removed the memberships), and drop deleted subsystems from `updated.subsystems`.
9. If step 3 rendered issues, throw `DomainRuleViolationException` with those issues and `details`, and roll back. Otherwise commit and return `{groupId, response}`.

Use cases are deleted before subgraphs, so the subgraph lifecycle finds no memberships of the requested use cases. Planning runs before any write because it needs the requested use cases' memberships and pairs.

### 5.3 Logging

- `usecase.delete.committed` (info, after commit).
- `usecase.delete.confirmation_required` (info, before rollback).
- `usecase.delete.failed` (error, with `error`): every other failure, the 404 included, as in Delete Module.

Descriptions name use cases and subgraphs through `EntityNamer`, read before any write. An entity without a name falls back to its hex ID from `BinaryUtils.toHexString`.

## 6. Error handling

| Failure | Client sees | State |
|---|---|---|
| Malformed body | 400 | Command not run |
| No session or wrong mode | 403 | Command not run |
| Unknown or already-deleted use case | 404, one issue per ID | Rolled back |
| Unconfirmed imported subgraph | 422, issues and `details` | Rolled back |
| Reducer conflict or persistence error | 500 | Rolled back |

## 7. Session behaviour

- In Designer, the deletes are MANUAL and STAGED and apply at commit.
- Because of D3, a subgraph kept only by an unstaged use case blocks the commit until that use case is staged.
- Discarding the session undoes the delete. There is no selective undo yet.

## 8. Known limitation: routing in the same session

Routing does not see a pending manual use case delete:

- It reads use cases from committed data (`routing-graph-snapshot-builder.ts:92–94`) and re-applies only manual creates and updates (`effective-usecase-catalog.ts:21–37`).
- A deleted subgraph marks every committed use case that contains it for deletion, including a use case already deleted by hand (`topology-decision-analysis.ts:157–172`). Selecting that use case returns 404 (`auto-routing-preparation.service.ts:127–143`), and staging a second delete is rejected (`pending-target-reducer.ts:374–379`), so routing rolls back.
- Classification can still match new candidates against the deleted use case (`projected-usecase-topology.ts:80–112`).

Documented workflow: delete use cases in a session of their own, commit, then run routing. The API does not enforce this. Routing should treat a staged manual use case delete as deleted, in line with FR-CS-07A (F-1).

## 9. Testing intent

**Unit** (`packages/core/tests/unit/`, fake ports; the handler tests use fake deletion services):

- Missing or already-deleted ID → 404 with one `ENTITY_NOT_FOUND` per ID; rollback; nothing written. Never defer (rollback).
- Duplicate IDs → each use case deleted once.
- Planner, written test-first. Never defer (algorithm):
  - shared subgraph kept; subgraph also in another requested use case deleted; subgraph kept by an unstaged survivor kept;
  - data link kept by a survivor pair in its direction; deleted when only requested use cases cover it; not kept by a survivor pair in the reverse direction;
  - control link kept by a survivor pair in either direction;
  - links covered by no requested use case untouched; INTER_USECASE links deleted only with a deleted subgraph.
  - The planner has no tests for two of these bullets: the unstaged survivor and the INTER_USECASE links. The effective reads the handler passes to the planner guarantee them.
- Unconfirmed imported subgraph → 422, one issue per subgraph, `requiredConfirmations` lists every imported subgraph, `wouldDelete` equals the confirmed result; rollback. Never defer (rollback).
- Confirmation that covers the set, with extra IDs ignored → imported subgraph removed whole. The imported check is skipped for exactly the planned imported subgraphs, and the handler commits only when all are confirmed.
- Subsystems: newly empty ones deleted children first; already empty ones kept, unless inside a deleted one; deleted ones absent from `updated.subsystems`. The already-empty subsystems and `hasSubsystems` are read before the first write.
- Each container reported once, with its final stack size; never both deleted and updated.
- Summary: every deleted module and link, each once; a segment under its link, or in the unresolved arrays; subsystem fields only for files with subsystems.
- `DeleteSubsystemHandler` behaviour unchanged after the extraction.

**Integration** (`packages/infrastructure/persistence/tests/integration/`). Never defer (data integrity):

- `deleteUsecaseAggregates` on a committed use case records deletes for the root, key values, memberships, pairs and category links; commit removes them and keeps subgraphs and category definitions.
- On a session-created use case it leaves no pending rows, and commit succeeds.
- On a committed use case with pending relationship CREATE or UPDATE rows, those rows are removed, and commit succeeds.
- Rows already pending deletion, for example from Delete Module, are skipped.

**E2E** (`packages/api/tests/e2e/`). Never defer (contract status codes, and the data-integrity case below):

- 200 summary for a file with subsystems and for one without.
- 400 for empty `usecaseSystemIds` and for a non-decimal ID.
- 403 without a session and in a DiffMerge session.
- 404 for an unknown ID; the existing use cases are still listed by `GET /usecases`.
- 422, then a re-send with `details.requiredConfirmations` merged into the request → 200, equal to `wouldDelete`. Assert the wire value of the new issue code.
- A use case whose exclusive subgraph sits inside a subsystem:
  - the subsystem is deleted, with the segments at its ports;
  - the commit then succeeds with no `ARC-COMMIT-ORPHAN-*` issue;
  - no segment with the subsystem as an endpoint remains.

  This was planned as two integration tests. Core tests cannot use persistence, and the real `UnitOfWork` lives in `@arc/api`, so it is one e2e test. The fixture has no subsystems, so the test creates one and moves the subgraph into it.

## 10. Implementation slices

Delivered with the `deliver` skill, from 2026-12-19 to 2026-12-28:

| Slice | Content |
|---|---|
| 1 | Persistence: `deleteUsecaseAggregates` and its integration tests |
| 2a | `ModuleDeletionService` option `allowImportedSubgraph` |
| 2b | `SubgraphDeletionService`; `SubsystemDeletionService`, with `DeleteSubsystemHandler` moved onto it |
| 3a | `UsecaseDeletionPlanner` (test-first); request and result schemas |
| 3b | Summary builder (test-first) |
| 3c | Command, handler, registry, the new issue (add-issue skill), `DomainRuleViolationException.details` with the `AllExceptionsFilter` fix, logging |
| 4 | API: controller, DTOs, Swagger regeneration (`pnpm run generate:swagger`), e2e tests, and the endpoint list in `.ai/context/CLAUDE.md` |

## 11. Open questions and follow-ups

| # | Item | Owner | Blocking? |
|---|---|---|---|
| OQ-1 | Deleted entities keep their `entity_reviewed_at` rows, which have no foreign key; Delete Module does the same. Confirm downloads ignore them, or add cleanup to both deletes. | Download-file owner | No |
| F-1 | Routing treats a staged manual use case delete as deleted (§8). | Use-case-creator owner | No |
| F-2 | `UsecaseRepository.delete()` leaves the relationship rows of session-created use cases (D6); fix it for routing's callers. Findings (2026-12-21): it has one caller (`topology-change-stager.ts:129`); the session-created case can no longer be reached; a possible MANUAL edge case is unverified. Its JSDoc now says it is safe only for a committed use case without pending relationship rows. | Use-case-creator owner | No |
| F-3 | Fix options that call an API and return its response; then add one to the new issue. | Developer | No |
| F-4 | Optional dry-run preview for any delete. | Developer | No |
| F-5 | If deletes turn out slow, replace the per-module loop with a set-based cascade. Baseline on the e2e fixture (2026-12-21): one Delete Module request takes about 104 ms, and the worst use case (15 modules) about 1.6 s. | Implementer | No |
| F-6 | Orphan subsystem segments (segments with no link) are never cleaned up, whatever creates them. End session discards only unstaged edits; commit rejects incomplete chains but ignores segments that start at no module. This feature deletes only the segments at subsystems it deletes. Handle them in commit's chain resolution, with a clear issue and a "delete these segments" fix option. | Developer | No |
| F-7 | Routing leaves orphan links when it deletes a use case: it warns with `ARC-ROUTING-ORPHAN-*`, then commit blocks with `ARC-COMMIT-ORPHAN-*`, and the user deletes the links by hand. The options are for routing to propose the link deletes (a design change), to add a "Delete link" fix option, or no change. `deleteUsecaseAggregates` is not a fix: it deletes no links and would break `cancelPendingDelete`. | Use-case-creator owner | No |

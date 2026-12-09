<!--
 Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 SPDX-License-Identifier: BSD-3-Clause
-->

# Use-case routing architecture

This document maps implementation and extension boundaries. [Requirements](../reqs/requirements.md)
own functional intent, [routing](routing.md) owns shared contracts/invariants,
[commit](commit.md) owns acceptance/persistence, and the [feature guide](../wiki/README.md)
owns client usage. The [phase walkthroughs](../wiki/phases/README.md) explain local
code flow for new developers. Historical plans are not authorities.

## Components and ownership

```text
ProjectController + request DTOs + SessionGuard
  -> CommandBus / explicit registry / session-bound UnitOfWork
     -> CreateUsecasesHandler | CreateManualUsecasesHandler
        -> subsystem resolution + request normalization
        -> prepared RoutingGraphSnapshot
        -> RoutingEngine (12 ordered phases)
        -> attachChangeDetails (same transaction)
        -> commit pending edits
  -> mapCreateUsecasesResponse -> ApiResult

stage/unstage -> edit-action status
commit-changes -> ApplyChangesHandler -> staged projection/checks -> apply edits
apply-fix -> explicit FixCommandDispatcher -> registered fix command
```

| Layer | Implementation | Responsibility |
| --- | --- | --- |
| API | [ProjectController](../../../packages/api/src/presentation/rest/modules/project/project.controller.ts), [UseCaseController](../../../packages/api/src/presentation/rest/modules/usecase/usecase.controller.ts) | HTTP/session boundary, validation and mapping; reads are separate queries. |
| CQRS | [CommandBus](../../../packages/core/src/application/orchestration/command-bus.ts), [command registry](../../../packages/core/src/application/orchestration/cqrs/registries/command-handler-registry.ts) | Session policy, UoW/group ID, handlers, defensive rollback/release. |
| Application | [Routing source](../../../packages/core/src/application/usecase-designer/use-case-creator/) | Preparation, engine, topology/collision decisions, proposals and details. |
| Domain | [UseCase](../../../packages/core/src/domain/entities/usecase-data/usecase/usecase.ts), [data-chain service](../../../packages/core/src/domain/services/subsystem-data-links/datalink-chain-resolution.service.ts), [control-chain service](../../../packages/core/src/domain/services/subsystem-control-links/control-chain-resolution.service.ts) | Entity invariants and pure chain algorithms. |
| Ports | [UsecaseRepository](../../../packages/core/src/application/ports/persistence/repositories/usecase/usecase.repository.ts), [CommitProjectionQuery](../../../packages/core/src/application/ports/persistence/commit-projection-query.ts) | Framework-independent writes, transaction-bound reads and staged projection. |
| SQLite | [Usecase adapter](../../../packages/infrastructure/persistence/src/persistence-typeorm-sqllite/repositories/usecase/use-case.repository.ts), [PendingChangeWriter](../../../packages/infrastructure/persistence/src/persistence-typeorm-sqllite/services/pending-change-writer.ts) | Overlay reads and latest-state writes, not controller-side routing policy. |

Core stays independent of NestJS, TypeORM, and Node APIs. Use `.js` imports and
explicit CQRS registration. Fix commands also need the API
[FixCommandDispatcher](../../../packages/api/src/infrastructure-wrapper/validation/fix-command-dispatcher.ts).

## Transaction and response boundary

Both create handlers reject duplicate active SG IDs before a transaction. Inside
it they prepare input, run routing, render issues and read details. Failed results
become domain exceptions; errors roll back chain edits, cleanup and proposals.
The handler owns normal transactions; the bus is a safety net.

[attachChangeDetails](../../../packages/core/src/application/usecase-designer/use-case-creator/shared/attach-change-details.ts)
reads `UsecaseRepository.findUseCaseChangeDetails` **before commit**. A details-read
failure rolls back. There is no post-commit query/retry/compensation workflow; the
controller only maps `RoutingCommandOutcome`. Old change-details query references
do not describe the active create path.

This transaction persists pending actions, not final graph changes. Applying them
is a different command described in [commit](commit.md). Routing has no shared
mutable state between requests; session state is explicit and persisted.

## Durable design decisions

- **Concrete sequential engine:** [createRoutingEngine](../../../packages/core/src/application/usecase-designer/use-case-creator/engine/create-routing-engine.ts)
  supplies concrete phases. The engine awaits synchronous/asynchronous results
  in fixed order and fails fast. Parallel phases would change dependencies/error
  behavior; there is no generic plugin phase framework.
- **Prepared graph:** traversal/classification uses one snapshot. Repositories
  enter only phases needing reads/writes; the whole engine is not claimed pure.
- **Positive selection, complete evidence:** routable links are filtered;
  overlay/committed catalogs and deletion evidence remain separate. Request
  omission must never become evidence of physical deletion.
- **Logical structure versus physical support:** members/pairs persist in
  usecases; parallel links, control, MDF and EC support have different semantics.
- **Manual intent survives generation:** automatic cleanup targets only current
  session AUTO_ROUTING actions. Manual choices carry dependencies and precedence.
- **Replay, not trusted candidates:** stable collision IDs correlate choices,
  but replay revalidates state; it is not general optimistic concurrency control.
- **Independent acceptance:** commit checks the staged projection, so graph edits
  cannot bypass safety simply by not calling routing.

## Structural update extension boundary

**Planned, not available:**
`PUT /arc-api/v1/projects/:projectId/usecases/:usecaseSystemId/structure`.
There is no route, dedicated schema, command or registered handler. Incremental
automatic routing is not an equivalent replacement API.

The preserved contract is:

```typescript
// Planned request: ONE case per member, unlike create's string[][] alternatives.
{
  activeSubgraphs: Array<{systemId: string; valueSystemIds: string[]}>;
  dataLinkSystemIds: string[];
}
// Planned payload inside the standard API envelope.
{
  usecase: {
    systemId: string;
    keyValuePairs: KeyValuePairDto[];
    usecaseAliasId?: number;
    usecaseAliasName?: string;
    usecaseCategory?: string;
    changeId: string;
    subgraphSystemIds: string[];
    subgraphPairs: Array<{sourceSubgraphSystemId: string; destSubgraphSystemId: string}>;
  };
  groupId: string;
}
```

Use a dedicated handler, not a third routing mode. Reuse pure SGKV/GKV validation
and pending writes; extend `applyStructuralChange` for GKV replacement as well as
members/pairs. Preserve identity, MANUAL provenance, `referencedComponents` with
no control IDs, and content-only SGKV assignments. Use core Zod schemas and thin
API `createZodDto` classes. Future success is 200; malformed input, invalid session,
missing entities, GKV conflict (409), and semantic errors need explicit contracts.
Recompute internal type without exposing it in this planned snapshot. Confirm
link-ID normalization and the shared public key/value schema when implementing.

## Implementation gaps and open questions

These are not intentionally supported alternatives to the requirements.

| Finding | Evidence and consequence |
| --- | --- |
| EC/MDF pre-validation can miscount valid chains | `RoutingGraphSnapshotBuilder.build` loads catalog members but classifies only selected effective members. `PreValidationPhase.run` checks file-wide usecases with only `mdf.effective`, even when retaining deleted EC links. Out-of-scope MDF interiors and deleted-MDF/direct-bypass cases can appear as multiple logical connections. Combined regression coverage is needed; existing tests cover pieces, not a complete reproduction of both cases. |
| EC-only changes can lack a routing trigger | `SeedDetectionPhase.addLinkSeeds` considers NORMAL edits, not EC edits. With selected UCs, unchanged filtered KV content, no newly unrepresented/out-of-selection SG and no other reconstruction cause, an added EC connection can leave an empty cone and no boundary candidates. The intended connection-addition workflow needs a focused regression and a decision on the trigger; see EC-G03 in [requirements](../reqs/requirements.md#known-gap-ec-acceptance-cases). |
| New manual EC cardinality is not checked at the same boundary | `PreValidationPhase` checks effective committed/manual UCs loaded before the new request's candidate exists. Manual expansion/classification and `validateNewUsecases` do not add the equivalent logical-crossing count for a new manual candidate. EC-G04 needs a full creation/commit regression; existing-catalog validation is not proof of complete enforcement. |
| Commit type-coherence intent differs from current tests | `validateNewUsecases` calls the common pair-support predicate without a type-specific branch; `new-usecase-validator.spec.ts` explicitly accepts control-only support on a LINKED UC. Older requirements demanded stricter LINKED support. Existing-UC impact still detects lost LINKED direction, so confirm this asymmetry before claiming or implementing uniform coherence. |
| Automatic HTTP/Swagger mismatch | `createUsecases` has no 200 override; [E2E](../../../packages/api/tests/e2e/project/create-usecases.e2e-spec.ts) expects 201. Swagger says 200 and describes committed reconciliation, placeholder issues, and idempotency. Actual behavior generates pending proposals with real issues. Do not promise stable regenerated IDs. |
| Manual Swagger describes old discovery | `createManualUsecases` operation text retains selected-relationship discovery wording; `assembleManualTopology` uses only supplied included links. |
| Different island classifiers | Manual control participation forces ISLAND unless EC; automatic control augmentation does not. Product intent should be confirmed before unifying them. The general zero-pair classifier returns LINKED; an isolated warning does not guarantee stored ISLAND. |
| No optimistic baseline validation | `PendingChangeWriter` captures `session_entity_versions`; the commit/apply path does not compare them with current versions. Session exclusivity/transactions are not a stale-version guarantee. Whether enforcement is required remains open. |
| Adjacent usecase write stubs | Alias PATCH and usecase delete in `UseCaseController` throw `NotImplementedException`; internal structural writes nevertheless exist. |
| No independent preview/check route | `preview-changes` is commented out. Old change-details query references are not the create response path; validation runs inside commit, not a separate preflight. |
| Other incomplete workflows | [Pending requirements](../reqs/requirements.md#pending-functionality) include structure replacement, explicit ISLAND recovery, stage-time orphan review, and download cleanup. Structure replacement is not the only unfinished requirement. |

The old legacy acceptance mapping was not a current executable coverage report.
Use the test maps in [routing](routing.md#tests-and-investigation) and
[commit](commit.md#tests-and-investigation), adding regressions for actual gaps
rather than reinstating obsolete collision/cycle semantics or historical counts.

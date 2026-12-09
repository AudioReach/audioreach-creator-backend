<!--
 Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 SPDX-License-Identifier: BSD-3-Clause
-->

# Phase 12: Response builder and transaction-bound details

[Phase index](README.md) · Previous: [Routing change staging](11-routing-change-staging.md) ·
Continue: [Commit acceptance](../../design/commit.md)

## The small phase and the larger response workflow

[ResponseBuilderPhase.run](../../../../packages/core/src/application/usecase-designer/use-case-creator/phases/response-builder.phase.ts)
only packages emitted root descriptors and the ambient command group ID. The
name does not mean it constructs the HTTP response, queries before/after state
or commits the transaction.

It receives the context and group ID, calls `createEmptyRoutingOutcome`, assigns
`context.routingOutcome` and returns OK. It runs identically in both modes, does
no I/O and has no explicit validation/failure/warning branches.

## Engine outcome versus command outcome

The [outcome contracts](../../../../packages/core/src/application/usecase-designer/use-case-creator/contracts/routing-outcome.ts)
separate two objects:

| Contract | Fields | Producer |
| --- | --- | --- |
| `RoutingOutcome` | `emittedChanges`, `groupId` | Phase 12 |
| `RoutingCommandOutcome` | Readable `changes`, rendered `issues`, `groupId` | Create handler after the engine |

`createEmptyRoutingOutcome` copies the descriptor array even when it is non-empty;
its name is not a promise of zero changes. It does not deep-copy each descriptor.
Warnings are on the engine's `Result`, **not a property of RoutingOutcome**.
The engine has a fallback outcome if the field is unexpectedly absent, but normal
ordered execution invokes this phase.

## Follow the create handler after the engine

[Automatic](../../../../packages/core/src/application/usecase-designer/use-case-creator/create-usecases/create-usecases.handler.ts)
and [manual](../../../../packages/core/src/application/usecase-designer/use-case-creator/create-manual-usecases/create-manual-usecases.handler.ts)
handlers follow the same successful-result boundary:

1. Run the engine inside the already-open transaction.
2. `renderOrThrow` converts issue facts to rendered issues and rejects failures.
3. [attachChangeDetails](../../../../packages/core/src/application/usecase-designer/use-case-creator/shared/attach-change-details.ts)
   calls `UsecaseRepository.findUseCaseChangeDetails` for emitted descriptors.
4. Pair those details with rendered warnings and group ID.
5. Commit the transaction containing pending edit actions, then return the
   command outcome to the controller for DTO mapping.

The details read happens **before commit in the same UoW**. If it throws, the
handler rolls back. There is no post-commit projection retry, compensation or
separate QueryBus request on this path.

## What the details query does

The repository delegates to
[findUseCaseChangeDetails](../../../../packages/infrastructure/persistence/src/persistence-typeorm-sqllite/queries/usecase/db-usecase-query-service.ts).
The query:

1. Returns `[]` for zero descriptors and rejects duplicate emitted UC IDs.
2. Resolves the active session and loads committed/overlay UCs and data/control
   links in parallel for the affected UCs/file.
3. Resolves GKV value definitions for both UC views; missing references throw.
4. Builds before/after snapshot maps. Supporting data links match directed stored
   pairs; control links match either orientation. Link rows are deduplicated and
   sorted by ID.
5. Maps in descriptor order, preserving operation/source/change ID, and validates
   each operation's null-boundary contract.

| Operation | Committed `before` | Latest overlay `after` |
| --- | --- | --- |
| CREATE | Null | Present |
| UPDATE | Present | Present |
| DELETE | Present | Null |

An inconsistent boundary throws instead of returning an unreadable accepted
operation. `after` means latest effective session state, not just this invocation's
delta. `before` is committed state, not the previous automatic proposal.

## Mapping to the API

[mapUsecaseChangeDetails](../../../../packages/core/src/application/usecase-designer/usecase/dto/usecase-change-details-dto.ts)
stringifies UC/change/member IDs and maps `isEc`, GKV, alias/category metadata and
supporting links. The
[response mapper](../../../../packages/api/src/presentation/rest/modules/project/dto/create-usecases-response.dto.ts)
produces `{changes, issues, groupId}` inside the normal API envelope.

Phase 10's internal `orphanCandidates` list is not separately exposed here;
its warning facts appear as rendered issues. Exact matches can legitimately
produce no descriptor and therefore no details. Commit acceptance remains a
separate operation after this response.

## Worked example

UC `100` has a root UPDATE descriptor after MDF normalization. Committed `before`
contains members `10,30` and supporting direct-link topology; overlay `after`
contains `10,20,30` and the replacement chain's supporting links. The descriptor
identifies the root edit; the query reads actual relationship state rather than
reconstructing it from change ID alone. If an unresolved GKV reference prevents
the snapshot read, neither the pending normalization nor its response is committed.

## Debugging and tests

Inspect Phase 11's descriptors first, then group ID, query session resolution,
committed/overlay UC fetches, supporting links and null boundaries. A missing
change is different from a details-read exception. Verify rollback on the latter,
and distinguish internal numeric IDs from their wire strings.

[Create handler tests](../../../../packages/core/tests/unit/application/usecase-designer/use-case-creator/create-usecases/create-usecases.handler.spec.ts)
verify descriptor-driven detail reads and rollback when details fail.
[Query integration tests](../../../../packages/infrastructure/persistence/tests/integration/queries/usecase/db-usecase-query-service.spec.ts)
assert committed-before/latest-overlay-after, descriptor order/source and
complete effective relationships.
[Controller tests](../../../../packages/api/tests/unit/presentation/rest/modules/project/project-create-usecases.controller.spec.ts)
check mapped details/string IDs. There is no dedicated Phase 12 test suite in
the inspected tree; these tests and engine tests cover its response boundary.

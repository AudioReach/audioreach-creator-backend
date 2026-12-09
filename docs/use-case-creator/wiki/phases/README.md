<!--
 Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 SPDX-License-Identifier: BSD-3-Clause
-->

# Routing code walkthroughs for new developers

These pages explain **what the current code does**, including helper calls,
intermediate state, failure branches, examples and tests. Start with the
[feature guide](../README.md) for API usage and vocabulary, then
[architecture](../../design/architecture.md) for package and transaction ownership.
The [routing design](../../design/routing.md) owns cross-phase contracts and
invariants; these pages own the detailed phase-by-phase walkthrough.

## Recommended reading order

| Page | Question it answers | Main output |
| --- | --- | --- |
| [0. Input normalization](00-input-normalization.md) | How does a request become engine input? | `RoutingInput`, before the context exists |
| [1. Pre-validation](01-pre-validation.md) | What must be valid before analysis? | Blocking issues or initial warnings |
| [2. Topology change analysis](02-topology-change-analysis.md) | What happened to existing usecases? | `topologyChangeAnalysis` |
| [3. Island transition](03-island-transition.md) | Which islands can regain data connectivity? | `islandTransitions` |
| [4. KV resolution](04-kv-resolution.md) | What do the requested value IDs mean? | `kvResolutions` |
| [5. Seed detection](05-seed-detection.md) | Where should automatic routing start? | `seeds` |
| [6. Cone computation](06-cone-computation.md) | Which connected region must it inspect? | `cones` |
| [7. DFS routing](07-dfs-routing.md) | Which directed paths exist? | `dfsPaths` |
| [8. Combination expansion](08-combination-expansion.md) | Which path/value combinations are compatible? | `usecaseCandidates` |
| [9. Classification](09-classification.md) | Create, match, extend, or ask for a choice? | `classifiedUcs`, collision groups |
| [10. Orphan validation](10-orphan-validation.md) | What would remain uncovered? | `orphanCandidates`, warnings |
| [11. Routing change staging](11-routing-change-staging.md) | How do decisions become pending edits? | `emittedUcChanges` |
| [12. Response builder](12-response-builder.md) | How do descriptors become a readable result? | `routingOutcome`, then command response details |

Phase 0 is a preparation label, **not** an entry in the engine's twelve-phase list.
The entry points are [CreateUsecasesHandler](../../../../packages/core/src/application/usecase-designer/use-case-creator/create-usecases/create-usecases.handler.ts)
and [CreateManualUsecasesHandler](../../../../packages/core/src/application/usecase-designer/use-case-creator/create-manual-usecases/create-manual-usecases.handler.ts).

## Understand the shared state before reading a phase

[RoutingEngine.run](../../../../packages/core/src/application/usecase-designer/use-case-creator/engine/routing-engine.ts)
creates a fresh [RoutingContext](../../../../packages/core/src/application/usecase-designer/use-case-creator/contracts/routing-context.ts).
The input is fixed; later phases publish results into named fields. Nullable
fields start as `null`, while collection outputs start empty. Output types are
in [routing-state.ts](../../../../packages/core/src/application/usecase-designer/use-case-creator/contracts/routing-state.ts).

Keep these objects separate:

- **Selection:** the client's positive scope declaration, after ID normalization.
- **Snapshot:** selected routable topology plus full overlay/committed evidence.
- **Path:** ordered SG IDs discovered by DFS; not yet a key/value combination.
- **Candidate:** one topology plus a compatible SGKV assignment and aggregate GKV.
- **Classification:** a decision comparing a candidate with existing usecases.
- **Descriptor:** a reference to a root pending edit, not a snapshot or every row write.

Examples use small numeric IDs and simplified key/value labels for clarity.
They describe phase inputs, not necessarily complete valid HTTP requests.

## Execution and failure rules

The engine awaits each phase sequentially. `Result.fail` stops subsequent phases;
an invariant or repository exception also leaves the engine through the handler.
Warnings accumulate without stopping it. The handler rolls back the transaction
on failure, including any preparation cleanup and Phase 11 writes.

Most algorithms compute results locally before publishing them. This prevents
partial context output, but **does not itself provide database rollback**. Phase
11 depends on the handler-owned transaction. Do not assume that calling a phase
twice on an existing context is safe: several phases append outputs. Production
execution starts a fresh context for each run.

Manual mode shares validation, KV expansion, classification and staging. It
publishes an empty Phase 2 analysis and skips automatic island/seed/cone/DFS work;
its topology was assembled in preparation. The individual pages explain where
branches occur, rather than treating manual creation as a separate engine.

Collision replay uses preparation and Phases 1–9, then its dedicated resolution
stager. It does not run the ordinary Phase 10–12 path for a single choice. See
[collision replay](../../design/routing.md#same-gkv-groups-and-replay).

## Using the pages during a bug investigation

1. Capture mode, selection, session/source/status/group, and the failing issue.
2. Inspect the phase's producer inputs before stepping through its algorithm.
3. Compare routable, overlay and committed data: omission, deletion and historical
   support are different facts.
4. Follow the named helper branch; use the linked tests as executable examples.
5. Test both the phase and an engine/handler regression for cross-phase changes.

Commit checks and SGKV persistence happen **after routing**, in a separate
acceptance workflow. Continue with [commit design](../../design/commit.md), not
an imagined Phase 13.

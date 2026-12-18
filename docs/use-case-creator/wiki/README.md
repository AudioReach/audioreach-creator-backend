<!--
 Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 SPDX-License-Identifier: BSD-3-Clause
-->

# Use-case routing: feature guide

Use-case routing turns an audio graph into logical configurations. Each usecase
combines selected key/value settings with member subgraphs and their relationships.
Automatic routing discovers data paths; manual creation lets you choose the
relationships. Both save pending edits for review, not immediately committed graph
changes.

Start here for usage. The [requirements](../reqs/requirements.md) define scope and
pending functionality. Maintainers should use [architecture](../design/architecture.md),
[routing internals](../design/routing.md), and [commit internals](../design/commit.md).
New to the code? Follow the [routing phase walkthroughs](phases/README.md), from
request preparation through Phase 12. Each page explains inputs, helper calls,
intermediate state, failure behavior, examples and debugging tests. This page
owns API usage; the phase pages explain implementation details.

For same-GKV replacement, follow the
[code walkthrough](issue-261-replacement-code-walkthrough.md), including the
repository's type-field storage and MANUAL source-preservation checks.

## What is available

All routes below are under `/arc-api/v1/projects/:projectId`. Authenticate using
the API's Bearer token. Routing requires an active DESIGNER or DIFF_MERGE session;
the server resolves it from the project, not from a session ID in the routing body.

| Operation | Method and suffix | Current behavior |
| --- | --- | --- |
| Start editing | `POST /start-session` | Body `{"mode":"DESIGNER"}`; only one active session per file. Current success uses POST's default 201. |
| Automatic routing | `POST /create-usecases` | Discover/reconcile the supplied scope; success is currently 201 despite Swagger's 200. |
| Manual creation | `POST /create-manual-usecases` | Build the supplied topology; success 200. |
| Accept proposals | `POST /stage-usecases` | Body `{"systemIds":["<usecase ID>"]}`; success 200. |
| Unselect proposals | `POST /unstage-usecases` | Same body; keeps edits pending, success 200. |
| Apply an offered fix | `POST /apply-fix` | Submit the issue's `commandType` and `commandPayload`; success 200. |
| Commit accepted work | `POST /commit-changes` | Body `{}`; applies all STAGED session actions, success 200. |
| Abandon pending work | `POST /discard-changes` | Body `{}`; removes all pending session edits, success 200. |
| Finish editing | `POST /end-session` | Success 200; rejects remaining STAGED edits, otherwise discards UNSTAGED edits. |

Usecase reads are available under `/usecases`: `GET /` and
`GET /filtered-by-subsystem` with optional filters, and `POST /components/query`
or `/components/query-with-subsystems` with
`systemIds`. They are read operations, not an independent pending-change preview
or commit-check API. See [UseCaseController](../../../packages/api/src/presentation/rest/modules/usecase/usecase.controller.ts)
for the exact read filters and response models.

## Typical workflow

1. Open/import a project, obtain graph/value/link IDs through the read APIs, and
   start a DESIGNER session.
2. Make graph edits as needed. Choose active subgraphs, their SGKV alternatives,
   and the complete link selection for the routing scope.
3. Call automatic routing or manual creation. Review returned changes/issues.
   Resolve blocking problems or use an offered collision fix, then retry as needed.
4. Automatic proposals start UNSTAGED: stage the usecases you accept. Manual
   changes and collision choices start STAGED; unstage them if not ready.
5. Commit. Commit checks all accepted work together and can reject dependencies
   or topology problems even when routing succeeded. Fix or discard, then retry.
6. End the session. Remaining UNSTAGED proposals are discarded.

**Important:** rerunning automatic routing removes the session's previous
AUTO_ROUTING proposals, including ones already staged. It preserves manual edits,
but is not guaranteed to preserve regenerated IDs. Discard abandons graph edits
too, not just routing results.

## Constructing routing requests

IDs in routing request/response fields are strings. Examples use illustrative
decimal IDs; replace them with IDs from your project, not module-definition
natural IDs or SGKV record IDs.

```json
{
  "activeSubgraphs": [
    {"systemId": "10", "valueSystemIds": [["101"], ["102"]]},
    {"systemId": "20", "valueSystemIds": [["201"]]}
  ],
  "includedDataLinkSystemIds": ["301"],
  "includedControlLinkSystemIds": []
}
```

| Field | How to populate it |
| --- | --- |
| `activeSubgraphs` | Every SG in this run, once. Each inner `valueSystemIds` array is one SGKV alternative containing **value-definition system IDs**. An empty outer array declares no selected values; MDFs must have only empty contributions. |
| `includedDataLinkSystemIds` | Complete selected intra-usecase data links whose endpoints are active. Existing links must be included too; this is not just the session's new links. |
| `includedControlLinkSystemIds` | Selected intra-usecase control relationships within the active scope; may be empty. |
| `usecaseSystemIds` | Optional **automatic-only** existing-usecase context, for example `["401"]`. Omit for routing without selected-usecase context; this is not a structural replacement instruction. |

All three common fields are required, though arrays may be empty. Do not use old
`selectedUsecaseSystemIds` or exclusion fields. Intra-subgraph and inter-usecase
links do not drive route discovery and should not populate the included arrays.
Omission excludes a link from this run; it does not delete it from the project.

Included arrays accept canonical link IDs **or subsystem-segment IDs**, mixed if
needed. Segments resolve to their effective parent; duplicate parent IDs are
collapsed. Deleted/unresolved segments or missing parents fail. An incomplete
subsystem chain anywhere in the file can block routing before selected links
are processed.

### Automatic example

Given a normal data link `10 -> 20` (ID `301`) and compatible selected values,
send the example above to `/create-usecases`. The server discovers the directed
path and its valid key/value combinations. Incompatible combinations are pruned;
an entirely incompatible path blocks. An empty GKV creates no usecase.

```bash
curl -X POST "http://localhost:3000/arc-api/v1/projects/$PROJECT_ID/create-usecases" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  --data '{"activeSubgraphs":[{"systemId":"10","valueSystemIds":[["101"]]},{"systemId":"20","valueSystemIds":[["201"]]}],"includedDataLinkSystemIds":["301"],"includedControlLinkSystemIds":[]}'
```

Automatic graph cycles warn rather than loop forever. EC links split logical
routing into left/bridge/right candidates; MDF interiors contribute no key/value
settings. Control links can add pairs inside a generated candidate but do not
discover a route by themselves.

After impactful deletions, include all surviving members and internal links of
affected usecases. When `usecaseSystemIds` is present it must acknowledge every
affected usecase. Automatic requests must also encompass effective session additions;
manual requests do not have that global requirement.

### Manual example

Send the same common request to `/create-manual-usecases`, without
`usecaseSystemIds`, to choose the relationships explicitly. The server uses only
your included links; it does not discover every visible relationship between
active SGs. All selected pairs and isolated members form one topology per valid
combination, even when disconnected. Directed data cycles fail. Control-only
relationships are allowed; manual same-GKV/different-topology creation is rejected.

## Understanding responses

Both create APIs put this payload inside the normal `ApiResult.data` envelope:

```typescript
{
  changes: Array<{
    systemId: string;
    changeId: string;
    operation: 'CREATE' | 'UPDATE' | 'DELETE';
    source: 'AUTO_ROUTING' | 'MANUAL' | 'DIFF_TOOL';
    before: UsecaseSnapshot | null;
    after: UsecaseSnapshot | null;
  }>;
  issues: ApiIssueItem[];
  groupId: string;
}
```

A snapshot contains `isEc`, `gkv`, nullable `alias`/`aliasId`, `categories`,
`subgraphSystemIds`, and supporting `dataLinks`/`controlLinks`. CREATE normally has
no `before`; DELETE no `after`; UPDATE has both. `before` is committed state and
`after` is the current effective session view, not just the delta from this call.
`changeId` identifies the canonical root edit action. An empty `changes` list can
be a valid no-op/exact match. See the
[snapshot schema](../../../packages/core/src/application/usecase-designer/usecase/dto/usecase-change-details-dto.ts)
for exact nested link/value models.

Routing issues are inside this create payload; blocking failures are returned as
errors with issues rather than successful partial changes. Use actual issue
codes/messages and returned entity context, not the old wiki's illustrative names.
Commit returns an `ApiResult` with empty data on success; discard returns `{}`.
A valid empty commit carries a warning, not an automatic HTTP 422.

### Collisions and offered fixes

When several topologies compete for one GKV, show the returned `fixOptions`.
Submit an option unchanged:

```typescript
// POST /apply-fix
{commandType: option.commandType, commandPayload: option.commandPayload}
```

Current collision modes are `SELECT_CANDIDATE`, `KEEP_EXISTING` (if an existing
alternative exists), and `MERGE_ALL`. Selecting replaces an existing owner's
topology but retains its ID, GKV, alias and categories; without an owner it creates
a new usecase. Continue selecting the same ID after replacement;
merging updates it when present. Choices are replayed against current state and
can become stale. Do not synthesize candidate IDs/payloads. Fixes are MANUAL edits
that still need successful commit. A keep choice does not create another same-GKV
usecase or record a new topology. It records a session-scoped MANUAL/STAGED
confirmation on the existing usecase, preserving its content and identity so
rerouting can proceed to orphan checks. Rejected graph components remain available;
uncovered components may still produce diagnostics. The confirmation survives
rerouting and failed commit, and is removed by successful staged application or
discard. It does not bypass dependency or commit validation.
Keep and promotion are compatible: routing may promote the same usecase and report
a real UPDATE, while preserving the MANUAL confirmation. The promotion is a separate
AUTO_ROUTING proposal; stage it to apply its type change at commit. Commit may still
apply normal direction/type corrections when required by the effective graph.

## Troubleshooting and current limits

- **Missing scope:** refresh graph state; include reported surviving SGs/links and
  affected usecases. Do not treat omissions as deletions.
- **Incomplete chain:** finish or remove the unresolved subsystem connection;
  choosing another link does not bypass a file-wide incomplete-chain check.
- **Commit blocked:** inspect all specific issues. Newly introduced orphans and
  broken manual references block; unrelated pre-existing orphans alone do not.
  A stale manual-edit issue can offer a delete-edit fix. UNSTAGED repairs are not
  included in commit.
- **Unexpected EC/MDF rejection:** the known out-of-scope/deleted-MDF
  pre-validation gap is documented in [implementation gaps](../design/architecture.md#implementation-gaps-and-open-questions).
  Do not alter the graph merely to satisfy an incorrect logical-connection count.
- **Unavailable operations:** dedicated structure PUT, explicit keep-as-ISLAND
  recovery, stage-time orphan-choice workflow and SGKV download cleanup remain
  pending. Alias PATCH/usecase delete are stubs; no standalone preview or
  commit-check endpoint is active.

Swagger is available at `/api/docs`, but the create operation text/status can be
stale. The [gap register](../design/architecture.md#implementation-gaps-and-open-questions)
distinguishes implementation defects and unresolved intent from supported behavior.

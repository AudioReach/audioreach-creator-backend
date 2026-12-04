# Converting a Legacy Issue to a Fact

This applies to the Phase 6 migration tasks (T1–T6, GitHub label
`logging-enhancement`) and to any later conversion. The rules, the area
map and the query-service rules below are the complete reference; there is
no other document to read.

## Rules for every conversion

- Convert each `LegacyIssue` producer in the area to an `IssueFact`. Inline
  issue objects (`{code, message, severity}` passed to an exception or a
  `Result`) are producers too.
- Add the `IssueContextMap` entry and the template for each code you touch.
- Render once: inside the unit of work for commands, with
  `IssueRenderer.forQueryServices` for queries.
- Keep the code, severity, fix options, blocking behaviour and transaction
  behaviour unchanged (see "What must not change" below).
- No feature-specific formatter and no hidden lookup service. Identity comes
  from the batched identity reads and `IdentityFormatter`.
- Messages use natural identity. A systemId appears only in the fallback, in
  hex (`systemId: 0x0000002A`).
- Not-found and unresolved-reference issues use `EntityIssueFactory`
  (`domain/issues/entity-issue-factory.ts`), not a new code. This replaces
  `IssueFactory.notFound` and inline `ENTITY_NOT_FOUND` objects.
- Done means: `pnpm run build` passes, eslint reports nothing new on the
  changed files, and the unit and integration tests of the changed
  packages pass.

## Areas: which producers belong to which task

Paths are under `packages/core/src/application/`. Only convert the area you
were asked for. If a producer you need is listed under another task, say so
in the report rather than converting it silently, so the other owner knows.

| Task | Issue | Area | Folders and producers |
|---|---|---|---|
| T1 | #228 | Module | `usecase-designer/spf-module/*` handlers (`add-ckv-parameters`, `add-ckvs`, `add-tags`, `add-tkv-parameters`, `add-tkvs`, `create-module`, `delete`, `get-cal-data`, `get-tag-data`, `patch`, `remove-ckvs`, `remove-tags`, `remove-tkv-parameters`, `remove-tkvs`); `usecase-designer/shared/resolve-port-count-change.ts` (`portCountDecreaseBlocked`, `portCountExceedsDefinition`); `shared/exceptions/domain-rule-violation.exception.ts` (`portCountDecreaseBlocked`); `usecase-designer/shared/build-property-models.ts` (`PROPERTY_PAYLOAD_NOT_FOUND`); the `MOD_*` codes and the `PARAM_*` codes used here |
| T2 | #229 | Subsystem | `usecase-designer/subsystem/*` (`create`, `delete`, `move`, `patch`, `set-filtered-keys`); the `SS_*` codes and their `IssueFactory` methods (`subsystemNotEmpty`, `duplicateSubsystemName`, `circularSubsystemHierarchy`, `duplicateChildComponent`, `duplicateRootMove`, `partialSubsystemConnection`) |
| T3 | #230 | Links | `usecase-designer/data-links/*` (`create`: `create-data-link.handler.ts`, `create-data-link-with-subsystems.handler.ts`, `data-link-endpoint-validation.ts`; `delete`, `get-by-module-port`, `get-subgraph-peer`), with inline codes `SELF_LOOP` (has a systemId in its text), `WRONG_NODE_TYPE`, `PORT_OWNERSHIP_MISMATCH`, `WRONG_PORT_DIRECTION`, `WRONG_SUBSYSTEM_PORT_TYPE`, `PORT_ALREADY_OCCUPIED`, plus `linkClassificationInvalid` and data-link `notFound`. `usecase-designer/control-links/*` (`create` base, `-flat`, `-with-subsystems`; `delete`, `patch`, `get-by-module-port`, `get-subgraph-peer`, `queries`), with `clInvalidInput`, `clTopologyViolation` and control-link `notFound` |
| T4 | #231 | Subgraph and container | `usecase-designer/subgraph/*` (`get-all`, `get-properties`, `get-property`, `get-vcpm-cal-data`, `get-vcpm-ckv`, `set`, `set-property`, `set-scenario` with inline `VSID_CONFLICT`, `set-vsid`); `usecase-designer/subgraph-links/get`; `usecase-designer/container/set-property/validate-module-capability-intersection.ts` (inline `DOMAIN_RULE_VIOLATION`) and `containerTypeIncompatible`, `containerPropMismatch`, `moduleInImportedSubgraph`; `usecase-designer/usecase/*` (`get-all`, `get-components`, `get-component-with-subsystem`) |
| T5 | #232 | Definitions | `definition/key-definition/get-key`, `definition/tag-definition/get-all`, `definition/tag-definition/get-tag`; `edit-session/apply-changes` (`noStagedChanges`) and the stage / unstage handlers (inline `ENTITY_NOT_FOUND`); `services/subsystem-filtered-gkv-service.ts` (`parseError`); `packages/core/src/shared/filter/filter-parser.ts` (inline `FILTER_PARSE_ERROR`) |
| T6 | #233 | Upload and validation | `file-operations/upload-file/services/entity-builders/*`, `file-operations/upload-file/types`, the upload orchestrator's own issues, the `ERROR_CODES` uses in the builders; `packages/core/src/domain/validation/*` (rules, `issue.ts`, `validation-report.ts`) and `application/validation/*` (engine, orchestrator, context builder, commands, queries) |

Overlaps to know about:

- Some `IssueFactory` methods have callers in two areas. For example
  `containerTypeIncompatible` is listed under T4, but its callers are the
  module handlers of T1. Convert it where its callers are, and say in the
  report which other task listed it.
- Upload issues name entities that are not in the database yet. Their
  identity comes from the parsed file, so set `identity` on the references;
  the reads cannot find them. Storing data-loss issues fully rendered
  (`IssueFactory.dataLoss`, the `data_loss_issues` column) is a separate
  task (D1); do not do it as part of T6.
- When the last task is merged, a final task (P7) deletes `LegacyIssue`, the
  remaining `IssueFactory` methods, `ERROR_CODES`, and the legacy path in
  the API mapper and the exceptions. Do not do that inside an area task.

## Query-service parts (the Q parts of a task)

Each area task also changes the reads its handlers use. A read that
returns `Result` with `ERROR_CODES` / `IssueFactory` issues is a legacy
producer too, but it is not converted to a fact: it is changed so that it
cannot produce issues at all.

| Task | Port (`application/ports/persistence/`) |
|---|---|
| T1 | `query-services/spf-module/spf-module-query-service.ts`, `query-services/spf-module/tuning/spf-tuning-config-service.ts` (`ModuleRepository` extends the query service; `findSpfModuleIdentities` moves to it) |
| T2 | `query-services/subsystem/subsystem-query-service.ts` (`SubsystemRepository` extends the query service; `findSubsystemIdentities` moves to it) |
| T3 | `query-services/node/node-query-service.ts` |
| T4 | `query-services/container/…`, `query-services/container-property-definition/…`, `query-services/subgraph-property-definition/…` |
| T5 | `query-services/spf-module-definition/…`, `query-services/driver-module-definition/…` |
| T6 | `repositories/project/project.repository.ts` (`IssueFactory.dbError` becomes a thrown error) |

The persistence implementations are the matching `Db*QueryService` classes
under `packages/infrastructure/persistence/.../queries/`.

For each read:

1. **No `Result` return type.** Return plain data, or a `BatchRead`
   (`application/ports/persistence/batch-read.ts`) for batch reads. A batch
   read is named `find<Plural>` and takes `fileSystemId` first.
2. **Infrastructure errors are thrown.** Remove the per-method try/catch and
   the `ERROR_CODES` / `IssueFactory` issues in the `Db*QueryService`.
3. **Move the callers.** In a command, use `requireOne` / `requireAll`
   (`application/shared/result/require-one.ts`, `require-all.ts`): they
   return the items, or throw `ResourceNotFoundException` (404) with
   rendered not-found / unresolved issues. In a query handler, use
   `failedToIssues(batch)` (`application/shared/result/failed-to-issues.ts`)
   and return `Result.partial(items, issues)`. All three render with
   `renderWithoutReads`, using the identity the read supplied, so the
   callers need no renderer for them.
4. **Merge duplicates.** Make the matching repository extend the query
   service where one exists, and implement each read once in persistence.

Do the Q part before the A part, so the area handlers already use the new
reads. Some Q changes reach handlers in another area (for example the
module and subsystem reads are also used by usecase and control-link
handlers); update those callers too, and mention them in the report.

## What counts as a legacy producer

Search the area's folders for each of these:

```bash
grep -rn "IssueFactory\.\|LegacyIssue\|ERROR_CODES\|code: '" packages/core/src/application/<area>
```

- `IssueFactory.<method>(...)` from `shared/issues/factories.ts`.
- Inline objects passed to an exception or a `Result`:
  `{code: 'SELF_LOOP', message: `...${id}...`, severity: ...}`.
- `ERROR_CODES` uses. In query services they become thrown errors, not
  facts (see "Query-service parts" above). In the upload entity builders
  (T6) they are converted to facts like any other producer.

Count every caller of a legacy `IssueFactory` method. Callers outside the
area belong to another task. Leave the legacy method in place while any
caller remains, and note it in the report. Delete the method when the last
caller is gone. P7 deletes the rest.

## What must not change

| Keep | Why |
|---|---|
| Code wire string | Clients branch on it. |
| Severity | Changes whether the command stops. |
| Exception class | It decides the HTTP status (`all-exceptions.filter.ts`). |
| Fix options (kind, commandType, payload shape) | The client sends the payload back to apply-fix. |
| Transaction behaviour | Where the commit and rollback happen. |
| `impactedEntity` type and systemId | The client highlights by it. |
| Number of issues, and when the check runs | Clients and e2e tests count them; "first cycle found" stays "first cycle found". |

If the old behaviour looks wrong or weak, write it down as a question or
follow-up. Do not fix it inside the conversion.

What may change is the **message text**, which should change, and
**`relatedEntities` / `params`**. These are new data that replace values that
used to exist only inside the text.

## Steps

1. **Inventory.** For each producer, record the code, its severity, the
   exception class, the current message, the values that are interpolated
   into the message, and the line.
2. **Classify each interpolated value.** An entity systemId becomes a role in
   `relatedEntities` (or the `impactedEntity`). A non-entity value (a count,
   a name the user typed, an ID that is not an entity) becomes a `param`. A
   value that only repeated a list goes nowhere, because the client gets the
   list from `relatedEntities`.
3. **Code string not in `ISSUE_CODE`** (inline codes such as `'SELF_LOOP'`):
   add an `ISSUE_CODE` entry whose value is **the same string**, then use
   the constant.
4. **One code, several producers**: one context-map entry and one template
   must serve all of them. Agree the roles across all producers before you
   write the entry. If two producers really need different data, they are
   different situations: ask the user whether to split the code. Splitting
   is a client-visible change.
5. Present the design table from SKILL.md step 2, with a **before/after
   message table** with one row per code, using realistic names. Get the
   user's confirmation.
6. Write the pieces (`pieces.md` sections 2–9). Put new factory methods in
   the area factory. Name them by the situation (`notEmpty`, `selfLoop`),
   not by repeating the code.
7. **Replace the producer call site** with the factory method, and render in
   the handler (`pieces.md` §7). If the handler built a message string for
   the exception's first argument, remove it, or pass `issues[0].message`.
8. **Logs next to the throw** often have the same decimal-ID problem. Fix
   them in the same change, following the Logging Convention in CLAUDE.md:
   use a fixed `eventName`, and name entities with
   `EntityNamer.name(ref)` before commit or rollback. See the conversion in
   `usecase-designer/spf-module/delete/delete-spf-module.handler.ts`.
9. **Update tests that asserted the old text**: core unit tests, handler
   tests, and API e2e tests (`grep -rn "<old message fragment>" packages/*/tests`).

## Worked example: an inline code with a systemId in the text

Before (`create-data-link.handler.ts`):

```typescript
throw new DomainRuleViolationException([{
  code: 'SELF_LOOP',
  message: `Data link cannot connect module ${moduleSystemId} to itself.`,
  severity: IssueSeverity.Error,
}]);
```

After:

```typescript
// operational-codes.ts
DATA_LINK_SELF_LOOP: 'SELF_LOOP',               // same wire string

// issue-context-map.ts
/** `impactedEntity`: the node whose output port would feed its own input. */
[ISSUE_CODE.DATA_LINK_SELF_LOOP]: CodeContext;

// issue-templates.ts
[ISSUE_CODE.DATA_LINK_SELF_LOOP]: issue =>
  `A data link cannot connect ${impacted(issue, 'a module')} to itself. ` +
  'Choose a different destination.',

// handler
throw new DomainRuleViolationException(
  await renderer.render([DataLinkIssueFactory.selfLoop(sourceNodeRef)]),
);
```

The old message held only a systemId, so the new fact has an
`impactedEntity` and no params. The exact wording, and whether the node can
be a subsystem, is something to confirm in the interview. Read the handler
before assuming.

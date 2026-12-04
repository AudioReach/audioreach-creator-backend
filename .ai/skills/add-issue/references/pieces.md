# The Pieces of an Issue

Each piece below has a fixed file, a code shape and its rules. Paths are under
`packages/core/src/` unless shown otherwise. Before editing, open the live
file and copy the style of its neighbouring entries. The existing routing
entries are the best guide.

## Contents

1. ISSUE_CODE
2. IssueContextMap
3. Templates
4. API docs
5. Factory
6. Producer
7. Rendering in the handler
8. Fix command
9. Tests
10. Adding an entity type (rare)

---

## 1. ISSUE_CODE

File: `shared/issues/operational-codes.ts`.

```typescript
SS_NOT_EMPTY: 'SS_NOT_EMPTY',
ROUTING_ISLAND_DETECTED: 'ARC-ROUTING-ISLAND-DETECTED',
```

- The wire string is a contract: clients branch on it. Never change an
  existing one, and never reuse a code for a different situation.
- Add one code for each situation the client handles differently.
- Severity is not part of the code. The factory sets it.
- When converting, the code already exists. Skip this piece.

## 2. IssueContextMap

File: `domain/issues/issue-context-map.ts`. Add one entry to the
`IssueContextMap` interface. This entry turns the code into an
`IssueFactCode`, and from then on the compiler requires a template and a
docs entry for it.

```typescript
CodeContext<
  RelatedEntities,  // {role: EntityRef<'Type'> | readonly EntityRef<'Type'>[] | readonly {...group}[]}
  Params,           // {name: string | number}
  FixOptionKinds    // {KIND: Context<RelatedEntities, Params>}
>
```

Shapes, from simplest to richest:

```typescript
// Only impactedEntity is needed
[ISSUE_CODE.ROUTING_CYCLE_DETECTED]: CodeContext;

// Roles
/** `impactedEntity`: the data link; one or both endpoints are missing. */
[ISSUE_CODE.ROUTING_PREVAL_DATALINK_INTEGRITY]: CodeContext<{
  source: EntityRef<'Subgraph'>;
  destination: EntityRef<'Subgraph'>;
}>;

// Roles and params
[ISSUE_CODE.ROUTING_EC_MULTIPLE_LINKS]: CodeContext<
  {ecDataLinks: DataLinks},
  {pairCount: number}
>;

// Params only: skip the first slot with NoContext
[ISSUE_CODE.ROUTING_SAME_GKV_CHOICE_STALE]: CodeContext<
  NoContext,
  {collisionId: string}
>;

// Fix options: one Context per kind; a kind with nothing extra is `Context`
[ISSUE_CODE.ROUTING_MANUAL_UC_BROKEN_DEPS]: CodeContext<
  MissingComponents['relatedEntities'],
  NoContext,
  {DELETE_STALE_EDIT: Context}
>;
```

Rules:

- **Name roles by meaning, not by type**: `source`/`destination`,
  `conflictingSubsystem`, `parent`. Use `subgraphs`, not `items`.
- **Mark a role optional (`role?`) only when it can really be absent**, and
  make the template handle both cases.
- **Write a JSDoc comment saying what `impactedEntity` and each role mean for
  this code.** The client team reads it.
- List aliases (`Subgraphs`, `DataLinks`, `ControlLinks`, `ValueDefinitions`)
  are local to the file. Add a new alias next to them if you need a list of
  another type.
- Domain cannot import application. If fix-option kinds mirror an
  application constant, write them as literals and say so in the comment, as
  `ROUTING_SAME_GKV_CHOICE_REQUIRED` does.

## 3. Templates

File: `application/issues/issue-templates.ts`.

**Message**: add an entry to `MESSAGE_TEMPLATES`:

```typescript
[ISSUE_CODE.SS_NOT_EMPTY]: issue =>
  `${impacted(issue, 'The subsystem')} still contains modules or ` +
  'subsystems. Move or delete them, then delete the subsystem.',
```

**Fix options**: for each fix kind, add an entry to `FIX_OPTION_TEMPLATES`:

```typescript
[ISSUE_CODE.ROUTING_SAME_GKV_CHOICE_REQUIRED]: {
  KEEP_EXISTING: ({relatedEntities: {usecase}}) => `Keep ${name(usecase)}.`,
  SELECT_CANDIDATE: ({relatedEntities: {usecase}, params}) =>
    usecase
      ? `Replace ${name(usecase)} with candidate ${params.candidateNumber}.`
      : `Select candidate ${params.candidateNumber}.`,
  // ...
},
```

A template receives the fact with every reference replaced by a
`RenderedEntityRef` (`{entityType, systemId, displayName}`), typed for its
code.

Helpers (local to the file):

| Helper | Gives |
|---|---|
| `name(ref)` | `Subsystem 'Voice' (0x00000004)` |
| `impacted(issue, fallback)` | the impacted entity's name, or `fallback` |
| `joinWithAnd(words)` | `a, b and c` |
| `missingKinds(...)` | `subgraphs and data links` |

Writing rules:

- **Say what is wrong, then what to do, in plain words.** The user is an
  audio engineer, not a database engineer.
- **The fallback for `impacted` is a phrase that reads well at the start of
  the sentence** (`'A subgraph'`, `'The subsystem'`).
- **Do not put the entity type before a name.** The name already starts with
  it.
- **Do not list `relatedEntities` lists in the text.** Describe them instead
  ("Some data links ...").
- **A template only formats.** It does no reads and no logic beyond choosing
  a sentence.
- **Never put a systemId, `BinaryUtils`, or a decimal number for an entity in
  a template.**

## 4. API docs

File:
`packages/api/src/presentation/rest/common/dto/api-response/issue-context.docs.ts`.
`ISSUE_CONTEXT_DOCS` is a `Record<IssueFactCode, string>`, so the API build
fails until the new code has an entry. Describe exactly what step 2 declares:

```typescript
[ISSUE_CODE.ROUTING_MDF_KV_ASSIGNED]: '-',
[ISSUE_CODE.ROUTING_PREVAL_DATALINK_INTEGRITY]: 'source: Subgraph, destination: Subgraph',
[ISSUE_CODE.ROUTING_SAME_GKV_CHOICE_REQUIRED]:
  'gkvValues: ValueDefinition[]; params: collisionId (string); ' +
  'fix options: SELECT_CANDIDATE (usecase?: UseCase, subgraphs: Subgraph[]; ' +
  'params: candidateNumber (number)), KEEP_EXISTING (...), MERGE_ALL (...)',
```

Use `-` when the code has no roles, params or fix options.

## 5. Factory

One factory object per area, holding methods that return
`IssueFact<typeof ISSUE_CODE.X>`.

- Routing: `application/usecase-designer/use-case-creator/issues/routing-issue-factory.ts`
  (`RoutingIssueFactory`).
- Shared not-found / unresolved: `domain/issues/entity-issue-factory.ts`.
- Any other area: first look for an existing `<area>/issues/*-issue-factory.ts`.
  If there is none, create
  `application/usecase-designer/<area>/issues/<area>-issue-factory.ts`
  exporting `<Area>IssueFactory`, following the routing file. This is a
  pragmatic default; mention it in the report so the developer can move it.

```typescript
import type {EntityRef} from '../../../../domain/identity/entity-identity.js';
import type {IssueFact} from '../../../../domain/issues/issue-fact.js';
import {ENTITY_TYPE} from '../../../../shared/entity-type.js';
import {ISSUE_CODE} from '../../../../shared/issues/operational-codes.js';
import {IssueSeverity} from '../../../../shared/issues/severity.js';

function subsystemRef(systemId: number): EntityRef<'Subsystem'> {
  return {entityType: ENTITY_TYPE.Subsystem, systemId};
}

/** Creates the issue facts of the subsystem handlers. */
export const SubsystemIssueFactory = {
  /** The subsystem still has child modules or subsystems. */
  notEmpty(
    subsystemSystemId: number,
  ): IssueFact<typeof ISSUE_CODE.SS_NOT_EMPTY> {
    return {
      code: ISSUE_CODE.SS_NOT_EMPTY,
      severity: IssueSeverity.Error,
      impactedEntity: subsystemRef(subsystemSystemId),
    };
  },
};
```

| Field | Rule |
|---|---|
| References | `{entityType, systemId}` only, through small `xRef` / `xSet` helpers. Sort and deduplicate sets so output is stable. |
| `identity` | Leave it out; the renderer reads it. Set it only when you hold the exact identity fields, and **always** for an entity the command created or changed through cached edits, which the reads cannot see. |
| `impactedUsecases` | Spread it in only when not empty: `...(ucs.length > 0 ? {impactedUsecases: ucs} : {})`. |
| `fixOptions[].id` | Stable and unique within the issue, e.g. `<collisionId>-KEEP_EXISTING`. |
| `fixOptions[].kind` | One of the kinds declared in step 2. |
| `commandType` / `commandPayload` | A command the apply-fix endpoint can run, and everything it needs. The client sends the payload back unchanged; it is never shown. |
| `requiredClientInputs` | Inputs the user must give first; usually `[]`. |
| Text | None. No `message`, no `description`. |

Take only the inputs the fact needs: systemIds and values, not whole
aggregates.

## 6. Producer

The code that finds the problem builds the fact and either returns it in a
`Result` or hands it to the handler to throw.

```typescript
// In a service or phase: return facts, do not throw or render
if (issues.length > 0) return Result.fail(...issues);   // error: command stops
return Result.ok(data, warnings);                       // warnings: command continues
return Result.partial(data, warnings);                  // some items failed
```

Collect every fact of the step before returning, so the user sees every
problem at once and the renderer reads all names in one batch.

When the check is directly in the handler and it already threw an exception
(common in conversions), keep the throw and render the fact first (section
7).

## 7. Rendering in the handler

Render **once**, **inside** the unit of work, **before** commit or rollback.

**Command, with a Result from a service:**

```typescript
const renderer = IssueRenderer.forUnitOfWork(this.uow);
await this.uow.startTransaction();
try {
  const result = await renderOrThrow(await this.service.run(...), renderer);
  // ...
  await this.uow.commit();
  return result;
} catch (error) {
  if (this.uow.isInTransaction()) await this.uow.rollback();
  throw error;
}
```

`renderOrThrow` (`application/issues/render-or-throw.ts`): a `fail` result
throws `DomainRuleViolationException` (422) with rendered issues; `ok` and
`partial` results return with their warnings rendered.

**Command, throwing one fact directly:**

```typescript
throw new DomainRuleViolationException(
  await renderer.render([SubsystemIssueFactory.notEmpty(id)]),
);
```

Do not pass the optional message argument: the exception message defaults to
the first issue's rendered message. For an exception class whose constructor
requires a message (`ResourceNotFoundException(message, issues)`), render
first and pass `issues[0].message`. Never pass a hand-built string with a
systemId.

```typescript
const issues = await renderer.render([EntityIssueFactory.notFound(ref)]);
throw new ResourceNotFoundException(issues[0].message, issues);
```

**Query handler** (no unit of work):

```typescript
const renderer = IssueRenderer.forQueryServices(this.queryServices, fileSystemId);
```

**No reads possible** (every identity already known):
`IssueRenderer.renderWithoutReads(facts)`.

Keep the exception class unchanged in conversions. The API's
`all-exceptions.filter.ts` maps the class to the HTTP status:
`DomainRuleViolationException` is 422, `ConflictException` is 409, and
`ResourceNotFoundException` goes through `DOMAIN_STATUS_MAP`.

## 8. Fix command

Do this only when a fix option uses a `commandType` that is not registered
yet. File: `packages/api/src/infrastructure-wrapper/validation/fix-command-dispatcher.ts`.

```typescript
this.registry.set('ResolveSameGkvCollisionCommand', payload =>
  ResolveSameGkvCollisionCommand.fromPayload(payload),
);
```

The command needs a static `fromPayload(payload)`, and its handler must be
registered in `CommandHandlerRegistry` as usual. An unknown `commandType` on
`POST /:projectId/apply-fix` returns 400.

## 9. Tests

**Templates** go in `packages/core/tests/unit/application/issues/issue-templates.spec.ts`.
That spec uses a renderer with no reads, so references with their own
`identity` get their real name and the rest get the fallback. The text is
therefore fixed:

```typescript
const renderer = new IssueRenderer({}, 1);
const SUBSYSTEM: EntityRef<'Subsystem'> = {
  entityType: 'Subsystem', systemId: 4, identity: {name: 'Voice', naturalId: 4},
};

it('asks to empty the subsystem first', async () => {
  await expect(message({
    code: ISSUE_CODE.SS_NOT_EMPTY, severity: IssueSeverity.Error,
    impactedEntity: SUBSYSTEM,
  })).resolves.toBe(
    "Subsystem 'Voice' (0x00000004) still contains modules or subsystems. ...",
  );
});
```

- Add a `describe` block for the code, next to related codes, and reuse the
  `message` / `fixOptionDescriptions` helpers at the top of the file.
- Test each optional role both ways, and test the `impacted` fallback (no
  `impactedEntity`) if it can happen.
- To get the exact display string, run the test once and read the output.
  Formats come from `application/identity/identity-formatter.ts`.

**Factory** tests go in the area's tests, mirroring the source path, e.g.
`packages/core/tests/unit/application/usecase-designer/<area>/issues/<area>-issue-factory.spec.ts`.
Assert `code`, `severity`, the references, `params`, and each fix option's
`kind`, `id`, `commandType` and `commandPayload`. Do not assert text here;
the template tests own it.

**Handler / producer** tests: assert that the thrown exception class and
`issues[0].code` are unchanged. Where a test checked the old message, update
it to the new rendered text, or assert on `code` and the references.

## 10. Adding an entity type (rare)

Do this only if a role needs an entity type that is missing from
`EntityIdentityMap`, and only after the user agrees. It touches the domain,
the formatter and persistence, and it is usually larger than the issue
itself. Without it the entity is named `<Type> with systemId: 0x...`, which
is correct, only less friendly.

Steps:

1. Add the type to `ENTITY_TYPE` (`shared/entity-type.ts`) if it is not
   there, and its identity fields to `EntityIdentityMap`
   (`domain/identity/entity-identity.ts`). Identity is the name and natural
   ID the user knows, never the systemId.
2. Add its format to `formatIdentity` in
   `application/identity/identity-formatter.ts`, and a label to `LABELS` if
   the type name is not the right word (`SpfModuleDefinition` is
   `Module definition`). Natural IDs are rendered in hex with
   `BinaryUtils.toHexString()`. An entity owned by another one (a port, a
   tag on a module) includes its owner's identity.
3. Add a `find<Type>Identities(fileSystemId, systemIds)` read next to the
   entity's other reads: on its query service, and on the repository that
   extends it. Register the repository read in `unitOfWorkReads` and the
   query-service read in `queryServiceReads`
   (`application/identity/entity-namer.ts`).
4. Implement the read in the matching `Db*QueryService` under
   `packages/infrastructure/persistence/.../queries/`.
5. Tests: the format (identity-formatter spec), the namer or renderer case,
   and an integration test for the persistence read.

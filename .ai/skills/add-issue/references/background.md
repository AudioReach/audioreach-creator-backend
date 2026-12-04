# Background: How Issues Work

Read this when you need the reasoning behind the rules, the client contract,
or a fully worked example. Paths are under `packages/core/src/` unless shown
otherwise.

## Contents

1. Why issues are facts
2. The two identity rules
3. How the pieces connect
4. What the client gets, and how it uses it
5. How identities are read
6. Worked example: `ROUTING_SAME_GKV_CHOICE_REQUIRED`

---

## 1. Why issues are facts

Users read issue messages. The old messages named entities by their internal
`systemId`, often as a decimal, and nobody outside the database knows what
`268435458` is. Examples from routing:

| Code | Before | After |
|---|---|---|
| `ARC-ROUTING-ISLAND-DETECTED` | `Subgraph 268435458 has no effective intra-usecase data-link adjacency.` | `Subgraph 'Speaker out' (0x00000011) has no data links to other subgraphs in its use case.` |
| `ARC-ROUTING-CYCLE-DETECTED` | `DFS detected a cycle at subgraph 268435458.` | `Routing found a cycle of data links at Subgraph 'Speaker out' (0x00000011). Routing still creates a use case for the path up to the last subgraph before the cycle.` |
| Same-GKV fix option | `Keep existing UseCase 412: SGs [101, 102] with pairs [101->102].` | `Keep UseCase 'Playback' [StreamType:Playback, DeviceRx:Speaker].` |

The old form had three problems, and each rule in the skill answers one:

1. **Not readable.** Fix: names come from natural identity, never a systemId.
2. **Inconsistent.** Each factory wrote its own text, so the same entity was
   named differently. Fix: one formatter (`IdentityFormatter`) names every
   entity, and one template per code writes the text.
3. **Text was the only data.** The subgraphs of an option were inside the
   text, so a client could not highlight them without parsing. Fix: entities
   travel as references in `impactedEntity` / `relatedEntities`, values in
   `params`.

So a producer returns a **fact** (code, severity, references, params, fix
options) and one renderer turns facts into text at the end. This also keeps
reads low: the renderer reads all identities of one type in one query,
however many issues there are.

## 2. The two identity rules

**An entity is named by its natural identity**: its name and natural ID in
hex, never its systemId.

```text
Module 'RX MFC' (0x0000A1B2)
Subgraph 'Speaker out' (0x00000011)
UseCase 'Playback' [StreamType:Playback, DeviceRx:Speaker]
Module definition 'Gain' (0x07001000)
Container 0x00000003
```

**When there is no natural identity, say so**, with the systemId in hex and a
label. This happens for a systemId from a request that is not in the
project, for an entity type with no identity entry, or when a read finds
nothing:

```text
Module with systemId: 0x10000002 was not found in this project.
```

You never write these names. `formatIdentity` in
`application/identity/identity-formatter.ts` is the source of truth for every
format; read it when you need the exact string for a test.

## 3. How the pieces connect

Everything is keyed by the issue code, and the compiler checks the pieces
agree:

```text
ISSUE_CODE.X                       shared/issues/operational-codes.ts
  └─ IssueContextMap[X]            domain/issues/issue-context-map.ts   (what the fact carries)
       ├─ IssueFact<X>             domain/issues/issue-fact.ts          (what the factory returns)
       ├─ MESSAGE_TEMPLATES[X]     application/issues/issue-templates.ts
       │  FIX_OPTION_TEMPLATES[X]
       └─ ISSUE_CONTEXT_DOCS[X]    packages/api/.../api-response/issue-context.docs.ts
IssueFact + templates → IssueRenderer → Issue<X> (application/issues/issue.ts) → API mapper → client
```

Adding the `IssueContextMap` entry makes the code an `IssueFactCode`. From
then on a missing template, docs entry, role or param is a compile error.

## 4. What the client gets, and how it uses it

A rendered issue as JSON (shortened):

```json
{
  "code": "ARC-ROUTING-SAME-GKV-CHOICE-REQUIRED",
  "severity": "ERROR",
  "message": "More than one topology competes for the same key values. Choose which one to keep.",
  "impactedUsecases": [
    {"entityType": "UseCase", "systemId": "412",
     "displayName": "UseCase 'Playback' [StreamType:Playback, DeviceRx:Speaker]"}
  ],
  "relatedEntities": {
    "gkvValues": [
      {"entityType": "ValueDefinition", "systemId": "77",
       "displayName": "Value StreamType:Playback (0x0000A1B2:0x00000001)"}
    ]
  },
  "params": {"collisionId": "7f3a…"},
  "fixOptions": [{
    "id": "7f3a…-KEEP_EXISTING",
    "kind": "KEEP_EXISTING",
    "description": "Keep UseCase 'Playback' [StreamType:Playback, DeviceRx:Speaker].",
    "relatedEntities": {"usecase": {"…": "…"}, "subgraphs": [{"…": "…"}]},
    "commandType": "ResolveSameGkvCollisionCommand",
    "commandPayload": {"…": "sent back unchanged"},
    "requiredClientInputs": []
  }]
}
```

| Field | Client use | So, for you |
|---|---|---|
| `code` | Chooses behaviour. Never parses `message`. | Never change a code's wire string. |
| `message`, `fixOptions[].description` | Shown as is. | Write for an audio engineer. |
| `systemId` in any entity | Selects or highlights the entity. | `impactedEntity` type and systemId are a contract. |
| `displayName` | Labels in lists and tooltips. | Lists need no repeating in the message. |
| `impactedUsecases` | Marks the affected use cases. | Only set when not empty. |
| `params` | Code-specific values. | Only non-entity values. |
| `fixOptions[].kind` | Which kind of fix, e.g. for an icon. | Kinds are declared in the context map. |
| `fixOptions[]` on selection | Fills `requiredClientInputs`, then sends `commandType` and `commandPayload` unchanged to `POST /:projectId/apply-fix`. | The payload must hold everything the command needs. |

## 5. How identities are read

`IssueRenderer` collects every reference in all facts that has no
`identity`, groups them by entity type, and calls one read per type
(`application/issues/issue-renderer.ts`). The reads are defined in
`application/identity/entity-namer.ts`:

- A command uses `unitOfWorkReads`: the repositories'
  `find…Identities(fileSystemId, systemIds)` methods, which see the
  session's changes. That is why rendering must happen before commit or
  rollback.
- A query uses `queryServiceReads`, through
  `IssueRenderer.forQueryServices(queryServices, fileSystemId)`.
- A reference that already has `identity` is not read again.
  `IssueRenderer.renderWithoutReads(facts)` does no reads at all.
- A type without a read, or an entity that is not found, gets the
  `<Type> with systemId: 0x…` fallback.

The entity types that have identity are the keys of `EntityIdentityMap`
(`domain/identity/entity-identity.ts`). Check there; do not trust a list.

## 6. Worked example: `ROUTING_SAME_GKV_CHOICE_REQUIRED`

The richest existing issue: params, an optional role, and three fix
options. The live code is the reference; read it rather than this summary
when you write something similar:

- Context map entry: `domain/issues/issue-context-map.ts`, search
  `ROUTING_SAME_GKV_CHOICE_REQUIRED`.
- Templates: `application/issues/issue-templates.ts`, same search.
- Factory: `RoutingIssueFactory.sameGkvChoiceRequired` and
  `collisionFixOption` in
  `application/usecase-designer/use-case-creator/issues/routing-issue-factory.ts`.
- Producer: `classification.phase.ts` (collects facts, returns `Result.fail`).
- Handler: `create-usecases.handler.ts` (`renderOrThrow` inside the UoW).
- Fix command: `ResolveSameGkvCollisionCommand` in `fix-command-dispatcher.ts`.

**The situation.** Routing builds candidate use cases. A use case is
identified by its key values (GKV). When two topologies end up with the same
key values, for example a new candidate and existing use case 412, routing
cannot decide which is right. The user must choose.

**Its design table**, the kind of table to propose in the interview:

| Question | Answer | Where it goes |
|---|---|---|
| Message | Two topologies want the same key values; choose one. | Message template |
| Severity | `Error`: routing cannot finish. | `severity: Error`, `Result.fail` |
| Main entity | None: it is about a set of key values. | No `impactedEntity` |
| Use cases | The existing use case, when there is one. | `impactedUsecases` |
| Other entities | The key values that collide. | `relatedEntities.gkvValues` |
| Extra values | The collision ID: the client sends it back to resolve the collision. One of the few issues that needs a param. | `params.collisionId` |
| Fix from the UI | Select a candidate, keep the existing one, or merge all. | Three fix kinds |
| What each fix needs | Its use case (optional except for KEEP_EXISTING), its subgraphs, and for a candidate its number. | Each kind's `relatedEntities` and `params` |

**What it shows:**

- `usecase?` is optional for `SELECT_CANDIDATE` and `MERGE_ALL` (there may
  be no existing use case) but required for `KEEP_EXISTING`, which only
  exists when there is one. Each template branches on it:
  `usecase ? \`Replace ${name(usecase)} with candidate N.\` : 'Select candidate N.'`.
- The fix-option kinds mirror the application constant
  `COLLISION_RESOLUTION_MODE`, written as literals in the context map
  because domain cannot import application.
- The message lists neither the key values nor the subgraphs; the client
  shows them from `relatedEntities`.
- `fixOptions[].id` is `<collisionId>-KEEP_EXISTING`, stable and unique.
- `commandPayload` holds the replay input and the alternatives. It may hold
  numeric IDs and internal data, because it is never shown.
- New candidates have no systemId yet, so they are never in
  `impactedUsecases`.

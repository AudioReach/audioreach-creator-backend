---
name: add-issue
description: >
  Interactive skill for adding or converting user-facing issues (errors and
  warnings returned to the client) in the AudioReach Creator Backend, using the
  IssueFact / IssueContextMap / issue-templates / IssueRenderer framework. Runs a
  short design interview (message, severity, impacted entity, related-entity
  roles, params, fix options), then writes every piece: ISSUE_CODE, context-map
  entry, message and fix-option templates, ISSUE_CONTEXT_DOCS, factory method,
  producer Result, handler rendering, fix-command registration, and tests. Use
  this skill whenever a task adds a new issue code, returns a new error or
  warning to the client, converts a LegacyIssue / IssueFactory method / inline
  `{code, message, severity}` object to an IssueFact (the Phase 6 T1-T6
  logging-enhancement tasks), adds fix options to an issue, or rewrites an issue
  message that shows a systemId - even when the user just says "throw a 422 for
  X", "convert the subsystem issues", or "this error message is unreadable".
  Also use it from deliver, writing-plans or executing-plans when a step creates or
  converts an issue. Changing an existing issue's code, severity or HTTP status
  (for example 409 to 422) is a contract change: use the design skill first, and
  this skill only to implement the agreed change.
---

# Add or Convert an Issue

An **issue** is an error or warning the API returns to the client. Producers
never write its text: they return an `IssueFact` (code, severity, entity
references, params, fix options). `IssueRenderer` reads entity names in
batches and fills one template per code. The issue code ties every piece
together, and the compiler checks they agree, so most of this work is filling
fixed slots correctly. The hard part is the design: choosing roles, params
and wording. That is why the skill starts with an interview.

## Reference material

Read these before writing code. Paths can drift (files were recently moved
from `application/issues/` to `application/identity/`), so confirm each one
exists and search by symbol name if it does not.

- `references/pieces.md` (this skill): every file to touch, with code shapes
  and rules. **Read it before step 3.**
- `references/converting-legacy.md` (this skill): read it when converting an
  existing `LegacyIssue` producer. It also holds the migration task rules,
  which producers belong to which area task (T1-T6), and the query-service
  changes of each task.
- `references/background.md` (this skill): why issues are facts, the
  identity rules, the client contract, how identities are read, and the
  fully worked `ROUTING_SAME_GKV_CHOICE_REQUIRED` example with its design
  table. Read it when a rule's reason matters to a decision, or when the
  issue has fix options.
- Reference implementation in code: `RoutingIssueFactory`
  (`packages/core/src/application/usecase-designer/use-case-creator/issues/routing-issue-factory.ts`)
  and its two spec files.

## Step 1: Work out the mode

Two questions decide what you do. Answer them from the request and the
context. Ask only if they are genuinely unclear.

**Kind of work**

- **New issue**: a situation that has no code yet. Follow every step below.
- **Conversion**: an existing producer (`IssueFactory.x(...)`, an inline
  `{code, message, severity}` object, or `ERROR_CODES` use) becomes a fact.
  A conversion is a refactor of the text. Only the message wording changes,
  plus the new `relatedEntities` / `params` data. Everything else the client
  can observe stays the same: the code string, severity, exception class
  (the HTTP status), fix options, transaction behaviour, `impactedEntity`,
  **and how many issues are returned and when**. Clients and e2e tests
  depend on all of these, and a developer reviewing a "convert the text" PR
  will not look for a behaviour change. If you see a behaviour improvement
  (for example, reporting every cycle instead of the first), do not make it
  and do not record it as an assumption. Ask it as a question in the
  interview, or list it as a suggested follow-up in the report. Read
  `references/converting-legacy.md`.
- **Not-found / unresolved reference**: do not add a code. Use
  `EntityIssueFactory.notFound(entity)` or
  `EntityIssueFactory.unresolvedReference(entity, missingEntity?)`
  (`packages/core/src/domain/issues/entity-issue-factory.ts`), then render it
  (steps 7 and 9 in `pieces.md`).

**Output**

- **Implement** (default, and when called from executing-plans or directly by
  a developer): write the code, run the checks, and report.
- **Plan chapter** (when called from writing-plans, or the user asks for a
  plan): write the same content as plan tasks in the format of
  `.ai/skills/writing-plans/references/plan-format.md`, with exact paths and
  complete code. Give one task per issue code, and a shared task for the
  rendering change in each handler. Run the step 2 interview as usual, and
  put the open questions at the top of the chapter, so the plan's reviewer
  sees them before the tasks. Do not resolve them inside the code. Note
  that `.gitignore` excludes `docs/**/plans/`: the plan file will not appear
  in `git status`. Say so in the report, and do not force-add it unless the
  user asks.

## Step 2: Gather facts, then interview

First, investigate. Read the code that detects the problem, and work out the
following:

- Which handler runs it, and whether it is a **command** (has a `UnitOfWork`)
  or a **query** (has `QueryServices`).
- Which `systemId`s are in reach at the point of detection.
- Whether the entities were created or changed by this command. The identity
  reads may not see those, so you must set `identity` yourself.
- For conversions: the current code, severity, message, exception class,
  `impactedEntity`, and every caller of the legacy method.
- Whether each entity type you want to reference has an entry in
  `EntityIdentityMap` (`packages/core/src/domain/identity/entity-identity.ts`).
  A type without one is named `<Type> with systemId: 0x...`. Adding a type
  touches the domain, the formatter, a new persistence read and integration
  tests (`references/pieces.md` §10). That is a separate piece of work, larger
  than the issue itself, so do not add one on your own initiative. In the
  design table, propose the fallback and offer the new type as an option or
  follow-up, and let the user choose.

Then present a **draft design table** with your proposed answers filled in,
and ask the user to confirm or correct it. Proposing answers is faster for
the developer than answering blank questions, and it shows you understood the
code. Ask in one round. Only ask a follow-up if an answer changes the shape.

Ask the questions in the wording below. The developer may not know the
framework's terms, so each question says why it is asked. Present the table
with exactly these four columns, copying the first two from below:
**Question to ask | Why we ask | Proposed answer | Where it goes**. Without
the "Why we ask" column the developer cannot judge your proposal.

In the proposed message, write entity names in their real rendered format
(`Module 'Gain' (0x00000005)`, `Subgraph 'Mic in' (0x00000002)`), taken from
the label and format in `application/identity/identity-formatter.ts`. Do not
invent a format.

| Question to ask | Why we ask | Where the answer goes |
|---|---|---|
| **Message.** What should the user read? One sentence on what is wrong, one on what to do. | The user is an audio engineer, so it must make sense without knowing the database. Names are filled in for you. | Message template |
| **Severity.** `Error` or `Warning`? | `Error` stops the command and rolls it back (HTTP 422 unless the exception class says otherwise). `Warning` lets the command finish and returns the issue with the data (HTTP 200). `Fatal` exists but is used only for upload insert failures. | `severity`; `Result.fail` vs `Result.ok` / `partial` |
| **Main entity.** Which one entity is this issue about, if any? | The client selects and highlights it. Some issues are about a situation rather than one entity, and then there is none. | `impactedEntity` |
| **Use cases.** Which use cases does it affect, if any? | The client marks them in the use-case list. | `impactedUsecases` (only when not empty) |
| **Other entities.** Which other entities should the client highlight, and what part does each play (for example `source` and `destination`, or `conflictingModule`)? | They let the client highlight entities without parsing the text, and they are named in the message. The part becomes the field name, so name it by meaning. | `relatedEntities.<role>` |
| **Extra values.** Does the client need any value that is not an entity, as its own field? | Usually not: most issues have none, so propose "none" unless the code shows a need. A value belongs here only when the client must use it, not just show it (for example a collision ID to send back, or a candidate number). A value from the user's own request, such as the alias or name they typed, is the best kind, since it needs no lookup: take it from the command input. Anything with a `systemId` is an entity, never a value. | `params.<name>` (`string \| number`) |
| **Fix from the UI.** Can the user fix it with one click? If so, which choices do they get, and which command runs each? | Each choice becomes a button. The command and its payload are sent back unchanged to the apply-fix endpoint. Most issues have no fix options. | Fix-option kinds, `commandType`, `commandPayload` |
| **Code name** (new issues only). | Clients branch on the code string, and it can never change after release. | `ISSUE_CODE.X` |
| **Entities without names.** This issue names a `<Type>`, which has no readable name yet. Fall back to `<Type> with systemId: 0x...`, or add names for the type as a separate change? | Adding names for a type means a domain change, a new persistence read and integration tests. | Report, or a separate change |
| **Edge cases.** When exactly does it fire? (Case sensitivity, the entity matching itself, empty values.) | These decide the check in the code, and the user notices if they are wrong. | Producer condition |

Sort the data by kind:

- An entity in the project (has a `systemId`) is a **reference**. It never
  goes in text or `params`.
- A value that is not an entity, and that the client must use, goes in
  **`params`**. Most issues have none.
- **Text** exists only in templates.

For a conversion, most answers already exist in the code. The questions that
need the user are usually the **new wording** and the **role names**. Show the
before and after message side by side, as in the table in
`references/background.md` §1.

Wait for the user's confirmation before writing code. Fixing a role name
after it is in five files and two test suites costs more than one question.

## Step 3: Write the pieces

Follow `references/pieces.md` in order. Summary:

1. `ISSUE_CODE` entry (new issues only)
2. `IssueContextMap` entry, with a comment on each role
3. `MESSAGE_TEMPLATES` entry, and `FIX_OPTION_TEMPLATES` entries if there are fix kinds
4. `ISSUE_CONTEXT_DOCS` entry (API package)
5. Factory method returning `IssueFact<typeof ISSUE_CODE.X>`
6. Producer returns the fact in a `Result` (or the handler throws it, rendered)
7. Handler renders once, inside the unit of work, before commit or rollback
8. Fix command registered in `FixCommandDispatcher`, if it is new
9. Tests: templates (text) and producer (structure)

The compiler enforces most of the connections: a missing template or docs
entry, or a missing role, fails the build. Run `pnpm run build:core` early,
right after steps 1 to 3, to catch type errors while the change is small.

## Step 4: Verify

Run these and fix what fails:

```bash
pnpm run build                                   # all packages (api docs table is checked here)
pnpm --filter @arc/core run test:unit
pnpm --filter @arc/api run test:unit             # if api files changed
pnpm exec eslint <every file you changed or created>
```

The repo-wide `pnpm run lint` already has hundreds of warnings, so a
repo-wide count cannot show whether you added any. Lint the files you
touched instead, and report the result for those files.

Messages change in conversions, so search the tests for the old message text
and old decimal IDs, including `packages/api/tests/e2e`. Update the
assertions to the new text. Do not weaken them to `expect.any(String)`. If the
e2e suite is too slow to run, say which e2e specs assert on the changed
messages and that you did not run them.

## Step 5: Report

Give a short summary for the developer:

- Each code, its final message as a user would see it (an example with
  realistic names), and its severity.
- The files changed, grouped by piece.
- Anything you deferred or assumed: entity types that fall back to systemId,
  e2e specs you did not run, legacy `IssueFactory` methods left for other
  callers.
- For conversions, a before/after table of the messages.

## Rules that are easy to get wrong

These come from review feedback on the routing conversion. Each one has a
reason.

- **No text in factories, no `BinaryUtils` in messages.** Names come from
  `IdentityFormatter` through the renderer, so every entity is named the same
  way everywhere.
- **Render once, at the end, inside the unit of work.** After rollback, the
  reads no longer see what the command wrote. Rendering in phases also
  multiplies the reads.
- **Collect all facts of a step and return them together**, so the user sees
  every problem at once and names are read in one batch. This applies to
  new issues. In a conversion, keep the existing number of issues, and
  propose "report them all" as a follow-up.
- **Set `identity` on a reference only when you hold the exact identity
  fields**, and always for an entity this command created or changed through
  cached edit actions. The reads cannot see it.
- **Do not repeat lists from `relatedEntities` in the message.** The client
  shows them. The message names single entities and describes the lists.
- **Do not put the entity type before a name.** The display name already
  starts with it: write `Keep UseCase 'Playback'`, not
  `Keep use case UseCase 'Playback'`.
- **Handle every optional role in the template** (`usecase ? ... : ...`), and
  test both branches.
- **Never change an existing code's wire string**, and never reuse a code for
  a different situation.
- `packages/core` stays framework-free, and imports use `.js` extensions.
- New files start with the Qualcomm BSD-3-Clause copyright header.

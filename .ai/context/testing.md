# Testing Rules

How to decide what to test, at which level, and when. `CLAUDE.md` has the summary; this file has the detail. Every workflow uses it: a direct change, the `deliver` skill, and the legacy skills.

## 1. Start from what exists

Before writing a test, search the existing tests for the behaviour you are about to change (`grep` the handler, query, or entity name under `packages/*/tests/`).

- If a test already covers it, extend or adjust that test. Do not add a parallel one.
- If you change behaviour that an existing test asserts, update that test in the same change and say so in your report.

## 2. An owning level per behaviour

Each behaviour is owned by the lowest level that can observe it; that is where its scenarios and edge cases live. Repeat a scenario at another level only when that level gives different evidence, for example:

- unit: the rule computes the right result
- integration: the persisted state and transaction behaviour are right
- e2e: the route returns the intended status and body to the client

Re-running the same branches at a higher level with no new evidence is duplication; do not do it.

| Code under change | Owning level | Where | Notes |
|---|---|---|---|
| Domain entity, value object, pure domain service, algorithm | Unit | `packages/core/tests/unit/` | No mocks needed; use real objects |
| Command handler branching, validation, rollback before every early `Result.fail` | Unit with fake ports | `packages/core/tests/unit/` | Use helpers in `packages/core/tests/helpers/`; assert outcomes, not call order |
| Query service, repository, bulk inserter, `edit_actions` application, apply-changes | Integration | `packages/infrastructure/persistence/tests/integration/` | In-memory SQLite; this is where SQL and mapping bugs show up |
| Cross-layer application flow in core that needs real persistence | Integration | `packages/core/tests/integration/` | Only when a unit test with fakes would hide the bug |
| HTTP status mapping, DTO validation, serialization, routing | E2E | `packages/api/tests/e2e/` | One happy path plus each distinct status code; do not re-test domain branches here |
| NestJS filters, guards, decorators | Unit | `packages/api/tests/unit/` | |
| Types, enums, interfaces, barrel exports | Build | `pnpm --filter <pkg> run build` | TypeScript is the test |

If a domain rule is already owned by a unit test, the E2E test for that endpoint checks only that the rule's failure reaches the client with the right status and issue code.

## 3. When to write tests

Code is reviewed and reworked in short iterations. Tests that pin behaviour at the slice boundary survive that rework; tests coupled to internals (helper signatures, fake-port call shapes, edge cases of a unit whose design is still under review) get rewritten. So:

1. **Test intent (planning).** When planning a slice, list the scenarios as one line each: input → expected outcome, and the owning level. No test code yet.
2. **With the code (default).** Write the behaviour tests at the slice boundary, the contract other code or the client depends on, and everything on the never-defer list below. Tests are how you find defects before the developer reviews, so do not hold back useful ones.
3. **Deferred (the exception).** Defer a test only when it depends on internals that review is likely to change, or on an integration that does not exist yet. For each deferred test, record the reason and when it will be written ("after review of slice 2", "when the adapter lands in slice 4"). Write it then and present it as a test-only diff.

"Code reviewed" and "fully verified" are different states. Record each deferred test in the checkpoint report and, under `deliver`, in `progress.md` under "Deferred tests". A deferred test is not optional: the slice is not `done` until it is written or the developer drops it explicitly.

### Never defer

- **Bug fixes:** a regression test that fails before the fix and passes after it.
- **Algorithm-heavy logic** (graph traversal, path finding, merge or fold rules, ID mapping): write the tests first and let them drive the code (TDD). These are the cases where tests find bugs, not only guard against them.
- **Data integrity:** anything that writes, deletes, or maps foreign keys.
- **Rollback:** every early-failure path in a handler that has started a transaction.
- **Contract status codes:** for a new or changed endpoint, each distinct HTTP status the contract promises.

## 4. A test is worth writing when it has all three

1. A **real production object** under test (not a mock of the thing you just wrote)
2. A **concrete input** that exercises a specific code path
3. An **observable outcome**: a return value, an error with specific content, or a side effect you can query

### Do not write these (dead weight)

| Pattern | Example | Why |
|---|---|---|
| Internal enum or const value equality | `expect(SOURCE.MANUAL).toBe('MANUAL')` for a value that never leaves the process | TypeScript already guarantees it |
| Asserting what you just assigned | `expect(ctx.sessionId).toBe(1)` on an object you just built | Tests nothing |
| Mock of the interface you just defined | Inline `IFoo` mock that returns a hard-coded value, then asserting that value | The production code is not under test |
| Export smoke test | `expect(SOURCE).toBeDefined()` | The build catches it |
| "Does not throw" on a stub | Calling a no-op and asserting no throw | Passes regardless of the implementation |
| Placeholder | `expect(true).toBe(true)` | Delete it |
| Same scenario at a second level with no new evidence | Re-testing a domain rule's branches in E2E | Doubles maintenance; see section 2 |

**Wire values are different.** TypeScript does not stop someone changing a string that clients depend on: issue codes, enum values serialised in API responses, values written to `.awsp` / `.acdb` files. A test that asserts the released wire value (preferably at the e2e or integration level, where the value is actually serialised) is a compatibility check, not dead weight.

## 5. Verification

Start narrow and widen with the impact of the change.

**While iterating** (after each edit): run only the tests for the code you touched.

```bash
pnpm --filter <pkg> run test:unit --testPathPattern="<test file name or folder>"
```

**At a checkpoint or the end of a small change:**

```bash
pnpm --filter <pkg> run build
pnpm --filter <pkg> run test:unit
pnpm --filter <pkg> run test:integration   # if the change touches persistence or core integration tests
pnpm exec eslint <touched files>
pnpm exec prettier --check <touched files>
```

Run each command on its own, and run ESLint and Prettier through `pnpm exec`, not `npx`. The implementer agents' permissions ask before any command that contains `npx`, because `npx` can download and run packages. A check chained onto another command makes the whole command ask.

Run these for each package the change touches. Packages with tests: `@arc/core`, `@arc/api`, `@arc/persistence`, `@arc/fs`. `@arc/api` also has `test:e2e`; run it when the change touches an endpoint, a DTO, or a filter. Skip a check only when the change cannot affect it (a test-only change does not need `build` of other packages), and say which you skipped.

**Before a PR, or when the developer asks for full CI.** This matches `.github/workflows/ci-cd.yml`, which runs `pnpm coverage` as its test step:

```bash
pnpm run format:check
pnpm run lint
pnpm run build
pnpm coverage        # CI's test step: all tests plus coverage. `pnpm test` runs the same tests without coverage.
```

Report the result of each command. If something fails and you could not fix it, say so plainly and include the failing output. Never describe a check as passing if you did not run it.

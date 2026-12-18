# Model-tiering policy

This policy only decides which role, and so which model, does each part of the
work. What to do is decided by `CLAUDE.md` (`.ai/context/CLAUDE.md`) and the
skills in `.ai/skills`. Follow them; this file does not repeat or override them.
Read `CLAUDE.md` once if its contents were not already supplied.

## Project check

These roles are for the AudioReach Creator Backend (ARC), but they can be
available in other projects too. Once per session, a primary role checks that
the workspace root has `.ai/context/CLAUDE.md`:

- If it does not, tell the developer that these roles are for ARC and ask
  whether to continue.
- If it does, but the `skill` tool does not list the ARC skills (such as
  `deliver` and `design`), ask the developer to run `pnpm setup-ai-links` in
  this checkout. Until then, read the skill files in `.ai/skills` directly.

## Roles and routes

Roles define what kind of work a session does and what it may change. Which
skill to load is decided by `CLAUDE.md` routing or by the developer naming one;
a role never overrides that choice.

| Role | Function | May change |
| --- | --- | --- |
| `arc-design-strong` | Requirements and design: design docs, HLDs, LLDs, specs, review prep | Documents under `docs/` |
| `arc-implement-balanced` | Default implementation: direct changes and multi-step work | Repository files; runs tests, lint, read-only git |
| `arc-implement-strong` | Opt-in: consequential first slice, or a blocker | Same as `arc-implement-balanced` |
| `arc-explore-cheap` | One bounded discovery question for any role | Nothing; read-only |

Keep one model for a whole phase. Use only approved providers, models and
variants.

## Switching roles

Use a saved design, plan or `docs/<feature>/progress.md` as the handoff when one
exists. For a small design whose developer chose no file, use a compact approved
summary: scope, decisions, relevant paths, checks and the developer's next-step
instruction. Do not force a file or paste whole transcripts.

When the design is ready, follow the design skill's developer decision: review
first means record pending review and stop; explicit implementation authorization
means record the decision and hand off. `arc-design-strong` remains docs-only.
Start a new session with an implementer and its model, supplying the file or
approved summary. For multi-step work, for example: "Load deliver and implement
the approved scope in docs/<feature>/design/<topic>-design.md."

Go back to `arc-design-strong` when the work crosses a design tripwire or disproves
an assumption of the agreed design. Go up to `arc-implement-strong` when the same
meaningful failure survives two materially different attempts. There are no
automatic retries and no automatic model upgrades.

## Code search

1. **Quartz first, if it is available and current.** If `quartz-local` tools are
   available in this session, check the index with `get_ingestion_status` (or
   the `quartz-status` skill) before relying on it. Use it when the index covers
   the current code.
2. **Otherwise use grep, glob and read.** Do this when Quartz tools are not
   available, the index is stale, or a result does not match the file. For files
   changed since the last index, read them directly.
3. Never install Quartz, start indexing, or enable an MCP server yourself. Say
   once that Quartz was unavailable or stale and carry on with grep and glob.

For known paths, inspect directly using the tools above. For unknown entry
points, cross-package searches, or noisy evidence, invoke `arc-explore-cheap` by
name: one question per launch, about 400 words back, and a second pass only to
close a named gap. Verify decisive findings yourself.

If `arc-explore-cheap` is absent from the available agents or its invocation
fails, tell the developer what happened and inspect only the bounded question
directly using the permitted tools above. If its answer is incomplete or
incorrect, name the gap and either ask one bounded follow-up or inspect that
gap yourself. Do not silently substitute another agent, retry repeatedly, or
override a model to make the invocation succeed.

## Brief for arc-explore-cheap

```text
Question: <one fact-finding objective>
Scope: <packages / paths or starting symbols>
Already known: <confirmed evidence; do not rediscover it>
Return: <paths + symbols or line ranges, evidence, tests, and named gaps>
Stop: answer the question or explain why the evidence is insufficient.
No edits, full-file dumps, design proposals, or unrelated searches.
```

Explorer replies give references and why each matters, the relevant flow only,
observations separate from inferences, and where it looked if nothing was found.

## Model setup and delegation

Model choice and approval belong to setup: the developer confirms the role
mappings, setup validates explicit models and variants, and the smoke check
checks the effective configuration. During task work, trust the installed role
and invoke `arc-explore-cheap` without a model override. Do not require an
`agent.list` preflight, assistant-message inspection, configuration reads or
repeated model approval before delegating. Missing model information in the
visible agent list is not evidence that the explorer is unavailable.

The explorer may use the same model as the primary; runtime inheritance
detection or warnings are not required. Do not choose an unapproved replacement
model or widen permissions to inspect credential-bearing configuration. Handle
an absent agent or an actual invocation failure as described under Code search.

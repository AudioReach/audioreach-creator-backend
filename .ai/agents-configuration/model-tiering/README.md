# Native OpenCode model tiers

Four roles, not one agent per model. No router, plugin, new service, application
changes, or automatic retries. Tested installation: **OpenCode V2.4.6**; the
global install was rechecked on V2.5.1, without inference.
See [VALIDATION.md](VALIDATION.md) for observations, usage/cost, files, and gaps.

| Role | Mode | Use |
| --- | --- | --- |
| `arc-design-strong` | Primary | Requirements and design; writes under `docs/` only |
| `arc-explore-cheap` | Subagent | One bounded discovery question; read-only |
| `arc-implement-balanced` | Primary | Default implementation: direct and multi-step work |
| `arc-implement-strong` | Primary, opt-in | Consequential first slice or meaningful blocker |

Roles define the kind of work and what a session may change; they do not pick
skills. `CLAUDE.md` routing, or the developer naming a skill, decides that.
[WORKFLOW.md](WORKFLOW.md) describes the roles and the handoff through files
(design doc, plan, `docs/<feature>/progress.md`), or a concise approved summary
when the developer chooses a small design without a file. Neither `CLAUDE.md`
nor the skills are copied into agent prompts.

The primary roles check for `.ai/context/CLAUDE.md` at the workspace root. If
it is missing, they explain that the roles are for ARC and ask before continuing;
they do not refuse outright. The check uses the tracked source, not generated
`AGENTS.md`.

## Set up or change models

The roles are installed once, in your global OpenCode config, and then work in
every ARC checkout. Skills stay per checkout: run `pnpm setup-ai-links` in each
new checkout, and again when the skills change.

The quickest way is to ask an agent to follow
[the one-prompt setup guide](../../../docs/ai-support/model-tiering-global-setup.md).
It explains each role, suggests models from your enabled list, and asks you to
choose or confirm each assignment. There are no shared model defaults; exact
IDs stay in your global `arc/model-roles.json`, not in tracked documentation.
Following the guide authorizes global-role setup only. It asks separately before
removing old per-checkout roles, even when the smoke check passes, and preserves
unrelated settings.
To set up by hand, run `opencode debug paths config` to find the global config
folder; the paths below are relative to it.

1. Run `opencode --version` and `pnpm ai:model-tiers --list` for the exact model
   IDs and their variants. Obtain work-code approval; availability is not
   approval.
2. Create `arc/model-roles.json`: a JSON object with exactly the four role
   names above as keys, each mapped to an approved `provider/model#variant`
   string. Or keep the file anywhere and pass `--mappings <path>`; setup copies
   it to `arc/model-roles.json`. Do not put provider inventory, endpoints,
   credentials, or personal model IDs in tracked files.
3. Run, from anywhere in the repository (Windows, Linux or macOS):

   ```sh
   pnpm ai:model-tiers          # install the roles in the global config
   pnpm ai:model-tiers:smoke    # check the effective roles and permissions
   ```

   Only Node and OpenCode are needed; the scripts use Node built-ins and add no
   dependencies. Without pnpm, run `node .ai/agents-configuration/model-tiering/setup.mjs`
   and `smoke.mjs` directly. Setup accepts `--mappings <path>`,
   `--config-dir <path>` to use another config folder, and `--list` on its own
   to print the enabled models with their variants, without writing anything.

The setup helper validates availability and variants without inference. It
copies `WORKFLOW.md` to `arc/WORKFLOW.md`, then writes the four complete roles to
`opencode.json`; each role's prompt starts with `{file:arc/WORKFLOW.md}`, which
resolves from the folder of `opencode.json`. It backs up an existing
`opencode.json` to `opencode.json.bak-<time>` first, keeps every other setting,
and does not change the default agent. It stops without writing if a model or
variant is unavailable, or if the config is JSONC (an `opencode.jsonc` file, or
comments in `opencode.json`). No placeholder IDs or inheritance are used.

Change assignments in `arc/model-roles.json`, rerun setup, and recheck effective
agents. The installed copy does not follow the repository: after pulling changes
to `WORKFLOW.md` or `agents.template.json`, rerun setup. For deliberate
permission changes, edit `agents.template.json` and rerun setup; edits to the
installed role definitions are replaced. Do not define `arc-*` roles or
`permissions` in a checkout's `.opencode/opencode.json`: project config
overrides the global roles. The smoke check compares the complete effective
roles, including permissions, in this checkout and an unrelated folder; any
difference fails the check.

**V2 merge caveat:** `disabled: true` removes a definition at that point in
loading. A later model-only reactivation does not restore its permissions.
The inactive template is never loaded directly; setup emits complete roles with
explicit models. Do not recreate the unsafe disabled-then-model-only overlay.

## Switch phase and verify the effective model

Open the native agent picker with **Ctrl+X, then A**, or use **Shift+Tab** to
cycle (defaults; customized bindings may differ). Use **`/models`** to choose
the current session model; **Ctrl+T** cycles available variants.

**Switching an agent does not reset the session model** (V2.4.6; the smoke
check confirms it on V2.5.1). After changing
Design to Implement, select the intended model/variant as well, and check both
displayed selections *before* submitting. A manual override carries across
primary-agent switches and overrides the role preference. Existing children
are independent; neither selector is assumed to change their models.

Native API inspection, without exporting prompts or source:

```sh
# Effective registered roles for THIS directory (debug commands may show home).
opencode api agent.list --param "location[directory]=<absolute repo path>"
# Copy the session ID from the command palette; inspect stored agent/model.
opencode api session.get --param sessionID=YOUR_SESSION_ID
```

`agent.list` reports configured defaults and merged permissions, not proof of an
actual model request. `session.get` reports stored session selection. Actual
assistant message `model` metadata is request evidence; inspect the child
session separately. Do not use a child's self-description as proof. Gateway
internal routing beyond OpenCode's request metadata remains unverified.

Prefer this explicit CLI alternative for a clean handoff, from repo root (works
in bash and PowerShell). It reads the model from the global `arc/model-roles.json`:

```sh
opencode run --agent arc-implement-balanced --model "$(node -p "require(require('path').join(String(require('child_process').execSync('opencode debug paths config')).trim(), 'arc', 'model-roles.json'))['arc-implement-balanced']")" "Load deliver and resume from docs/<feature>/progress.md."
```

Use neither `--continue` nor an old `--session` for a clean session. Point at
the design doc or `progress.md`, not the transcript. Do not use `--auto`: git
writes, installs and network commands still ask. Config changes reload live,
including the global roles; if the roles do not appear, run `/reload` or restart
OpenCode. No upgrade or migration is needed.

Model choice and approval happen during setup; primaries do not need a model
preflight or repeated approval before calling `arc-explore-cheap`. They invoke
the named role without a model override. The explorer may use the same model as
the primary; runtime inheritance warnings are not required.

Known-file checks stay direct. Unknown entry points, cross-package searches and
noisy evidence use the explorer. If it is absent or its invocation fails, the
primary reports the problem and inspects only the bounded question with its
permitted tools. Inadequate evidence gets one named-gap follow-up or narrow
direct inspection. Missing model metadata alone is not a reason to bypass the
explorer. Never silently substitute another agent or model; verify decisive
findings yourself. See [WORKFLOW.md](WORKFLOW.md#code-search).

## Permission boundaries and Quartz

Every role starts with deny-all, then explicit allows, then secret denies (last
match wins). These rules are **not an OS sandbox**; allowed shell commands run
with host authority.

| Role | Allowed without asking | Asks | Denied |
| --- | --- | --- | --- |
| All | `read`, `grep`, `glob`, read-only Quartz tools | | Secret files, web, unknown tools |
| `arc-design-strong` | Edit `docs/**`, read-only git, skills, `arc-explore-cheap` | | Other edits, other shell |
| `arc-explore-cheap` | | | Edit, shell, skills, children |
| Implementers | Edit in repo, shell (tests, lint, type checks, read-only git), skills, `arc-explore-cheap` | Git writes, installs, network, recursive deletes, external dirs, edits to agent config | |

Read-only git is `log`, `status`, `diff`, `show`, `blame`, `branch` (list),
`rev-parse`, `ls-files` and `grep`. Asked git commands include `add`, `commit`,
`push`, `pull`, `fetch`, `reset`, `rebase`, `merge`, `checkout`, `switch`,
`restore`, `clean`, `stash` and branch deletion. Edits to `opencode.json`,
`.opencode/*` and `.ai/agents-configuration/*` ask, so an agent cannot widen
its own permissions. The global config is outside the repository, so editing
it is an external-directory action: implementers ask, the other roles are
denied. Secret denies cover `*.env*`, `*secret*`, `*credential*`,
`*.pem` and `*.key`; read-only roles also cannot read `.git/*` or `.opencode/*`.

**Quartz.** Each developer installs and indexes Quartz per repo; it is optional.
Read-only `quartz-local_*` actions (`get_*`, `find_*`, `search_*`, `analyze_*`,
`mcp_buffer_*`, health and dependency analysis) are allowed for every role.
Mutating actions (`write_new_chunk`, `update_chunk`, `clear_caches`,
`set_analysis_mode`, `set_project_context`) stay denied. Agents use Quartz when
it is connected and its index is current, and fall back to grep, glob and read
otherwise (see [WORKFLOW.md](WORKFLOW.md#code-search)). They never install,
index or enable an MCP server.

## Copy-ready scenarios

Select the role **and** its intended model first.

**Small fix → Balanced (direct route)**

```text
Fix the failing test <name> in <package>. Preserve the public contract.
Run the targeted test and the package type-check. Report the change, the checks
run, and any risks.
```

**Design → Strong**

```text
Design <feature>. Load the design skill. Use arc-explore-cheap for bounded
questions, such as locating entry points and existing tests.
```

Design is not required for every change: investigate existing code and apply the
project routing first. If a design is small, the designer asks whether to save a
file or keep a chat summary. After the design is ready, the developer chooses
review first or implementation; the agent does not impose a review meeting/PR.

If review is requested, the designer records it as pending and stops with a
resume prompt. If implementation is authorized, it records that instruction and
hands off to a new `arc-implement-balanced` session. For multi-step work:
"Load deliver and implement the approved scope in docs/<feature>/design/...".
For a small chat-only design, use the concise approved handoff summary instead.
The designer remains docs-only; the implementer follows normal direct/deliver
routing.

**Resume → Balanced**

```text
Load deliver and resume from docs/<feature>/progress.md.
```

**Escalation → Strong**

```text
Load deliver and resume from docs/<feature>/progress.md. The current slice is
blocked: <check and minimal failure>. Tried: <two different approaches>.
Diagnose only this blocker; go back to design if an assumption is disproved.
```

## Validation and removal

The default `pnpm ai:model-tiers:smoke` checks role definitions, model mappings,
permissions and native selector behavior without calling models. Linux checks
were observed here; the developer also reported a successful guide and smoke
run on Windows. macOS remains untested. See [VALIDATION.md](VALIDATION.md) for
the evidence and its limits.

If the smoke check reports `OpenCode failed:`, the guide allows one rerun, then
requires the agent to report and stop. Do not change the role template or
permissions to make a check pass.

`pnpm ai:model-tiers:smoke -- --inference` runs approved models against a
disposable non-sensitive fixture, using the native CLI's auth context. There
are no installs or dependencies to add.
It emits summary checks/usage only and retains fixtures for inspection. Native
OpenCode sessions still use their normal storage; this adds no telemetry.
See [VALIDATION.md](VALIDATION.md), including untested UI and routing cases.

To uninstall, run `pnpm ai:model-tiers -- --remove`. It backs up the global
`opencode.json`, removes only the four roles and `arc/WORKFLOW.md`, and keeps
your model choices in `arc/model-roles.json`; delete that file by hand if you no
longer need it. Other agents, settings and Quartz are left untouched.

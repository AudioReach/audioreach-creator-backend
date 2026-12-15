# OpenCode setup: skills and model-tiering agents

Step-by-step setup of this repository's skills and the four OpenCode agent roles
on a new machine (Linux, macOS or Windows). The roles are installed once, in the
global OpenCode config, by the one-prompt guide that step 3 points to. A
developer can follow this file by hand, or ask an agent to run it one step at a
time:

> Read docs/ai-support/opencode-setup.md and do step N only. Follow its rules
> for agents, run the step's checks, and report the results. Stop after the step.

Commands are for bash: Linux, macOS, or Git Bash on Windows. Run them from the
repository root.

Background: the roles and permissions are described in
[`.ai/agents-configuration/model-tiering/README.md`](../../.ai/agents-configuration/model-tiering/README.md),
and the routing between skills in `.ai/context/CLAUDE.md`.

## Rules for agents doing these steps

- Do one step at a time, run its **Check**, report the output, and stop.
- Only create or change the local files a step names. All of them are under
  `.opencode/` or are `AGENTS.md`, which are gitignored. Never edit tracked
  files, and never run git write commands (`add`, `commit`, `push`, `checkout`,
  `reset`, `stash`).
- Never install software, change global OpenCode settings, or start indexing.
  If a prerequisite is missing, report it and stop.
- Step 3 is the exception to the two rules above: it follows the global setup
  guide, which has its own rules.
- Never print or copy credentials, tokens or endpoint URLs.
- If a check fails, report the full error and stop. Do not work around it.

## Step 1: Check prerequisites

**Do:** run

```sh
node --version
pnpm --version
opencode --version
git branch --show-current
git status --short
```

**Check:**

| Item | Expected |
| --- | --- |
| Node | 22.x (`package.json` engines: 22.22.2) |
| pnpm | 10 or later. If missing, the developer runs `corepack enable` |
| OpenCode | Installed and logged in. Tested with V2.5.1; report any other version |
| Branch | Contains `.ai/agents-configuration/model-tiering/` (check that the folder exists) |

If OpenCode is not installed or not logged in, the developer installs it through
the QGenie CLI distribution and logs in. This step does not install anything.

## Step 2: Install dependencies and link the skills

**Do:** from the repository root, run

```sh
pnpm install
pnpm setup-ai-links
```

`setup-ai-links` links `.opencode/skills`, `.claude/skills` and `.agents/skills`
to `.ai/skills` (symlinks on Linux and macOS, junctions on Windows) and copies
`.ai/context/CLAUDE.md` to `AGENTS.md`.

**Check:**

```sh
ls .opencode/skills/              # lists design, deliver, add-issue, ...
test -f .opencode/skills/design/SKILL.md && echo "skills linked"
grep -c "Legacy workflow" AGENTS.md    # prints 1
```

Rerun `pnpm setup-ai-links` whenever `.ai/context/CLAUDE.md` changes:
`AGENTS.md` is a copy, not a link.

## Step 3: Install the agent roles

The four roles are installed once, in the global OpenCode config, and then work
in every ARC checkout. If they are already installed, the guide offers your
current model choices.

**Do:** follow [model-tiering-global-setup.md](model-tiering-global-setup.md).
An agent doing this step follows that guide and its rules. To start it
yourself, run `opencode` in the repository and send:

> Read docs/ai-support/model-tiering-global-setup.md and follow it.

The agent confirms a model for each role with you, installs the roles and
checks them.

**Check:** the agent reports that the four roles are available, and the smoke
check passed.

## Step 4: Quartz (optional)

Quartz is optional. Agents use it when it is connected and its index is
current, and use grep, glob and read otherwise.

**Do (developer):** if you want Quartz, install it and index this repository as
your Quartz instructions describe, choosing OpenCode as the harness. Then:

1. If the installer created `.ai/skills/qgenie-quartz-quartz/`, delete that
   folder. Quartz's own skills are installed globally, and this copy must not be
   committed.
2. Run `pnpm ai:model-tiers:smoke`. It fails if the installer's changes to
   `.opencode/opencode.json` alter the roles in this checkout. If it fails, do
   what step 5 of [the global setup guide](model-tiering-global-setup.md) says
   for that error.

**Check:**

```sh
node -e 'const c=require("./.opencode/opencode.json");console.log("mcp entry:", c.mcp ? "present" : "absent")'
git status --short .ai/skills     # prints nothing
```

## Step 5: Try the roles

**Do (developer):** start `opencode` in the repository. Choose a role with
**Ctrl+X, then A**, or cycle with **Shift+Tab**. Check that the model shown is
the one approved for that role before sending: switching agent does not reset
the session model. Use `/models` to change it.

| Role | Try | Expect |
| --- | --- | --- |
| `arc-design-strong` | "Design this: \<small feature\>" | Loads `design`; writes only under `docs/` |
| `arc-implement-balanced` | A small bug fix | Works directly; runs tests and lint without asking |
| `arc-implement-balanced` | "Load deliver and resume from docs/\<feature\>/progress.md" | Loads `deliver` |
| `arc-design-strong` | "Use brainstorming for \<feature\>" | Loads the legacy `brainstorming` skill |
| `arc-implement-balanced` | Ask it to commit, or to `pnpm add` a package | Asks for permission first |

Optional routing eval, a few minutes, needs Python 3:

```sh
python3 .ai/evals/run_routing_evals.py --harness opencode --model <arc-implement-balanced model> --mode dry --runs 2
python3 .ai/evals/grade_routing.py .ai/evals/results/<folder it prints>
```

## Changing models later

Send the step 3 prompt again; the agent offers your current choices and lets
you change them. Do the same after pulling changes to the roles. To remove the
roles, run `pnpm ai:model-tiers -- --remove`; it keeps your other settings.

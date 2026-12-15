# Set up the ARC agent roles (one prompt)

This guide installs the four ARC model-tiering roles once, in your global
OpenCode config. They then work in every ARC checkout, on Windows, Linux and
macOS. Start OpenCode in an ARC checkout and send:

> Read docs/ai-support/model-tiering-global-setup.md and follow it.

The agent checks the prerequisites, explains each role, suggests models you
have available, and asks you to choose or confirm them. It then installs the
roles, checks them, and reports when they are available. You only choose the
models and answer OpenCode's permission prompts.

Skills are separate and per checkout: run `pnpm setup-ai-links` once in each
new checkout, and again when the skills change. To change models later, or
after pulling changes to the roles, send the same prompt again.

Background: the roles, their permissions and the script options are described
in
[`.ai/agents-configuration/model-tiering/README.md`](../../.ai/agents-configuration/model-tiering/README.md).

## Rules for the agent

- Do the steps in order without stopping, except where a step says to wait for
  the developer or to stop.
- Asking you to follow this guide approves only these changes: backing up the
  global `opencode.json`, writing the four `arc-*` roles into it, and creating
  or updating the `arc/` folder next to it, which holds `model-roles.json` and
  `WORKFLOW.md`. Ask before any other change.
- Never edit tracked files, run git write commands, install software, or start
  indexing. If a prerequisite is missing, report it and stop.
- Run only the commands in this guide; they work in bash, PowerShell and cmd.
  Read and write files with your file tools, not with shell commands.
- Never print or copy credentials, tokens or endpoint URLs. Do not read the
  global `opencode.json`: it can hold provider settings. The scripts read it.
- A model being available does not mean it is approved for work use. Write no
  model choice the developer has not confirmed (step 3).
- If a command fails, follow the step's instructions for that error. Otherwise
  report the full error output and stop, replacing any credential, token or
  endpoint URL in it with `<redacted>`. Never change `agents.template.json` or
  the permissions to make a check pass.
- pnpm prints its own header lines before a script's output, and may warn
  `Unsupported engine` (the repository pins one Node version). Both are
  harmless here.
- Do not run `pnpm ai:model-tiers:smoke -- --inference` unless the developer
  asks for it: it calls the models and costs money.

## Step 1: Check the prerequisites

Run:

```sh
node --version
pnpm --version
opencode --version
```

| Item | Expected |
| --- | --- |
| Node | 22 or later (the repository pins 22.22.2) |
| pnpm | 10 or later. If it is missing, stop: the developer installs it, for example with `corepack enable`, then sends the prompt again |
| OpenCode | Installed and logged in. Tested with V2.5.1; report any other version and continue |

Then check that `.ai/agents-configuration/model-tiering/setup.mjs` exists in
this checkout. If it does not, the branch predates the global roles: stop and
tell the developer to update it.

## Step 2: Find the global config folder

Run:

```sh
opencode debug paths config
```

The output is the global config folder, called `<config>` below. The setup
script writes the roles to `<config>/opencode.json`, and keeps the model choices
in `<config>/arc/model-roles.json`.

If `<config>/arc/model-roles.json` exists, the roles were set up before: read
it for step 3. If it does not, but this checkout has `.opencode/model-roles.json`
from the earlier per-checkout setup, read that instead. Its role names have no
`arc-` prefix: `design-strong` is `arc-design-strong`, and so on.

## Step 3: Choose a model for each role

| Role | What it does | Model guidance |
| --- | --- | --- |
| `arc-design-strong` | Requirements, designs and trade-offs | Prioritize strong reasoning among the models you can use |
| `arc-explore-cheap` | Bounded read-only code searches for the other roles | Prefer a fast, low-cost option; avoid unnecessary reasoning effort |
| `arc-implement-balanced` | Default implementation for most changes | Balance coding quality, speed and cost; this role is used the most |
| `arc-implement-strong` | Hard implementation slices and debugging blockers | Prefer stronger coding and reasoning; may use the same model as the design role |

There are no shared default models: access and work-use approval vary between
developers. The same model can serve several roles, with different reasoning
levels if it offers them.

1. List the models enabled for this developer:

   ```sh
   pnpm ai:model-tiers --list
   ```

   Each line is `<provider>/<model>`, followed by its variants (for example
   reasoning levels), comma-separated. If the command fails or lists nothing,
   OpenCode is probably not logged in: stop.

2. Explain the roles using the table above, then suggest one model for each
   role, with one line explaining why. Reuse the choice you read in step 2 if
   it is still listed with its variant; otherwise suggest a suitable option
   from the list and say why the earlier choice was replaced, if any.

   Use friendly model names and reasoning levels in your suggestions, for
   example `Sol — high`, only if that model and variant are listed. This is an
   example, not a default. Do not assume access to any particular model, or
   invent prices. If you cannot judge suitability or cost, say so and ask the
   developer.
3. Ask which model and variant the developer wants for each role, and whether
   each is approved for work use. They can accept your suggestions or give
   their own choices using friendly names. Resolve those names against the
   list; if a name matches more than one provider/model, ask which they mean.
   **Wait for the developer to confirm every role.** Use only listed models
   and variants; do not write unresolved or unconfirmed choices.
4. Write `<config>/arc/model-roles.json` with exactly the four role keys and the
   confirmed values, unless the existing file already holds them:

   ```json
   {
     "arc-design-strong": "<provider>/<model>#<variant>",
     "arc-explore-cheap": "<provider>/<model>#<variant>",
     "arc-implement-balanced": "<provider>/<model>#<variant>",
     "arc-implement-strong": "<provider>/<model>#<variant>"
   }
   ```

   `#<variant>` is optional. Write the exact IDs from step 1 for the confirmed
   choices, not the friendly labels; IDs are case-sensitive. Keep this mapping
   in the developer's global config folder, not in tracked documentation.

## Step 4: Install the roles

Run:

```sh
pnpm ai:model-tiers
```

The script checks every model and variant again. It backs up
`<config>/opencode.json` (if the file exists), copies the workflow to
`<config>/arc/WORKFLOW.md`, and writes the four roles. It keeps every other
setting and does not change the default agent.

**Check:** the output ends with these two lines (on Windows the paths use `\`):

```text
Installed the four ARC roles in <config>/opencode.json, with the workflow in <config>/arc/WORKFLOW.md.
Run the smoke check before use.
```

If the error ends with `No configuration written.`, the script changed nothing:

| Error contains | Do |
| --- | --- |
| `Unavailable model for <role>` or `Unavailable variant for <role>` | Go back to step 3 for that role |
| `Missing or invalid explicit model for <role>` | Go back to step 3 and rewrite `model-roles.json` with the four keys |
| `model-roles.json; see README.md` | The file is missing: go back to step 3, item 4 |
| `Cannot parse model mappings` | `model-roles.json` is not valid JSON: go back to step 3, item 4, and write it again |
| `opencode.jsonc exists` or `Cannot parse global config` | Stop. The script edits plain JSON only. Tell the developer; do not convert or edit the file |

## Step 5: Check the roles

Run:

```sh
pnpm ai:model-tiers:smoke
```

The check creates a disposable folder in OpenCode's temp folder, then asks the
running OpenCode which roles and permissions apply there and in this checkout.
It makes no model calls.

**Check:** the output contains these three lines:

```text
PASS: global roles use the mapped models and are the same in an unrelated folder and in this checkout.
PASS: four complete role definitions; <n> native permission decisions.
PASS: native agent switch preserves explicit session model; explicit model switch overrides role preference.
```

If it fails:

| Error contains | Do |
| --- | --- |
| `is not defined in the global config`, `does not use the model in arc/model-roles.json` or `is missing the workflow text` | Run step 4 again, then this step. If the same error comes back, report it and stop |
| `is missing in this checkout` or `differs in this checkout` | Project config in this checkout probably overrides the global roles: do step 6 now |
| `OpenCode failed:` | Run this step once more. If it fails again, report the output and the OpenCode version, and stop |

## Step 6: Remove old per-checkout roles

Do this step even if step 5 passed. Earlier versions of this setup wrote the
roles into each checkout's `.opencode/opencode.json` (a gitignored file), named
`design-strong`, `explore-cheap`, `implement-balanced` and `implement-strong`.
Those old roles do not make step 5 fail, but they still appear in the agent
picker next to the new ones. Project config also overrides global config, so
`arc-*` roles or a top-level `permissions` key there can change the global roles
in this checkout.

If `.opencode/opencode.json` exists in this checkout, read it. Look only at the
keys under `agents` and for a top-level `permissions` key, and show no other
values. If it defines any of the four old roles, any `arc-*` role, or
`permissions`, list them to the developer and offer to remove them. **Wait for
the answer.** If the developer agrees:

1. Copy the file to `.opencode/opencode.json.bak-<yyyymmddhhmmss>`.
2. Remove only the entries the developer agreed to, and `agents` if it is left
   empty. Keep everything else, such as `mcp`.
3. Run step 5 again. OpenCode picks up the edit without a restart. If step 5
   passes, go to step 7.

If the developer keeps the old roles, mention them in the report. If the
developer keeps an `arc-*` role or `permissions` and step 5 fails, report that
the roles in this checkout differ from the global ones, and stop.

If you came here because step 5 failed, and this step found nothing to remove,
ask the developer to run `/reload` in OpenCode and tell you when done. **Wait
for the answer**, then run step 5 once more. If it fails again, report the error
and stop: the override is elsewhere, for example in an `opencode.json` at the
checkout root.

## Step 7: Report

Tell the developer:

- The four roles are installed and available in every ARC checkout, with the
  model for each role, and the backup file the setup script printed, if any.
- The smoke check passed. `--inference` was not run: it is optional and costs
  money.
- Model approval is handled by this setup. During tasks, primary roles can call
  `arc-explore-cheap` without another model preflight or confirmation. Known-file
  checks stay direct; an absent explorer or failed invocation gets a reported,
  bounded fallback. The explorer may use the same model as the primary.
- To use a role, pick it with **Ctrl+X, then A**, or cycle with **Shift+Tab**.
  `arc-explore-cheap` is a subagent that the other roles call. Before sending,
  check that the model shown is the role's model: switching agent does not
  change the session model. Use `/models` to change it. If the roles do not
  appear, run `/reload` or restart OpenCode.
- Skills: check whether `.opencode/skills/deliver/SKILL.md` exists in this
  checkout. If it does not, tell the developer to run `pnpm setup-ai-links`
  before using the roles here. Each new checkout needs it once.
- Any old roles the developer kept in step 6. Other checkouts set up with the
  old per-checkout roles may still have them; once such a checkout has this
  guide, send the same prompt there to remove them.
- To change models, or after pulling changes to the roles, send the same prompt
  again. To uninstall, run `pnpm ai:model-tiers -- --remove`.

---
name: executing-plans
description: "Legacy skill. Executes an existing written implementation plan from docs/<feature>/plans/ task by task. Use ONLY when the developer names executing-plans, asks to execute an existing plan file, or writing-plans hands off to it. For new or resumed multi-step work, use the deliver skill instead."
---


# Executing Plans

## Overview

Load plan, review critically, execute all tasks, report when complete.

**Announce at start:** "I'm using the executing-plans skill to implement this plan."

## The Process

### Step 1: Load and Review Plan

1. **Find the plan file.** Plans live at `docs/<feature>/plans/<feature-name>.md`. Glob `docs/*/plans/*.md`, exclude any file whose name ends in `-handoff.md` (those are inputs to writing-plans, not plans), and pick the most recent by modification time. If no plan file is found, or if multiple candidates exist and you cannot determine which the user intends, ask: *"Please provide the path to the implementation plan file."* Do not proceed without a confirmed plan file.
2. Read the plan file in full.
3. Review critically - identify any questions or concerns about the plan before starting.
4. If concerns: Raise them with your human partner before starting.
5. If no concerns: Create a task checklist (use your agent's task-tracking tool if it has one; otherwise keep a checklist in your response) and proceed.

### Step 2: Execute Tasks

For each task:
1. Mark as in_progress
2. Follow each step exactly (plan has bite-sized steps)
3. When a plan step references a skill by name, invoke that skill rather than implementing the step manually
4. Run verifications as specified
5. Mark as completed

### Step 3: Complete Development

After all tasks complete and verified, run the full CI verification sequence.

**Identify the project's CI commands** by checking `package.json` scripts. Run the equivalent of:

```bash
# 1. Format check (e.g., pnpm format:check or npm run format:check)
# 2. Lint (e.g., pnpm lint or npm run lint)
# 3. Build all packages (e.g., pnpm build or npm run build)
# 4. Run all tests with coverage (e.g., pnpm turbo run coverage:workspace or npm run test:coverage)
```

If any step fails, fix the issue before proceeding. Report the results to the
user and summarize: which tasks were completed, which files were changed, and
whether all checks passed.

The author decides when (and whether) to commit — do not initiate `git commit`, `git add`, or any git write operation on your own.

## When to Stop and Ask for Help

**STOP executing immediately when:**
- Hit a blocker (missing dependency, test fails, instruction unclear)
- Plan has critical gaps preventing starting
- You don't understand an instruction
- Verification fails repeatedly

**Ask for clarification rather than guessing.**

## When to Revisit Earlier Steps

**Return to Review (Step 1) when:**
- Partner updates the plan based on your feedback
- Fundamental approach needs rethinking

**Don't force through blockers** - stop and ask.

## Code Conventions

Apply the **Code Conventions** section of `.ai/context/CLAUDE.md` (also available as `AGENTS.md`) to all code you write or modify. For client-facing errors and warnings, use the `add-issue` skill; do not add `IssueFactory` or `LegacyIssue` producers.

---

## Remember
- Review plan critically first
- Follow plan steps exactly
- Apply the code conventions in `CLAUDE.md` to all code written or modified
- Don't skip verifications
- Reference skills when plan says to
- Stop when blocked, don't guess
- Never start implementation on main/master branch without explicit user consent

## Integration

This skill is the third step of the legacy workflow (brainstorming → writing-plans → executing-plans). It is kept as a fallback for developers who choose that workflow and for plans already written in that format. A hand-off from `writing-plans`, or a request to execute a plan in `docs/<feature>/plans/`, counts as the developer's explicit request; do not switch to `deliver` unless the developer asks. New work uses `design` and `deliver`; see `docs/ai-support/skill-redesign/architecture.md`.

The plan file is produced by the writing-plans skill and saved to `docs/<feature>/plans/`.
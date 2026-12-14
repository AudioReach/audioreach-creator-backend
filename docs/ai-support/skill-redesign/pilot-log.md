# Phase 2 Pilot Log

One entry per real task done with the new workflow. Fill it in right after the task, while it is fresh; it takes about two minutes. After 5–10 entries, review the log and tune the skills (see `architecture.md` section 7).

## What to look for

- **Routing:** did the agent pick the workflow you would have picked? Count missed escalations (it should have designed but did not) and over-escalations (ceremony for a small change) separately; they need opposite fixes.
- **Interruptions:** how many times did you have to answer, correct, or redirect? Which of them were avoidable?
- **Questions:** were the batched questions useful, or did they cover things the code already answered?
- **Test churn:** did you rewrite or delete tests during review? Were tests deferred only for a recorded reason, and were they written when promised? Did any defect surface only after review because a test was deferred?
- **Resume:** when you started a new session from `progress.md`, did the agent rebuild the right context without extra prompting?
- **Agent:** which agent and model. Differences between agents are part of what we are testing.

## Entries

### <date> — <task, one line>

- **Agent / model:**
- **Expected route → actual route:** <direct / design (tier) / deliver> → <...>
- **Skill triggered correctly?** yes / no (which one, and should it have)
- **Interruptions:** <count>; avoidable: <which>
- **Questions:** <useful / redundant / missing>
- **Slices:** <count>; right size? <too big / ok / too small>
- **Tests:** rewritten in review: <count>; deferred tests completed: yes / no / n/a
- **Resume used?** yes / no; worked: <yes / what was missing>
- **Friction (the one thing to fix):**
- **Worked well:**

<!-- Copy the block above for each task. -->

## Review notes

<Patterns found at each review, and the skill changes made because of them.>

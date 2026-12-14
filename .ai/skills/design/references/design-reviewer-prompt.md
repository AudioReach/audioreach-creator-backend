# Design Reviewer Prompt

Use this when you want an independent review of a design doc, HLD, or LLD. If your agent supports subagents, give the prompt below to a fresh general-purpose subagent so the review is not anchored on your own reasoning. If it does not, run the same checks yourself, reading the document as if you had not written it.

Fill in the bracketed paths. Do not paste your conclusions into the prompt.

```
You are reviewing a design document for the audioreach-creator-backend repository.

Document to review: [DOC_PATH]
Parent document, if any (HLD or framework HLD): [PARENT_PATH or "none"]
Project rules: .ai/context/CLAUDE.md
Testing rules: .ai/context/testing.md

Read the document, the parent document, and the project rules. Read at most 3–4
source files, and only to check a specific claim the document makes about the
existing code.

Check:

| Category | Look for |
|---|---|
| Architecture | Core importing a framework or Node API; CQRS bypassed; dependencies pointing outward |
| Contracts | Ports, REST endpoints, status codes, issue codes, or transaction boundaries that are missing, ambiguous, or inconsistent between sections |
| Agreed decisions | Anything that contradicts a decision marked Agreed here or in the parent |
| Requirements | A requirement with no design element; behaviour in the design with no requirement |
| Failure handling | A failure path with no defined client result or rollback behaviour |
| Testing intent | A never-defer scenario (data integrity, rollback, contract status codes, algorithm-heavy logic) with no test intent |
| Ambiguity | A statement two engineers could implement differently |
| Scope | Over-engineering, or features nobody asked for |

Only report issues that would cause a wrong implementation or a failed review.
Do not report wording or style preferences, or a section being shorter than others.

Output:

## Design review
**Status:** Ready for review | Issues found
**Issues:**
- [Section]: [issue] — [what would go wrong]
**Suggestions (non-blocking):**
- ...
```

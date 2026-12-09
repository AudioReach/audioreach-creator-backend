<!--
 Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 SPDX-License-Identifier: BSD-3-Clause
-->

# Phase 4: KV resolution

[Phase index](README.md) · Previous: [Island transition](03-island-transition.md) ·
Next: [Seed detection](05-seed-detection.md)

## Purpose

[KvResolutionPhase.run](../../../../packages/core/src/application/usecase-designer/use-case-creator/phases/kv-resolution.phase.ts)
turns requested value-definition IDs into key/value pairs and prepares the
baseline used by seed detection. Both AUTO and MANUAL use this phase. Requested
content does not need to correspond to an already-persisted SGKV record.

An `SgkvInstance` is `{keyValues: KvPair[]}`. A pair identifies key and value
definition system IDs; it is not an SGKV row ID. The later expander chooses one
instance per SG and combines them into a candidate GKV.

## Inputs, I/O and output

Inputs are snapshot SGs with `requestedSgkvs`, effective MDF IDs and selected
existing UCs. The phase receives subgraph and key/value-definition repositories.
It reads data but does not create SGKV records or pending writes.

Success sets `context.kvResolutions` with two maps:

| Map | Meaning | Consumer |
| --- | --- | --- |
| `perSg` | Requested routing instances resolved to canonical key/value pairs | Seed comparison and combination expansion |
| `ucFilteredBaseline` | Existing SGKV content filtered by selected UCs' GKV values | Incremental seed comparison |

Both maps are prepared locally. Returned validation issues leave the output field
unpublished; failed required repository reads throw.

## Follow the code in order

1. Read full-detail subgraphs for **all snapshot SG IDs**. `requireAll` rejects
   failed reads; [toSgkvEntries](../../../../packages/core/src/application/usecase-designer/use-case-creator/shared/sgkv-entries.ts)
   flattens their persisted SGKV content for baseline processing.
2. Build `selectedValueSystemIds` from every request-start selected UC's GKV.
   This includes a selected UC later marked for deletion; Phase 2 decisions do
   not filter this set. Manual input normally has no selected UCs.
3. Group baseline entries by SG, keep pairs whose value IDs are in that selected
   set, sort pairs by key/value ID and remove empty filtered instances.
4. Flatten, deduplicate and sort all requested value IDs, then fetch key/value
   definitions in one batch. Build `keyValueByValueSystemId` from found items.
5. Resolve each SG's requested alternatives using the branches below.
6. If any SG/alternative has issues, return them together. Otherwise assign both
   maps to the context and return OK.

Filtering applies to individual baseline pairs, not only whole SGKV records.
A persisted `{v1,v2}` alternative can become `{v1}` when only `v1` belongs to the
selected UC values. The input and baseline therefore have different purposes.

## Per-SG branches

### Empty/MDF canonicalization

If the SG is in `mdf.effective` **or has no requested alternatives**, emit exactly
one empty instance: `[{keyValues: []}]`. MDF repeated empty alternatives do not
multiply combinations. Phase 1 normally rejects non-empty MDF requests before
this phase; canonicalization is a defensive safety net, not the primary error.

For an ordinary SG with explicit alternatives such as `[[], []]`, the per-
alternative loop still runs. Do not claim that this phase universally deduplicates
every empty or repeated alternative; its special canonicalization is narrower.

### Resolve a supplied alternative

Look up every requested value. If any are missing, emit a per-SG missing-value
issue and skip that alternative. Otherwise compare unique key count with pair
count. Repeated key IDs are malformed, **even when the same value ID was repeated**.
Valid pairs are sorted by key ID, then value ID, and appended as an instance.

Any malformed/missing alternative fails the phase as a whole; it is not silently
discarded while publishing its valid siblings. This differs from Phase 8 pruning
incompatible combinations across otherwise valid alternatives.

## Worked example

Suppose SG `10` requests `[101]` and `[102]`, mapping respectively to key/value
`(501,101)` and `(501,102)`. `perSg[10]` has two valid alternatives: different
values for the same key are allowed **between** alternatives. `[101,102]` in one
alternative is malformed because key `501` appears twice.

If the baseline contains `[101,999]` but selected UCs use only value `101`, the
filtered baseline retains only `101`. Seed detection compares canonical instance
sets, not raw SGKV IDs or repository row ordering.

## Debugging and tests

- Separate a failed full-details read from a returned missing-value issue.
- Inspect `selectedValueSystemIds` before diagnosing an unexpected KV seed.
- Inspect the value-to-key lookup before assuming two distinct values use distinct keys.
- Check whether the empty-instance branch ran before examining the alternative loop.
- A populated local `perSg` during a failure is not published context state.

[KV-resolution tests](../../../../packages/core/tests/unit/application/usecase-designer/use-case-creator/phases/kv-resolution.phase.spec.ts)
cover filtered baseline values, required-read failures, unpersisted requested
content, missing/malformed alternatives, publication atomicity and MDF/empty
canonicalization. [Routing-cone tests](../../../../packages/core/tests/unit/application/usecase-designer/use-case-creator/phases/routing-cone.spec.ts)
exercise the Phase 4 → 5 → 6 comparison chain. SGKV creation belongs to
[commit materialization](../../design/commit.md#sgkv-materialization), not this phase.

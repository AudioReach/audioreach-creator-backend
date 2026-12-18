<!--
 Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 SPDX-License-Identifier: BSD-3-Clause
-->

# Use-case routing requirements

This is the consolidated functional specification. Implemented behavior is based
on current source and tests. The overview is followed by detailed EC, deletion,
MDF and lifecycle rules with acceptance scenarios; pending requirements are
separated below. For usage
see the [wiki](../wiki/README.md). Internal contracts and implementation gaps
belong in [architecture](../design/architecture.md), [routing](../design/routing.md),
and [commit](../design/commit.md).

## Purpose and scope

The feature turns an audio graph and selected key/value combinations into
usecases: logical configurations with a graph key vector (GKV), member subgraphs,
and relationships between them. It supports automatic route discovery, explicit
manual topology, reconciliation after graph edits, and review before committing
changes to the project file's database.

Graph editing, importing, and downloading are adjacent workflows. This document
covers their routing/commit dependencies, not their full CRUD or serialization
requirements. Routing does not itself apply pending graph edits to committed data.

### Vocabulary

| Term | Meaning |
| --- | --- |
| SGKV | One subgraph's selected value definitions, each belonging to a key definition. |
| GKV | Compatible union of the member subgraphs' key/value selections. |
| Pair | Stored relationship between two member SGs; data-backed relationships have semantic direction. |
| MDF | Subgraph consisting of IPC TX and IPC RX modules; transparent to key/value contribution. |
| EC | Echo-cancellation data connectivity, treated as a logical boundary rather than an ordinary through-route. |
| Pending change | Session edit not applied to committed graph data. STAGED means selected for commit; UNSTAGED means not selected. |

## Implemented functionality overview

### Scope and selection

1. Routing requires an active DESIGNER or DIFF_MERGE session and stays within its
   project file. Referenced entities must resolve in that file's effective state.
2. The caller supplies active subgraphs and positive data/control-link selections.
   Omission excludes an entity from this run; it does not delete it. Existing links
   are not implicitly included merely because their endpoints are active.
3. Each active SG appears once and supplies zero or more SGKV alternatives.
   Link selections can mix canonical and subsystem-segment IDs; segments resolve
   to canonical parents and duplicate parents are collapsed.
4. Automatic routing optionally accepts existing usecase IDs as incremental
   context. Manual routing does not accept an existing-usecase selection.
5. Automatic requests must account for effective session additions. After an
   impactful deletion they must include affected usecases' surviving members and
   internal links. If existing-usecase IDs are supplied, all affected usecases must
   be acknowledged. Manual calls need not encompass all session additions.

### Automatic and manual creation

1. Automatic routing discovers directed data-link paths and expands compatible
   SGKV combinations. Control links never discover paths or seeds; they can add
   relationships only within an already generated candidate.
2. Automatic graph cycles produce warnings and bounded cycle-terminated paths.
   Multiple logical EC connections on a path are blocking.
3. Manual creation assembles exactly the supplied routable links into one
   topology containing all member and isolated active SGs. Each valid combination
   produces a candidate for that topology, including disconnected structures.
   Directed data cycles are rejected. Control-only relationships do not acquire
   semantic direction from peer order.
4. SGKV alternatives can be new content, not existing SGKV records. Missing value
   definitions or conflicting values for one key are invalid. Conflicting
   combinations are pruned; a topology/path with none blocks the run. An empty
   aggregate GKV produces no usecase.
5. MDF SGs contribute no values. Empty alternatives normalize to one empty
   contribution; assigning values to an MDF is rejected.
6. Same-GKV matching is file-wide, not limited to selected usecase IDs. Exact
   matches avoid duplicate creation; supported automatic interior extensions
   retain identity. Ambiguous topologies require an explicit choice. Manual
   same-GKV/different-topology creation fails rather than silently replacing.
7. Collision choices select a candidate, keep an existing usecase when present,
   or merge all alternatives, and are revalidated against current state. A valid
   active manual override takes precedence; multiple overrides for one GKV fail.

### Reconciliation and diagnostics

1. Deletions are reconciled against committed topology and surviving support,
   rather than deleting every affected usecase. Compatible structural changes
   preserve identity; incompatible replacement can require delete/create proposals.
2. Pure MDF expansion and reverse collapse preserve identity only with unambiguous
   directed data evidence, compatible normal/EC semantics and type, and respect for
   manual edits. Other changes use ordinary reconciliation. Pure MDF maintenance
   alone does not require selection of the affected usecase.
3. One non-branching EC chain through MDF interiors is one logical EC connection.
   Automatic routing creates left, bridge, and right candidates; invalid EC
   combinations block instead of silently omitting a bridge.
4. Removing only unsupported control relationships can trim those pairs while
   preserving identity/type. Control links do not change automatic data-path
   classification. Manual classification differs; see [type semantics](../design/routing.md#type-semantics).
5. Routing reports orphan SGs, internal links, and subsystems as warnings.
   Inter-usecase endpoint coverage failures are blocking. Warnings do not cancel
   otherwise successful changes.
6. Failed routing leaves no partial proposals or cleanup from that invocation.
   Success returns a change group, rendered issues, and before/after details.

### Review and commit

1. Automatic proposals start UNSTAGED. Manual routing and explicit collision
   choices start STAGED and survive automatic cleanup. Rerouting replaces all
   current-session AUTO_ROUTING actions, including previously staged actions.
2. Stage/unstage selects actions by usecase aggregate IDs. Commit applies all
   STAGED session actions, not arbitrary individual change IDs.
3. Commit independently checks the staged result: new/updated usecases must be
   valid, deletions must not break untouched committed usecases, introduced orphans
   are blocked, manual dependencies survive, and SGKV assignments are valid.
   Existing orphans alone do not block an unrelated commit. UNSTAGED proposals
   cannot make a commit valid.
4. Needed SGKV sets are created or exact sets reused atomically with commit.
   Commit is additive for SGKVs; it does not garbage-collect old sets.
5. Validation/persistence failures roll back commit and retain pending work.
   Success removes applied STAGED actions and leaves UNSTAGED actions pending.
   A valid empty commit succeeds with a warning.
6. Discard removes all pending session edits. Ending requires committing or
   discarding STAGED edits first, then discards remaining UNSTAGED proposals.

## Detailed behavior and acceptance scenarios

These rules refine the overview, rather than adding an alternative specification.
Examples use `A -> B` for directed data, `A–B` for control, and `M` for an MDF.
Assume one file, valid references, complete declared scope and compatible,
non-empty GKV unless a case states otherwise. "Creates/updates/deletes" below
means **pending changes**, not immediate modification of committed graph data.

**Status:** unmarked rules describe current implementation. **Known gap** denotes
required behavior not reliably delivered; **Pending** denotes an unavailable
workflow. Test references identify the evidence for each group, not a claim that
every scenario has an HTTP end-to-end test. Implementation steps belong in the
[phase walkthroughs](../wiki/phases/README.md), not in this specification.

### EC detection, boundaries and candidate roles

**FR-EC-01 — Logical EC identity.** An intra-usecase EC data connection has
different routing semantics from a normal data link. A directed chain
`A -> M1 -> ... -> Mn -> B` is one logical EC connection when its interiors are
MDF pass-throughs with unambiguous, non-branching EC continuity. Its physical
members/links remain part of the resulting bridge topology. Parallel independent
crossings, branches, merges, disconnected connections and cycles must not be
collapsed into one merely to pass cardinality validation.

**FR-EC-02 — Boundary rather than ordinary continuation.** On an encountered EC
connection, automatic routing terminates its left path at the logical left
endpoint, begins an independent right path at the right endpoint, and evaluates
a bridge over the complete physical connection. EC boundaries can produce
singleton side paths; this is an exception to ordinary automatic leaf paths.
Control links cannot create an EC crossing or replace its directed data evidence.

**FR-EC-03 — Three roles, not an unconditional count.** The roles are:

- **Left:** the discovered route leading to the logical left endpoint, inclusive.
- **Right:** a discovered route from the logical right endpoint to its leaf.
- **Bridge:** both logical endpoints and all physical MDF interiors/EC pairs.

For a simple compatible connection with one non-empty assignment per role and no
existing-owner collision/suppression, the result is one candidate in each role.
Fan-out, multiple SGKV alternatives, empty GKV, exact matches and same-GKV choices
can change the number of actual proposals. Encountering the same EC boundary
through several left paths must not duplicate bridge expansion for that connection.

**FR-EC-04 — Bridge compatibility.** Evaluate every compatible per-member SGKV
assignment. A bridge's GKV is the compatible union, with MDFs contributing no
values. If every bridge combination conflicts, block the entire routing operation;
do not accept otherwise-valid Left/Right proposals while omitting the incompatible
bridge. A valid all-empty assignment is discarded under the general empty-GKV
rule, not misreported as a key conflict.

**FR-EC-05 — Crossing limits.** A directed routing branch and an effective UC may
contain at most one logical EC connection. A valid MDF EC chain consumes one
crossing, regardless of physical link count. A second independent crossing is
blocking. Ordinary data cycles remain warnings with bounded path termination;
they are not equivalent to a valid multi-EC branch. Automatic path and existing-
catalog checks implement this limit; enforcement for newly generated manual UCs
is incomplete (EC-G04 below), so this is not a guarantee of all write paths.

#### EC candidate acceptance cases

| Case | Given / when | Required outcome |
| --- | --- | --- |
| EC-C01 | `A -> B`, EC `B -> C`, then `C -> D`, with one compatible non-empty assignment per role | Left `{A,B}`, Bridge `{B,C}`, Right `{C,D}` candidates; bridge type EC |
| EC-C02 | One endpoint has two compatible SGKV alternatives | Evaluate both bridge assignments, not an arbitrary first choice |
| EC-C03 | `B -> M1 -> M2 -> C` is one valid EC chain | One logical crossing; bridge includes every physical member and adjacent pair; MDFs add no GKV values |
| EC-C04 | Two left paths reach the same EC connection | Preserve eligible left paths, but expand that connection's bridge once |
| EC-C05 | Left and right are individually valid but every bridge combination chooses different values for one key | Blocking EC-bridge-incompatible issue; no partial proposals from the invocation |
| EC-C06 | A branch reaches two independent logical EC connections | Block routing; do not hide a crossing by treating it as MDF-transparent |
| EC-C07 | A compatible role has an empty aggregate GKV | No UC for that empty role; do not promise three non-empty proposals |

Evidence: [combination tests](../../../packages/core/tests/unit/application/usecase-designer/use-case-creator/phases/combination-expansion/combination-expansion.phase.spec.ts),
[DFS tests](../../../packages/core/tests/unit/application/usecase-designer/use-case-creator/phases/dfs-routing/dfs-routing.phase.spec.ts),
and [logical EC tests](../../../packages/core/tests/unit/application/usecase-designer/use-case-creator/shared/logical-ec-connections.spec.ts).
The logical-chain tests establish recognition, not an unconditional full-routing
outcome for every invalid shape.

### EC lifecycle and legacy compatibility

**FR-EC-06 — Existing bridge lifecycle.** Unchanged topology/GKV against an
existing EC bridge is an exact match, not duplicate creation. A KV-only change
does not delete or overwrite the old committed bridge; a different-GKV candidate
can coexist. Same-GKV ownership still applies across EC, LINKED and ISLAND types:
an EC bridge is not automatically an exact match to a non-EC owner with the same
members/pairs. Actual loss of an endpoint/connection follows deletion impact,
unless eligible MDF normalization preserves the existing identity.

**FR-EC-07 — Legacy EC support.** A legacy monolithic EC UC contains one complete
logical EC connection **plus topology outside that bridge**, on one or both
sides. A multi-SG MDF bridge alone is not legacy merely because it has more than
two members.

- Suppress a generated bridge only when a surviving projected EC UC strictly
  covers every bridge member and directed data pair, and neither logical endpoint
  changed its selected SGKV content. Endpoint overlap alone is insufficient.
- A UC being retired cannot suppress its replacement bridge. A bridge with exact
  existing bridge topology/GKV instead follows ordinary exact matching.
- This suppression does not discard Left/Right candidates merely because their
  members overlap a legacy EC UC; normal GKV matching still applies.
- For deletion reconstruction of a legacy monolithic path, crossing the internal
  EC boundary is allowed only when both logical endpoints' requested SGKV sets
  match the relevant baseline filtered by surviving selected UC values. MDF
  interiors do not become extra logical endpoints. Changed or unavailable
  endpoint evidence closes that boundary for reconstruction.
- A same-GKV successor that strictly adds empty-contribution interior members
  while preserving endpoints can update the legacy UC in place. A new GKV is a
  separate candidate, not an in-place GKV overwrite. Structural deletion of the
  old topology and ordinary candidate discovery remain independently evaluated.

#### EC lifecycle acceptance cases

| Case | Given / when | Required outcome |
| --- | --- | --- |
| EC-L01 | Existing EC bridge, same topology and GKV | Exact match; no duplicate CREATE |
| EC-L02 | Existing bridge topology survives, requested values produce a different GKV | Preserve the committed bridge; consider a new bridge for the new GKV |
| EC-L03 | Surviving legacy EC UC strictly covers the complete generated bridge and endpoint KVs are unchanged | Suppress the redundant bridge only, not Left/Right solely due to overlap |
| EC-L04 | Only bridge endpoints overlap, or an MDF interior/pair is missing from the covering topology | Do not suppress based on overlap alone |
| EC-L05 | Either endpoint's selected KV content changed, or the covering legacy UC is being retired | Reconsider the generated bridge rather than suppressing it |
| EC-L06 | EC bridge and non-EC owner have identical topology and the same GKV | Require same-GKV choice; type difference is not silently ignored |
| EC-L07 | A legacy path needs replacement before/after its EC crossing and logical endpoint content is unchanged | Consider bounded successor paths across the logical EC boundary |
| EC-L08 | Same reconstruction, but a logical endpoint's content changed | Do not use that legacy cross-EC exception; ordinary boundary routing remains available |
| EC-L09 | Delete a bridge connector between separately supported Left/Right UCs | Retire the invalid bridge without treating both supported side UCs as automatic casualties; side changes are judged on their own topology |
| EC-L10 | Replace an existing EC direct pair with one eligible MDF EC chain | Update the same UC identity and preserve EC semantics, rather than delete/recreate |

Evidence: [classification tests](../../../packages/core/tests/unit/application/usecase-designer/use-case-creator/phases/classification/classification.phase.spec.ts),
[deletion-analysis tests](../../../packages/core/tests/unit/application/usecase-designer/use-case-creator/phases/topology-change-analysis/topology-change-analysis.phase.spec.ts),
and [deletion/EC chain regressions](../../../packages/core/tests/unit/application/usecase-designer/use-case-creator/engine/deletion-ec-regression-chain.spec.ts).
The side-ownership regression includes valid side-extension candidates; it does
not imply that every connector deletion updates both sides or requires the same
descriptor count.

### Deletion impact, scope and reconstruction

**FR-DEL-01 — Complete ordinary impact.** Automatic reconciliation evaluates
committed file-wide membership/pairs for SG, data-link and control-link deletion.
Impact includes retirement, structural preservation and type degradation—not
only UCs immediately marked for deletion. Missing overlay rows alone cannot
erase knowledge of what a committed UC previously referenced. Multiple causes
produce a coherent UC outcome; the representative cause prioritizes SG loss,
then data loss, then control loss.

**FR-DEL-02 — Acknowledgment and survivor scope.** When optional existing UC IDs
are supplied, all ordinary affected UCs must be acknowledged, and errors identify
the affected/missing sets. Omitting that optional field skips acknowledgment,
not survivor validation. Affected UCs' surviving members and internal links must
be declared; intentional deletions are accounted for as deletions. Acknowledgment
failure takes precedence over incomplete survivor scope. Confirmed MDF-only
maintenance has a separate exemption; unrelated ordinary impact removes it.

**FR-DEL-03 — Support-aware outcomes.** A lost physical link is benign if sufficient
support for the stored relationship survives. A LINKED pair losing data but
retaining control support can degrade to ISLAND with a warning; an already-ISLAND
UC does not need a duplicate degradation. Solely unsupported control relationships
can be trimmed while preserving identity/type. A different data path between the
same endpoints does not automatically count as direct support or transparent MDF
maintenance.

**FR-DEL-04 — Surviving route discovery.** Removed SGs/links are not traversable.
Surviving endpoints of deleted NORMAL links can initiate automatic evaluation of
remaining fragments. Ordinary isolated SGs do not become singleton automatic
natural-leaf UCs merely because they still have values; they can receive orphan
and has-KVs warnings and be explicitly included through manual creation. EC
singleton side candidates are the stated exception.

**FR-DEL-06 — Endpoint-anchored reconstruction.** For retirement-marked topology
with one stored start and one stored end, consider all bounded directed successor
paths within declared scope. No implicit import of other SGs or DB KV choices is
allowed. Missing/deleted endpoints or no successor leave no reconstruction
candidate; cycles terminate. Valid paths follow the same combination/ownership
rules as ordinary routes. An all-conflict path is a blocking combination error,
not permission to accept partial unrelated output.

For topology without one start/end, automatic reconstruction does not invent a
merged replacement. If only an isolated member was removed and every original
pair survives, preserve the UC and trim that member. If a stored path is broken,
another surviving branch alone does not automatically keep the whole UC.

**Manual-mode boundary.** Manual creation does not perform automatic committed
deletion reconciliation, survivor reconstruction or its affected-selection gate.
It validates the supplied topology and dependencies; independent commit safety
still rejects stale committed topology. This replaces the old assumption that
every deletion gate applied equally to both create modes.

#### Deletion acceptance cases

| Case | Given / when | Required outcome |
| --- | --- | --- |
| DEL-C01 | Several committed UCs share a pair whose required support is deleted | Identify all ordinary affected UCs, not only the first or selected owner |
| DEL-C02 | An explicit UC selection omits an affected owner and survivor scope is also incomplete | Report missing affected-UC acknowledgment first; publish no partial proposals |
| DEL-C03 | Acknowledgment is sufficient, but a surviving member/internal link is omitted | Block for incomplete deletion scope; omission is not deletion |
| DEL-C04 | No UC IDs were supplied, but an affected UC's survivors are omitted | Optional acknowledgment does not bypass survivor validation |
| DEL-C05 | One of two sufficient parallel data links is deleted | Keep the still-supported relationship; deletion alone is benign |
| DEL-C06 | LINKED stored pair loses data and retains only control support | Preserve it through island degradation with an explicit warning |
| DEL-C07 | The same control-only survival occurs for an already-ISLAND UC | No redundant transition or auto-island warning solely for that loss |
| DEL-C08 | Delete only the last control support for an otherwise benign control pair | Trim that pair without retiring the UC solely for this reason |
| DEL-C09 | Delete an isolated member of a UC while all its original pairs survive | Preserve identity and remaining pairs; drop the isolated member |
| DEL-C10 | Delete a member on one branch of a multipath UC, while another branch survives | Keep ordinary retirement handling; do not silently manufacture a smaller merged UC |
| DEL-C11 | Broken `A -> B` has two scoped directed successors `A -> X -> B` and `A -> Y -> B` | Consider both successors; same-GKV ambiguity requires choice rather than arbitrary selection |
| DEL-C12 | Reconstruction encounters a cycle with no path to the original end | Terminate; leave no successor from that branch |
| DEL-C13 | An original start/end was deleted | Do not reconstruct through/import that missing endpoint |
| DEL-C14 | A deletion affects no committed UC | Do not reject solely because an entity was deleted; other validations still apply |
| DEL-C15 | Isolated-member removal and control-only data loss affect the same UC | Combine trimming/degradation coherently, not competing independent outcomes |
| DEL-C16 | Manual create request follows a graph deletion | Do not run automatic reconstruction; commit still checks untouched committed owners |

Evidence: [ordinary impact/gate tests](../../../packages/core/tests/unit/application/usecase-designer/use-case-creator/phases/topology-change-analysis/topology-change-analysis.phase.spec.ts)
and [shared-owner regressions](../../../packages/core/tests/unit/application/usecase-designer/use-case-creator/engine/deletion-ec-regression-chain.spec.ts).
The missing-internal-link survivor rule is also explicit in the current
[deletion gate](../../../packages/core/src/application/usecase-designer/use-case-creator/phases/topology-change-analysis/topology-gate-validator.ts);
the inspected phase suite's direct missing-scope fixture covers an omitted SG,
not every missing-link variation.

### MDF normalization and transparent identity

**FR-MDF-01 — Pass-through without implicit inclusion.** A qualifying MDF contributes
one empty SGKV choice. It neither changes the GKV nor multiplies assignments due
to repeated empty alternatives. It must still be an explicitly scoped member to
participate in live routing. Non-empty requested MDF values are rejected.

**Expansion eligibility.** A deleted direct data pair can become a transparent
identity-preserving chain only with one unambiguous complete directed MDF-only
replacement in scope, compatible NORMAL/EC semantics, no surviving direct support
that instead invokes ordinary rules, and no independent unresolved impact on
that UC. Two complete replacement chains are ambiguous. An unrelated dead-end or
cyclic branch does not automatically invalidate a sole eligible complete chain.

**Collapse eligibility.** Removing committed MDF interiors can become a direct
replacement only with a uniquely supported committed directed data chain,
matching newly added forward direct data, no reverse/direct data bypass ambiguity
or surviving chain support, and compatible resulting type. Parallel same-direction
physical links can express one normalized pair. Additional control support at
the direct endpoints does not by itself disqualify collapse; it cannot supply
the required physical chain evidence either.

**Atomicity and identity.** An eligible rewrite preserves UC identity, GKV,
alias/category and unrelated topology, adds/removes exactly the needed chain
membership/pairs and retains normal/EC meaning. Combined rewrites for one UC must
all be valid/non-conflicting; do not apply only the eligible subset of a partially
invalid UC rewrite. Eligible MDF-only maintenance does not require affected-UC
acknowledgment, but its new scope/links still need declaration.

**Manual precedence.** Valid manual UPDATE topology already representing the
replacement suppresses duplicate automatic maintenance. It does not exempt
ordinary impacts or stale manual references. Newly created pending UCs are not
silently treated as committed normalization targets. These automatic rewrites
run in automatic reconciliation; manual creation does not run that analysis.

| Case | Given / when | Required outcome |
| --- | --- | --- |
| MDF-C01 | Normal `A -> B` becomes one eligible `A -> M -> B` normal chain | Same UC updated; same GKV/metadata; explicit chain topology, not delete/create |
| MDF-C02 | EC direct pair becomes an eligible all-EC MDF chain | Preserve EC type and count the physical chain as one logical crossing |
| MDF-C03 | Deleted MDF chain is replaced by a matching forward direct link | Collapse members/pairs into the direct pair while preserving identity/type |
| MDF-C04 | Replacement is reverse, mixed NORMAL/EC, out of scope, or has non-MDF interiors | No transparent exception; use ordinary handling or the relevant input error |
| MDF-C05 | Two complete eligible replacement chains compete | No arbitrary transparent choice; ordinary reconciliation/choice rules apply |
| MDF-C06 | One eligible complete chain plus an unrelated dead-end/cyclic branch | Do not reject the sole complete chain merely due to that unrelated branch |
| MDF-C07 | One UC has several rewrites and one is invalid/conflicts with another | No partial transparent UC update; ordinary handling for that UC |
| MDF-C08 | Active valid manual UPDATE already owns the normalized result | Preserve manual authority; do not add a competing automatic rewrite |
| MDF-C09 | Newly staged manual UC still depends on a superseded direct link/pair | Detect stale dependency/topology; do not silently normalize it as a committed UC |

Evidence: [expansion](../../../packages/core/tests/unit/application/usecase-designer/use-case-creator/phases/topology-change-analysis/mdf-expansion-analyzer.spec.ts),
[collapse](../../../packages/core/tests/unit/application/usecase-designer/use-case-creator/phases/topology-change-analysis/mdf-collapse-analyzer.spec.ts),
[normalization](../../../packages/core/tests/unit/application/usecase-designer/use-case-creator/phases/topology-change-analysis/mdf-collapse-normalization.phase.spec.ts),
and [manual precedence](../../../packages/core/tests/unit/application/usecase-designer/use-case-creator/phases/topology-change-analysis/manual-mdf-precedence.service.spec.ts)
tests. Full routing remains subject to the EC/MDF pre-validation gap below even
when a standalone normalization analyzer recognizes a valid rewrite.

### Type, ownership and lifecycle edge cases

- **Interior extension:** retain identity only for same GKV, same start/end sets,
  strict membership superset and empty contribution from every new interior SG.
  Different endpoints, removed members, non-empty new contributions or several
  distinct non-exact alternatives do not justify silent extension.
- **Type is not provenance:** an explicit user choice may create an EC UC as a
  MANUAL edit. Bridge intent is EC; normal automatic candidates derive type from
  data relationships, not augmented control pairs. Manual control participation
  or isolated members yield ISLAND unless EC takes precedence. Their intentional
  asymmetry and zero-pair classification need the documented product review.
- **Island recovery by data:** reverse a control-held stored pair only when forward
  data is absent and reverse data plus control support is present. Promote to
  LINKED only when every required relationship has direct or scoped MDF-only
  directed support; partial coverage yields no partial promotion.
- **GKV ownership:** duplicate generated topologies collapse; one GKV choice covers
  all distinct competitors. Selecting replaces the existing topology while retaining
  its owner ID, GKV, alias and categories; it creates a fresh owner only when none
  exists. Obsolete memberships/directed pairs are removed, shared ones retained,
  and selected missing relationships added. Type, references and SGKV assignments
  come from the selected topology. Merge-all
  preserves an existing owner when present and does not invent links between
  disjoint alternatives. KEEP_EXISTING is available only with an existing owner
  and creates no new UC or topology change. It records a session-scoped
  MANUAL/STAGED root UPDATE confirmation, retaining identity, GKV, members, pairs,
  type, alias and categories. It references only the existing topology and copies
  no rejected candidate SGKV assignments. The confirmation survives rerouting and
  failed commit; successful staged application or discard removes it. Rejected
  graph components remain available, with coverage checked across all effective
  usecases (data links need their directed pair). Dependency, stale-choice, orphan
  and commit validation still apply. This supersedes historical FR-DUP-04's
  "no edit-action" wording; no post-commit confirmation is required. Legacy
  committed duplicates are not magically cleaned up.
  Keep does not block legitimate promotion of that same usecase. Automatic
  type-only updates are separate AUTO_ROUTING field actions and must not overwrite
  the MANUAL confirmation. A promotion may appear as a routing UPDATE and is
  applied at commit only if staged. Normal commit-time direction/type corrections
  remain enabled and reuse the manual root rather than a conflicting empty marker.
- **Manual authority:** one valid same-GKV manual override suppresses automatic
  candidates; multiple overrides fail. Manual same-GKV/different-topology creation
  is blocking, not an automatic replace. Missing references invalidate a saved
  choice even if another generated topology now appears possible.
- **Repeated routing:** accepted manual edits survive rerouting; all current-session
  automatic actions, even staged ones, are replaced. Regenerated IDs need not be
  stable. A failed invocation restores prior pending state through rollback.
  Existing-owner maintenance uses effective manual topology rather than obsolete
  committed membership/pairs. Ordinary committed deletion impacts still require
  the owner selection prescribed by FR-DEL-02.

| Case | Given / when | Required outcome |
| --- | --- | --- |
| LIFE-C01 | KV-only change on supported committed topology | Preserve its existing GKV/identity; consider new-GKV candidates instead of overwriting |
| LIFE-C02 | Same-GKV path adds only empty-contribution interior SGs and preserves all old members/endpoints | One identity-preserving extension when unambiguous |
| LIFE-C03 | Two different same-GKV extensions are available | One grouped choice, not a discovery-order winner |
| LIFE-C04 | Manual topology contains disconnected pairs and isolated active members | One declared member union per valid combination; no invented connecting pairs |
| LIFE-C05 | A normal automatic fragment is a singleton with values | Orphan/has-KVs feedback rather than ordinary singleton leaf creation |
| LIFE-C06 | Island has reverse data but no control support | Do not silently reinterpret stored direction solely from the reverse edge |
| LIFE-C07 | One island pair is reconnected but another required pair remains unsupported | No partial LINKED promotion |
| LIFE-C08 | Reroute after staging an automatic proposal and making a valid manual choice | Replace automatic proposals; preserve the manual choice, without promising stable automatic IDs |

Evidence: [classification](../../../packages/core/tests/unit/application/usecase-designer/use-case-creator/phases/classification/classification.phase.spec.ts),
[island transition](../../../packages/core/tests/unit/application/usecase-designer/use-case-creator/phases/island-transition/island-transition.phase.spec.ts),
[manual routing](../../../packages/core/tests/unit/application/usecase-designer/use-case-creator/engine/manual-routing-chain.spec.ts),
and [handler](../../../packages/core/tests/unit/application/usecase-designer/use-case-creator/create-usecases/create-usecases.handler.spec.ts)
tests. Exact computed type rules remain in [type semantics](../design/routing.md#type-semantics).

### Commit and response acceptance boundaries

| Case | Given / when | Required outcome |
| --- | --- | --- |
| COMMIT-C01 | Delete the only support of an untouched committed UC, without rerouting | Block commit for stale committed impact even if overlay rows already disappeared |
| COMMIT-C02 | Another sufficient supporting link survives, or a valid staged UC update/delete resolves the impact | Do not block solely because a link was deleted |
| COMMIT-C03 | A repair exists only as an UNSTAGED proposal | Ignore that repair when deciding whether accepted work is valid |
| COMMIT-C04 | Accepted edits introduce an orphan | Block; unrelated pre-existing orphans alone do not block a separate valid commit |
| COMMIT-C05 | A staged manual UC references a deleted SG/link | Block with broken-dependency feedback and the offered stale-edit removal fix |
| COMMIT-C06 | Two accepted assignments need the same exact SGKV set | Reuse an existing set or create one needed set atomically; subset/superset is not an exact match |
| COMMIT-C07 | Commit/response-details read fails | No partial accepted changes; retain pending work appropriately through rollback |
| COMMIT-C08 | A newly staged/updated UC has no forward data, but control alone supports its stored pair and no reverse data contradicts it | Current pair validation accepts that support even for LINKED type; stricter type-coherence intent remains unresolved |
| COMMIT-C09 | A staged ISLAND UC has a reversed data-supported pair not already stored in reverse | Correct that pair before validation; recompute type as part of that correction, without requiring routing's control-held reversal condition |
| RESPONSE-C01 | CREATE, UPDATE or DELETE is returned | Authoritative root change metadata and committed-before/latest-session-after snapshots, with correct null boundaries |

Commit validates the staged result independently of whether routing was invoked.
Materialization does not garbage-collect existing SGKVs; explicit entity deletion
is a separate concern. The complete current acceptance checks are documented in
[commit design](../design/commit.md), with executable
[commit tests](../../../packages/core/tests/unit/application/edit-session/apply-changes/)
and [commit-safety E2E](../../../packages/api/tests/e2e/edit-session/commit-safety.e2e-spec.ts).
Current commit pair support requires forward data, or control alone when no data
direction contradicts it. Island correction applies to staged created/updated
ISLAND UCs, and type recomputation is tied to a pair correction—not a universal
type-only normalization pass. The older requirement to reject every newly staged
LINKED control-only pair conflicts with the current explicit acceptance test;
confirm intended coherence rather than silently reinstating that rule.

### Known-gap EC acceptance cases

These requirements are **not claims of implemented success**:

| Case | Required behavior | Current limitation |
| --- | --- | --- |
| EC-G01 | A valid committed MDF EC chain must not be miscounted merely because its MDF interior is outside this request's live scope | File-wide pre-validation lacks all required out-of-scope MDF identity |
| EC-G02 | Deleted MDF chain plus eligible restored direct EC connection must retain valid logical cardinality | Deleted physical EC evidence can be checked without deleted MDF identity |
| EC-G03 | Adding an in-scope EC connection between already-selected unchanged domains must make that connection eligible for the next automatic routing evaluation | EC-only edits do not provide the NORMAL-link seed trigger; with no other seed/reconstruction cause the region can be skipped |
| EC-G04 | Newly created manual EC topology must satisfy the one-logical-crossing-per-UC constraint too | Pre-validation checks the already-effective catalog; manual candidate generation and commit pair checks do not add an equivalent cardinality check for the new candidate |

EC-G03 does not mean every EC addition fails: other scope/KV/topology changes can
provide seeds, and candidate roles still obey non-empty GKV, ownership and legacy
rules. These cases need explicit end-to-end regression/acceptance work; see the
[gap register](../design/architecture.md#implementation-gaps-and-open-questions).

## Constraints and acceptance verification

- Preserve one-file/session isolation and atomic failure; no long-lived implicit
  in-memory graph context between HTTP requests.
- Keep explicit scope bounded, cycle handling finite and same-GKV decisions
  deterministic for unchanged semantic input. Determinism does not imply stable
  generated database IDs or unconditional idempotent replay of pending actions.
- Errors/warnings must identify the affected entities and actionable problem;
  available fix options must be revalidated rather than trusting stale selections.
- **Unverified performance target:** under 100 ms for up to 30 SGs and 50
  intra-usecase links. No current benchmark evidence establishes that guarantee.
  Retain it as a target requiring measurement/reassessment, not
  as delivered behavior or a reason to weaken correctness checks.

## Pending functionality

### Structural replacement of an existing usecase

The dedicated Update Use-Case Structure operation is **not implemented**.
Unlike creation or alias editing, it must replace one target's GKV, membership,
and pairs while preserving identity:

- Select non-empty unique SG membership and exactly one SGKV case per SG.
  The combined GKV must be non-empty and compatible.
- Select the complete desired data-link set, possibly empty; endpoints must be
  selected members. Derive directed pairs and deduplicate them. Disconnected
  structures and isolated members are valid. Do not accept/discover control links.
- Validate the target/components against the same file's effective state; reject
  a GKV already owned by another effective usecase with HTTP 409.
- Replace atomically as a manual edit, recompute type, and retain component
  dependencies/SGKV content for commit validation.
- Require DESIGNER/DIFF_MERGE and return the effective updated usecase with
  change/group metadata. The [extension boundary](../design/architecture.md#structural-update-extension-boundary)
  preserves the planned API contract without presenting it as available.

### Other incomplete requirements

- **FR-DEL-05 — Explicit recovery (Pending):** let the user retain a deletion-marked usecase as ISLAND
  after trimming deleted/unreachable members and pairs. Automatic transitions
  are not this choice; its public interaction remains unresolved.
- **Stage-time orphan review:** report components orphaned by rejecting automatic
  proposals and support a delete-or-continue decision. Stage/unstage only changes
  status; commit safety is implemented separately.
- **Download-time SGKV cleanup:** eliminating unreferenced SGKV sets during
  download is not implemented. Decide whether cleanup changes stored data or
  export output before implementation; commit does not already perform it.

Known bugs, adjacent API stubs, and verification limits are recorded in
[implementation gaps](../design/architecture.md#implementation-gaps-and-open-questions).

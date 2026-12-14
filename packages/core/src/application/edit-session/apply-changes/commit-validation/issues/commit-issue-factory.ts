/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {IssueFact} from '../../../../../domain/issues/issue-fact.js';
import {ISSUE_CODE} from '../../../../../shared/issues/operational-codes.js';
import {IssueSeverity} from '../../../../../shared/issues/severity.js';
import type {ActiveManualUsecaseEdit} from '../../../../ports/persistence/repositories/usecase/usecase.repository.js';
import type {SubgraphPair} from '../../../../ports/persistence/repositories/shared/links-for-pair.js';
import type {ManualUsecaseDependencyMissing} from '../../../../usecase-designer/use-case-creator/issues/routing-issue-factory.js';
import {
  controlLinkRef,
  controlLinkSet,
  dataLinkRef,
  dataLinkSet,
  subgraphRef,
  subgraphSet,
  subsystemRef,
  usecaseRef,
} from '../../../../issues/entity-refs.js';

/** Staged deletions that break a committed use case. */
export interface UsecaseBreakingDeletions {
  readonly subgraphSystemIds: readonly number[];
  readonly dataLinkSystemIds: readonly number[];
  readonly controlLinkSystemIds: readonly number[];
}

function pairRefs(pair: SubgraphPair) {
  return {
    source: subgraphRef(pair.sourceSubgraphSystemId),
    destination: subgraphRef(pair.destSubgraphSystemId),
  };
}

/**
 * Issue facts of the commit-time routing safety checks (FR-COMMIT-01). All
 * are errors: any of them blocks the commit. The SGKV checks reuse
 * `RoutingIssueFactory.sgkvValuesNotFound` and `sgkvMalformed`.
 */
export const CommitIssueFactory = {
  /**
   * Check (b1). A staged new or updated use case lists subgraphs that will not
   * exist after the commit, for example because they are deleted in the same
   * session. Related: the missing subgraphs. The use case's pairs are not
   * checked further.
   */
  usecaseSubgraphMissing(
    usecaseSystemId: number,
    subgraphSystemIds: Iterable<number>,
  ): IssueFact<typeof ISSUE_CODE.COMMIT_UC_SUBGRAPH_MISSING> {
    return {
      code: ISSUE_CODE.COMMIT_UC_SUBGRAPH_MISSING,
      severity: IssueSeverity.Error,
      impactedEntity: usecaseRef(usecaseSystemId),
      relatedEntities: {subgraphs: subgraphSet(subgraphSystemIds)},
    };
  },

  /**
   * Check (b1). A pair of a staged new or updated use case is not backed by a
   * link after the commit. A data link decides the direction: the pair needs
   * a data link source → destination. A control link backs the pair only when
   * no data link joins the two subgraphs, so a data link destination → source
   * makes the pair unsupported even with a control link. Related: the pair's
   * source and destination subgraphs.
   */
  usecasePairUnsupported(
    usecaseSystemId: number,
    pair: SubgraphPair,
  ): IssueFact<typeof ISSUE_CODE.COMMIT_UC_PAIR_UNSUPPORTED> {
    return {
      code: ISSUE_CODE.COMMIT_UC_PAIR_UNSUPPORTED,
      severity: IssueSeverity.Error,
      impactedEntity: usecaseRef(usecaseSystemId),
      relatedEntities: pairRefs(pair),
    };
  },

  /**
   * Check (b2). A committed use case that this commit neither deletes nor
   * updates is broken by the staged changes: one of its subgraphs is deleted,
   * a pair is no longer backed by a link (same rule as
   * `usecasePairUnsupported`), or a LINKED pair loses its source →
   * destination data link. Related: the deleted subgraphs and links that
   * broke it; empty when the cause is an update or an added link.
   */
  routingRequired(
    usecaseSystemId: number,
    deletions: UsecaseBreakingDeletions,
  ): IssueFact<typeof ISSUE_CODE.COMMIT_ROUTING_REQUIRED> {
    return {
      code: ISSUE_CODE.COMMIT_ROUTING_REQUIRED,
      severity: IssueSeverity.Error,
      impactedEntity: usecaseRef(usecaseSystemId),
      relatedEntities: {
        subgraphs: subgraphSet(deletions.subgraphSystemIds),
        dataLinks: dataLinkSet(deletions.dataLinkSystemIds),
        controlLinks: controlLinkSet(deletions.controlLinkSystemIds),
      },
    };
  },

  /**
   * Check (c). After the commit the subgraph is in no use case. Only orphans
   * that this commit introduces are reported; one that was already an orphan
   * before does not block.
   */
  orphanSubgraph(
    systemId: number,
  ): IssueFact<typeof ISSUE_CODE.COMMIT_ORPHAN_SUBGRAPH> {
    return {
      code: ISSUE_CODE.COMMIT_ORPHAN_SUBGRAPH,
      severity: IssueSeverity.Error,
      impactedEntity: subgraphRef(systemId),
    };
  },

  /**
   * Check (c). After the commit the subsystem holds no modules, directly or
   * in its child subsystems. Only newly introduced orphans are reported.
   */
  orphanSubsystem(
    systemId: number,
  ): IssueFact<typeof ISSUE_CODE.COMMIT_ORPHAN_SUBSYSTEM> {
    return {
      code: ISSUE_CODE.COMMIT_ORPHAN_SUBSYSTEM,
      severity: IssueSeverity.Error,
      impactedEntity: subsystemRef(systemId),
    };
  },

  /**
   * Check (c). After the commit no use case covers the data link: for a
   * Normal or Ec link, no use case has its directed subgraph pair; for an
   * inter-usecase link, one of its subgraphs is in no use case. A deleted
   * link is not reported. Only newly introduced orphans are reported.
   */
  orphanDataLink(
    systemId: number,
  ): IssueFact<typeof ISSUE_CODE.COMMIT_ORPHAN_DATA_LINK> {
    return {
      code: ISSUE_CODE.COMMIT_ORPHAN_DATA_LINK,
      severity: IssueSeverity.Error,
      impactedEntity: dataLinkRef(systemId),
    };
  },

  /**
   * Check (c). Same as `orphanDataLink`, for a control link. A Normal
   * control link is covered by its subgraph pair in either direction.
   */
  orphanControlLink(
    systemId: number,
  ): IssueFact<typeof ISSUE_CODE.COMMIT_ORPHAN_CONTROL_LINK> {
    return {
      code: ISSUE_CODE.COMMIT_ORPHAN_CONTROL_LINK,
      severity: IssueSeverity.Error,
      impactedEntity: controlLinkRef(systemId),
    };
  },

  /**
   * Check (d). A staged MANUAL use case edit was built from subgraphs or links
   * that will not exist after the commit. Related: the missing subgraphs and
   * links. `impactedEntity` is absent when the edited use case itself no
   * longer exists. The fix option deletes the stale edit
   * (`DeleteStaleManualUsecaseEditCommand`), after which routing can be run
   * again.
   */
  manualUsecaseDependenciesBroken(
    edit: ActiveManualUsecaseEdit,
    missing: ManualUsecaseDependencyMissing,
  ): IssueFact<typeof ISSUE_CODE.COMMIT_MANUAL_UC_BROKEN_DEPS> {
    return {
      code: ISSUE_CODE.COMMIT_MANUAL_UC_BROKEN_DEPS,
      severity: IssueSeverity.Error,
      ...(edit.usecase === null
        ? {}
        : {impactedEntity: usecaseRef(edit.usecase.systemId)}),
      relatedEntities: {
        subgraphs: subgraphSet(missing.subgraphSystemIds),
        dataLinks: dataLinkSet(missing.dataLinkSystemIds),
        controlLinks: controlLinkSet(missing.controlLinkSystemIds),
      },
      fixOptions: [
        {
          id: `delete-stale-manual-usecase-edit-${edit.changeId}`,
          kind: 'DELETE_STALE_EDIT',
          commandType: 'DeleteStaleManualUsecaseEditCommand',
          commandPayload: {changeIds: [edit.changeId]},
          requiredClientInputs: [],
        },
      ],
    };
  },
};

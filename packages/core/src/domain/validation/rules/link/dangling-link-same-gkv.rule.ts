/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {
  IssueSeverity,
  deriveCategoryFromSeverity,
} from '../../../../shared/issues/index.js';
import {ISSUE_CODE} from '../../../../shared/issues/operational-codes.js';
import {ENTITY_TYPE} from '../../../../shared/entity-type.js';
import type {EntityRef} from '../../../identity/entity-identity.js';
import type {IssueFact} from '../../../issues/issue-fact.js';
import {CONTROL_LINK_TYPE} from '../../../entities/usecase-data/links/control-link-type.js';
import {DATA_LINK_TYPE} from '../../../entities/usecase-data/links/data-link-type.js';
import type {UseCase} from '../../../entities/usecase-data/usecase/usecase.js';
import type {ValidationRule} from '../../validation-rule.js';
import {VALIDATION_RULE_GROUP} from '../../validation-rule.js';
import type {FileValidationContext} from '../../validation-context.js';

type DanglingLinkFact = IssueFact<typeof ISSUE_CODE.LINK_DANGLING_SAME_USECASE>;

/** One data or control link, reduced to what this rule reads. */
interface LinkToCheck {
  /** Reference to the link; becomes the fact's `impactedEntity`. */
  readonly ref:
    | EntityRef<typeof ENTITY_TYPE.DataLink>
    | EntityRef<typeof ENTITY_TYPE.ControlLink>;
  /** True when the link's `linkType` is `INTER_USECASE`. */
  readonly isDangling: boolean;
  /** Subgraph of the link's source (data) or peer A (control) end. */
  readonly sourceSubgraphSystemId: number;
  /** Subgraph of the link's destination (data) or peer B (control) end. */
  readonly destSubgraphSystemId: number;
}

/**
 * ARC-LINK-008 — Dangling Link Whose Two Subgraphs Are in the Same Use Case
 *
 * A dangling link (`linkType === INTER_USECASE`, data or control) whose two
 * subgraphs are both in one use case belongs to that use case and should be
 * an SG-pair link. The create handlers already reject such a
 * link; this rule catches files that contain one, and later use case edits.
 *
 * Returns issue facts. The link and the use cases are in the
 * DB, so their names are read when the facts are rendered. No fix option
 * yet: the convert-to-SG-pair command is not yet designed.
 *
 * Groups: SAVE_FILE
 */
export class DanglingLinkSameGkvRule implements ValidationRule<FileValidationContext> {
  readonly code = ISSUE_CODE.LINK_DANGLING_SAME_USECASE;
  readonly defaultSeverity = IssueSeverity.Error;
  readonly groups = [VALIDATION_RULE_GROUP.SaveFile];
  readonly requiredEntityTypes = [
    ENTITY_TYPE.DataLink,
    ENTITY_TYPE.ControlLink,
    ENTITY_TYPE.UseCase,
  ] as const;

  validate(context: FileValidationContext): DanglingLinkFact[] {
    const usecasesBySubgraph = mapUsecasesBySubgraph(context.usecases);
    const links: LinkToCheck[] = [
      ...context.dataLinks.map(
        (link): LinkToCheck => ({
          ref: {entityType: ENTITY_TYPE.DataLink, systemId: link.systemId},
          isDangling: link.linkType === DATA_LINK_TYPE.InterUsecase,
          sourceSubgraphSystemId: link.sourceSubgraphSystemId,
          destSubgraphSystemId: link.destSubgraphSystemId,
        }),
      ),
      ...context.controlLinks.map(
        (link): LinkToCheck => ({
          ref: {entityType: ENTITY_TYPE.ControlLink, systemId: link.systemId},
          isDangling: link.linkType === CONTROL_LINK_TYPE.InterUsecase,
          sourceSubgraphSystemId: link.sourceSubgraphSystemId,
          destSubgraphSystemId: link.destSubgraphSystemId,
        }),
      ),
    ];

    const facts: DanglingLinkFact[] = [];
    for (const link of links) {
      if (!link.isDangling) continue;
      const shared = sharedUsecases(
        usecasesBySubgraph,
        link.sourceSubgraphSystemId,
        link.destSubgraphSystemId,
      );
      if (shared.length === 0) continue;

      facts.push({
        code: this.code,
        severity: this.defaultSeverity,
        category: deriveCategoryFromSeverity(this.defaultSeverity),
        impactedEntity: link.ref,
        impactedUsecases: shared,
        relatedEntities: {sharedUsecases: shared},
      });
    }
    return facts;
  }
}

/** subgraph systemId → systemIds of the use cases that contain it, in context order. */
function mapUsecasesBySubgraph(
  usecases: ReadonlyArray<UseCase>,
): Map<number, Set<number>> {
  const bySubgraph = new Map<number, Set<number>>();
  for (const uc of usecases) {
    for (const sgId of uc.subgraphSystemIds) {
      const ucIds = bySubgraph.get(sgId) ?? new Set<number>();
      ucIds.add(uc.systemId);
      bySubgraph.set(sgId, ucIds);
    }
  }
  return bySubgraph;
}

/** The use cases that contain both subgraphs, as references. */
function sharedUsecases(
  usecasesBySubgraph: ReadonlyMap<number, ReadonlySet<number>>,
  sourceSubgraphSystemId: number,
  destSubgraphSystemId: number,
): EntityRef<typeof ENTITY_TYPE.UseCase>[] {
  const sourceUcs = usecasesBySubgraph.get(sourceSubgraphSystemId);
  const destUcs = usecasesBySubgraph.get(destSubgraphSystemId);
  if (!sourceUcs || !destUcs) return [];
  return [...sourceUcs]
    .filter(ucId => destUcs.has(ucId))
    .map(systemId => ({entityType: ENTITY_TYPE.UseCase, systemId}));
}

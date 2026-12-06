/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {IssueSeverity} from '../../shared/issues/index.js';
import type {EntityType} from '../../shared/entity-type.js';
import type {IssueFact} from '../issues/issue-fact.js';
import type {
  BaseValidationContext,
  FileValidationContext,
} from './validation-context.js';

/**
 * Validation rule groups — define which set of rules runs in each context.
 *
 * Rules declare which groups they belong to via `readonly groups`.
 * The engine filters rules by group at runtime.
 *
 * Group descriptions:
 *   FULL        — All rules; comprehensive check (file open, on-demand validate)
 *   UPLOAD_FILE — Rules specific to file upload/open
 *   SAVE_FILE   — Rules specific to file save
 *   MULTI_DSP   — Rules for multi-DSP configurations
 */
export const VALIDATION_RULE_GROUP = {
  UploadFile: 'UPLOAD_FILE',
  SaveFile: 'SAVE_FILE',
} as const;
export type ValidationRuleGroup =
  (typeof VALIDATION_RULE_GROUP)[keyof typeof VALIDATION_RULE_GROUP];

/**
 * Interface for a validation rule.
 *
 * Rules are typed to a specific context profile (TContext) — the subset of
 * FileValidationContext they actually need. TypeScript enforces at compile time
 * that the rule only accesses fields declared in its profile.
 *
 * The engine always passes FileValidationContext (which extends all profiles),
 * so any profile-typed rule is safely callable by the engine.
 *
 * A rule returns issue facts and never writes text (design §5.8): each
 * fact's `severity` is the rule's `defaultSeverity`, and its `category`
 * comes from `deriveCategoryFromSeverity()`. Whoever calls the rule renders
 * the facts. A command handler that calls a rule directly renders with
 * `IssueRenderer.forUnitOfWork(uow)` before it throws (design §2, Case 1).
 *
 * @example
 * // Rule typed to LinkValidationContext — can only access link-related fields
 * class DuplicateDataLinkRule implements ValidationRule<LinkValidationContext> {
 *   validate(context: LinkValidationContext): IssueFact[] { ... }
 * }
 */
export interface ValidationRule<
  TContext extends BaseValidationContext = FileValidationContext,
> {
  readonly code: string; // Matches the issue code this rule produces
  readonly defaultSeverity: IssueSeverity;
  readonly groups: ValidationRuleGroup[]; // Which groups this rule participates in
  /**
   * Entity types this rule needs to validate.
   * Used by ValidationContextBuilder.fromDb() to load only the required DB tables,
   * avoiding unnecessary queries when running a subset of rules (e.g., COMMIT group).
   *
   * The context builder maps each entity type to its DB query and derived index maps:
   *   SpfModule           → modules + modulesBySystemId + modulesBySubgraphSystemId
   *   DataLink            → dataLinks
   *   ControlLink         → controlLinks
   *   UseCase             → usecases + usecasesByModuleSystemId
   *   Subgraph            → subgraphs + subgraphsBySystemId
   *   SpfModuleDefinition → definitions
   */
  readonly requiredEntityTypes: ReadonlyArray<EntityType>;
  validate(context: TContext): IssueFact[];
}

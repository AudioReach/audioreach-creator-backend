/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {QueryHandler} from '../../orchestration/cqrs/queries/query-handler.js';
import type {
  ValidateFileQuery,
  ValidateFileResult,
} from './validate-file.query.js';
import type {QueryServices} from '../../ports/persistence/query-services/query-services.js';
import {Result} from '../../shared/result/result.js';
import {ValidationEngine} from '../validation-engine.js';
import {ValidationContextBuilder} from '../validation-context-builder.js';
import {ValidationOrchestrator} from '../validation-orchestrator.js';
import {ZeroCkvMixRule} from '../../../domain/validation/rules/module/zero-ckv-mix.rule.js';
import {CkvParamsCommonRule} from '../../../domain/validation/rules/module/ckv-params-common.rule.js';
import {ContainerPropertyParseRule} from '../../../domain/validation/rules/container/container-property-parse.rule.js';
import {containerPayloadParses} from '../container-payload-parses.js';
import {MissingContainerPropertyRule} from '../../../domain/validation/rules/container/missing-container-property.rule.js';
import {VALIDATION_RULE_GROUP} from '../../../domain/validation/validation-rule.js';
import {IssueRenderer} from '../../issues/issue-renderer.js';
import type {Issue} from '../../issues/issue.js';
import type {ValidationIssue} from '../../../domain/validation/issue.js';
import {ValidationReport} from '../../../domain/validation/validation-report.js';

/**
 * Handles ValidateFileQuery.
 *
 * Constructs the ValidationEngine, ValidationContextBuilder, and
 * ValidationOrchestrator internally — consistent with how other query
 * handlers use queryServices directly rather than receiving pre-built
 * collaborators via constructor injection.
 *
 * Renders the rule facts with IssueRenderer.forQueryServices, and builds
 * the ValidationReport from the rendered issues and the stored upload
 * issues (design §3.2 steps 5–6).
 */
export class ValidateFileQueryHandler implements QueryHandler<
  ValidateFileQuery,
  Promise<Result<ValidateFileResult>>
> {
  constructor(private readonly queryServices: QueryServices) {}

  async handle(query: ValidateFileQuery): Promise<Result<ValidateFileResult>> {
    const fileId =
      await this.queryServices.projectQueryService.getFileIdByProjectId(
        query.projectId,
      );
    const group = query.group ?? VALIDATION_RULE_GROUP.SaveFile;

    const engine = new ValidationEngine([
      new ZeroCkvMixRule(),
      new CkvParamsCommonRule(),
      new ContainerPropertyParseRule(containerPayloadParses),
      new MissingContainerPropertyRule(),
    ]);
    const contextBuilder = new ValidationContextBuilder(
      this.queryServices.validationQueryService,
    );
    const orchestrator = new ValidationOrchestrator(engine, contextBuilder);
    const run = await orchestrator.validate(fileId, group);

    // Design §3.2 step 5: render the rule facts, reading names from the DB.
    const ruleIssues = await IssueRenderer.forQueryServices(
      this.queryServices,
      fileId,
    ).render(run.facts);
    // Step 6: add the stored upload issues, which already have text.
    const report = new ValidationReport<Issue | ValidationIssue>([
      ...ruleIssues,
      ...run.storedIssues,
    ]);

    return Result.ok(
      {
        fileSystemId: String(fileId),
        runAt: new Date().toISOString(),
        group,
        blockedSave: report.blockedSave,
        summary: report.summary,
      },
      report.issues,
    );
  }
}

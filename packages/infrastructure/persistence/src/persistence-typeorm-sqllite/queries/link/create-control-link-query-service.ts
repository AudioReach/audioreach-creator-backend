/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {EntityManager} from 'typeorm';
import {DbControlLinkQueryService} from './db-control-link-query-service.js';
import {EditActionsQueryService} from '../edit-session/edit-actions-query-service.js';
import {IntentFetcher} from '../../fetchers/intent-fetcher.js';
import {LinkOverlayFetcher} from '../../fetchers/link-overlay-fetcher.js';
import {UseCaseCategoryFetcher} from '../../fetchers/usecase-category-fetcher.js';
import {UsecaseGkvValuesFetcher} from '../../fetchers/usecase-gkv-values-fetcher.js';
import {UsecaseOverlayFetcher} from '../../fetchers/usecase-overlay-fetcher.js';
import {SpfModuleOverlayFetcher} from '../../fetchers/spf-module-overlay-fetcher.js';

/**
 * Builds a DbControlLinkQueryService with all its dependencies on one
 * EntityManager. The shared query services pass the DataSource manager;
 * TypeOrmControlLinkRepository passes the unit-of-work manager, so commands
 * see their own uncommitted writes.
 */
export function createControlLinkQueryService(
  manager: EntityManager,
): DbControlLinkQueryService {
  const editActions = new EditActionsQueryService(manager);
  return new DbControlLinkQueryService(
    manager,
    editActions,
    new UsecaseOverlayFetcher(
      manager,
      editActions,
      new UseCaseCategoryFetcher(manager, editActions),
      new UsecaseGkvValuesFetcher(manager, editActions),
    ),
    new LinkOverlayFetcher(manager, editActions),
    // Required to resolve the queried SG for dangling control links because
    // control-link peer ordering cannot be mapped to source/destination.
    new SpfModuleOverlayFetcher(manager, editActions),
    new IntentFetcher(manager, editActions),
  );
}

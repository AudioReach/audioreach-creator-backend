/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */
import {
  UseCase,
  type KeyVectorInput,
  type SubgraphPair,
} from '../../../../../domain/entities/usecase-data/usecase/usecase.js';
import type {DataLink} from '../../../../../domain/entities/usecase-data/links/data-link.js';
import {computeUsecaseType} from '../../../../usecase-designer/use-case-creator/shared/usecase-type-classifier.js';
import type {UsecaseEntry} from '../../../shared/acdb-chunks/usecase-data-chunk.js';
import type {GkvAliasChunk} from '../../../shared/acdb-chunks/gkv-alias-chunk.js';
import type {ForeignKeyMapper} from '../foreign-key-mapper.js';
import type {Logger} from '../../../../../shared/types/logger.interface.js';
import type {IdGenerationPort} from '../../../../ports/id-generation/id-generation.port.js';
import type {UiMetadata} from '../../../shared/awsp-serializers/v1/ui-metadata/index.js';
import {parseKeyValueString} from '../../../shared/awsp-serializers/v1/ui-metadata/index.js';
import {asNaturalId} from '../../../../../shared/types/branded-ids.js';

export class UsecaseBuilder {
  constructor(
    private readonly idGenerator: IdGenerationPort,
    private readonly foreignKeyMapper: ForeignKeyMapper,
    private readonly logger?: Logger,
  ) {}

  async buildUsecases(
    usecaseEntries: UsecaseEntry[],
    fileSystemId: number,
    dataLinks: readonly DataLink[],
    gkvAliasChunk?: GkvAliasChunk,
    uiMetadata?: UiMetadata,
  ): Promise<UseCase[]> {
    if (!usecaseEntries || usecaseEntries.length === 0) {
      return [];
    }

    const usecases: UseCase[] = [];
    let successCount = 0;

    // Pre-resolve each ui-metadata usecase keyValue into a sorted set of valueSystemIds.
    // The UI metadata type is ignored: import derives the type from the data links.
    const resolvedUiUsecases: {
      orderedKeys?: Array<{naturalId: number}>;
      reviewedAt?: string;
      categoryName?: string;
      valueSystemIdSet: string;
    }[] = [];
    for (const uiUc of uiMetadata?.usecases ?? []) {
      const pairs = parseKeyValueString(uiUc.keyValue);
      const ids = pairs
        .map(({keyId, valueId}) =>
          this.foreignKeyMapper?.getValueSystemId(
            asNaturalId(keyId),
            asNaturalId(valueId),
          ),
        )
        .filter(naturalId => naturalId !== undefined)
        .map(naturalId => naturalId as number)
        .sort((a, b) => a - b);
      if (ids.length > 0) {
        resolvedUiUsecases.push({
          orderedKeys: uiUc.orderedKeys?.map(k => ({naturalId: k.id})),
          reviewedAt: uiUc.reviewedAt,
          categoryName: uiUc.categoryName,
          valueSystemIdSet: ids.join(','),
        });
      }
    }

    for (const [i, usecaseEntry] of usecaseEntries.entries()) {
      try {
        const usecase = await this.convertUsecaseEntry(
          usecaseEntry,
          i,
          fileSystemId,
          dataLinks,
          gkvAliasChunk,
          resolvedUiUsecases,
        );
        usecases.push(usecase);
        successCount++;
      } catch (error) {
        throw new Error(
          `Use case entry ${i}: ${error instanceof Error ? error.message : String(error)}`,
          {cause: error},
        );
      }
    }

    this.logger?.logInfo({
      eventName: 'usecase_conversion_complete',
      description: `Converted ${successCount} usecases, system IDs assigned`,
      component: 'UsecaseBuilder',
      tag: 'usecase-building',
    });

    return usecases;
  }

  private async convertUsecaseEntry(
    entry: UsecaseEntry,
    index: number,
    fileSystemId: number,
    dataLinks: readonly DataLink[],
    gkvAliasChunk?: GkvAliasChunk,
    resolvedUiUsecases: {
      orderedKeys?: Array<{naturalId: number}>;
      reviewedAt?: string;
      categoryName?: string;
      valueSystemIdSet: string;
    }[] = [],
  ): Promise<UseCase> {
    const keyVector = this.convertToKeyVector(entry, index);
    const systemId = await this.idGenerator.getNextId(fileSystemId);

    const subgraphSystemIds: number[] = [];
    for (const naturalSgId of entry.sgList) {
      const sgSystemId = this.foreignKeyMapper.getSubgraphSystemId(
        asNaturalId(naturalSgId),
      );
      if (sgSystemId === undefined) {
        this.logger?.logWarn({
          eventName: 'subgraph_mapping_missing',
          description: `No subgraph mapping found for natural subgraph ID ${naturalSgId} in usecase ${index}`,
          component: 'UsecaseBuilder',
          tag: 'usecase-building',
        });
      } else {
        subgraphSystemIds.push(sgSystemId);
      }
    }

    const subgraphPairs: SubgraphPair[] = [];
    for (const pair of entry.sgPairList) {
      const sgASystemId = this.foreignKeyMapper.getSubgraphSystemId(
        asNaturalId(pair.source),
      );
      const sgBSystemId = this.foreignKeyMapper.getSubgraphSystemId(
        asNaturalId(pair.destination),
      );
      if (sgASystemId !== undefined && sgBSystemId !== undefined) {
        subgraphPairs.push({
          sourceSubgraphSystemId: sgASystemId,
          destSubgraphSystemId: sgBSystemId,
        });
      } else {
        this.logger?.logWarn({
          eventName: 'subgraph_pair_mapping_missing',
          description: `Failed to resolve subgraph pair (${pair.source}, ${pair.destination}) in usecase ${index}`,
          component: 'UsecaseBuilder',
          tag: 'usecase-building',
        });
      }
    }

    const aliasEntry = gkvAliasChunk?.getAlias(entry.keyValuePairList);

    const sortedSet = [...keyVector.valueSystemIds]
      .sort((a, b) => a - b)
      .join(',');
    const matched = resolvedUiUsecases.find(
      u => u.valueSystemIdSet === sortedSet,
    );

    return new UseCase({
      systemId,
      fileSystemId,
      keyVector,
      subgraphSystemIds,
      subgraphPairs,
      alias: aliasEntry?.usecaseName,
      aliasId: aliasEntry?.usecaseId,
      categories: matched?.categoryName ? [matched.categoryName] : undefined,
      type: computeUsecaseType(subgraphSystemIds, subgraphPairs, dataLinks),
      orderedKeys: matched?.orderedKeys,
    });
  }

  private convertToKeyVector(
    entry: UsecaseEntry,
    index: number,
  ): KeyVectorInput {
    if (
      !entry.keyValuePairList?.keyValueList ||
      entry.keyValuePairList.keyValueList.length === 0
    ) {
      throw new Error(`No key-value pairs found in usecase entry ${index}`);
    }

    const valueSystemIds: number[] = [];

    for (const keyValue of entry.keyValuePairList.keyValueList) {
      const valueSystemId = this.foreignKeyMapper?.getValueSystemId(
        asNaturalId(keyValue.keyId),
        asNaturalId(keyValue.value),
      );
      if (valueSystemId === undefined) {
        throw new Error(
          `GKV key 0x${keyValue.keyId.toString(16)} has no value 0x${keyValue.value.toString(16)} in the workspace key definitions`,
        );
      }
      valueSystemIds.push(valueSystemId);
    }

    return {valueSystemIds};
  }
}

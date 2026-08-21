/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {CkvCalDataDto} from '../../spf-module/get-cal-data/ckv-cal-data-dto.js';
import type {ParameterDto} from '../../spf-module/dto/parameter-dto.js';
import type {VcpmAggregateReadModel} from '../../../ports/persistence/query-services/vcpm/vcpm-read-model.js';
import {ResourceNotFoundException} from '../../../shared/exceptions/resource-not-found.exception.js';
import {ParameterDefinitionMissingError} from '../../../../shared/errors/parameter.errors.js';
import {parseParameterData} from '../../shared/parse-elements.js';
import {mapElements} from '../../spf-module/get-cal-data/ckv-cal-data-dto.js';

/** Maps one effective VCPM CKV aggregate read to the API-neutral response DTO. */
export function mapVcpmCkvCalData(
  aggregate: VcpmAggregateReadModel,
  ckvSystemId: number,
): CkvCalDataDto {
  const ckv = aggregate.ckvs.find(
    candidate => candidate.systemId === ckvSystemId,
  );
  if (ckv === undefined) {
    throw new ResourceNotFoundException(`CKV ${ckvSystemId} not found`);
  }

  const definitionById = new Map(
    aggregate.parameterDefinitions.map(definition => [
      definition.systemId,
      definition,
    ]),
  );

  const parameters = aggregate.payloads.map(payload => {
    const definition = definitionById.get(payload.vcpmParameterSystemId);
    if (definition === undefined) {
      throw new ParameterDefinitionMissingError(payload.vcpmParameterSystemId);
    }
    const elements: ParameterDto['elements'] = payload.payload
      ? mapElements(
          parseParameterData(payload.payload, definition.elementsStructure),
        )
      : [];
    return {
      systemId: String(definition.systemId),
      naturalId: String(definition.paramId),
      name: definition.name,
      isReadOnly: definition.isReadOnly,
      elements,
    };
  });

  return {
    systemId: String(ckv.systemId),
    Ckv: ckv.values,
    parameters,
  };
}

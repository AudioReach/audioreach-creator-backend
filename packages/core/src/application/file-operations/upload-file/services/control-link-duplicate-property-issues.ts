/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {ControlLink} from '../../shared/acdb-chunks/spf-properties/types.js';
import type {ValidationIssue} from '../../../../domain/validation/issue.js';
import {newInsertFailureIssue} from '../../../../domain/validation/insert-failures/insert-failure.factory.js';
import {IssueSeverity} from '../../../../shared/issues/index.js';
import {BinaryUtils} from '../../../../shared/utilities/binary-utils.js';

/**
 * Reports each duplicate property id of a control link. The
 * parsers keep the last occurrence, so the earlier ones are not kept.
 *
 * Reported as a WARNING: the link itself is imported.
 *
 * @param location Where the link is, e.g. `Subgraph 0xB0000001` or
 *                 `SG pair 0xB0000001 -> 0xB0000002`.
 */
export function duplicateControlLinkPropertyIssues(
  location: string,
  duplicates: readonly {link: ControlLink; propertyId: number}[],
): ValidationIssue[] {
  return duplicates.map(({link, propertyId}) => {
    const issue = newInsertFailureIssue(
      'ControlLinkDuplicatePropertyNotKept',
      link.peer1InstanceId,
      `${location}: control link ` +
        `${BinaryUtils.toHexString(link.peer1InstanceId)}:${link.peer1PortId} <-> ` +
        `${BinaryUtils.toHexString(link.peer2InstanceId)}:${link.peer2PortId} ` +
        `has duplicate property ${BinaryUtils.toHexString(propertyId)}; ` +
        'only the last occurrence is kept',
    );
    return {
      ...issue,
      severity: IssueSeverity.Warning,
      defaultSeverity: IssueSeverity.Warning,
    };
  });
}

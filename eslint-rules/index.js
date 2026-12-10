/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {createRequire} from 'module';
import noBannedKeywords from './no-banned-keywords.js';
import noApiPropertyExample from './no-api-property-example.js';
import noAmbiguousIdFields from './no-ambiguous-id-fields.js';
import dtoSystemIdsAreStrings from './dto-system-ids-are-strings.js';

const require = createRequire(import.meta.url);
const noManualStatusCodes = require('./no-manual-status-codes.cjs');
const noControllerTryCatch = require('./no-controller-try-catch.cjs');
const enforceHttpExceptions = require('./enforce-http-exceptions.cjs');
const noRawPersistenceQueries = require('./no-raw-persistence-queries.cjs');
const enforceResponseDtoNaming = require('./enforce-response-dto-naming.cjs');
const noQueryServicesInCommandHandler = require('./no-query-services-in-command-handler.cjs');
const handlerMustImplementInterface = require('./handler-must-implement-interface.cjs');
const noSystemIdInLogDescription = require('./no-system-id-in-log-description.cjs');
const issuesThroughRenderer = require('./issues-through-renderer.cjs');
const noOptionalNullableProperty = require('./no-optional-nullable-property.cjs');

export default {
  rules: {
    'no-banned-keywords': noBannedKeywords,
    'no-api-property-example': noApiPropertyExample,
    'no-ambiguous-id-fields': noAmbiguousIdFields,
    'dto-system-ids-are-strings': dtoSystemIdsAreStrings,
    'no-manual-status-codes': noManualStatusCodes,
    'no-controller-try-catch': noControllerTryCatch,
    'enforce-http-exceptions': enforceHttpExceptions,
    'no-raw-persistence-queries': noRawPersistenceQueries,
    'enforce-response-dto-naming': enforceResponseDtoNaming,
    'no-query-services-in-command-handler': noQueryServicesInCommandHandler,
    'handler-must-implement-interface': handlerMustImplementInterface,
    'no-system-id-in-log-description': noSystemIdInLogDescription,
    'issues-through-renderer': issuesThroughRenderer,
    'no-optional-nullable-property': noOptionalNullableProperty,
  },
};

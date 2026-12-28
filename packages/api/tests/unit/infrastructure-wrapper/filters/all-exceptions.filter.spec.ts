/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {jest} from '@jest/globals';
import {AllExceptionsFilter} from '../../../../src/infrastructure-wrapper/filters/all-exceptions.filter.js';
import {
  ResourceNotFoundException,
  InvalidInputException,
  InvalidOperationException,
  ResourceConflictException,
  ValidationFailedException,
  DomainNotImplementedException,
  DomainRuleViolationException,
  ENTITY_TYPE,
  ISSUE_CODE,
  IssueSeverity,
} from '@arc/core';

describe('AllExceptionsFilter', () => {
  let filter: AllExceptionsFilter;
  let mockLogger: {
    logWarn: jest.Mock;
    logError: jest.Mock;
    logDebug: jest.Mock;
  };
  let mockResponse: {status: jest.Mock; json: jest.Mock};
  let mockRequest: {method: string; url: string};
  let mockHost: {
    switchToHttp: () => {
      getResponse: () => typeof mockResponse;
      getRequest: () => typeof mockRequest;
    };
  };

  beforeEach(() => {
    mockLogger = {logWarn: jest.fn(), logError: jest.fn(), logDebug: jest.fn()};
    mockResponse = {status: jest.fn().mockReturnThis(), json: jest.fn()};
    mockRequest = {method: 'GET', url: '/test'};
    mockHost = {
      switchToHttp: () => ({
        getResponse: () => mockResponse,
        getRequest: () => mockRequest,
      }),
    };
    filter = new AllExceptionsFilter(mockLogger as any);
  });

  it('maps ResourceNotFoundException to 404', () => {
    const exception = new ResourceNotFoundException('Project not found');
    filter.catch(exception, mockHost as any);
    expect(mockResponse.status).toHaveBeenCalledWith(404);
    expect(mockResponse.json).toHaveBeenCalledWith(
      expect.objectContaining({
        statusCode: 404,
        errorCode: 'RESOURCE_NOT_FOUND',
        message: 'Project not found',
      }),
    );
  });

  it('maps InvalidOperationException to 400', () => {
    const exception = new InvalidOperationException(
      'Operation cannot proceed',
      {
        field: 'x',
      },
    );
    filter.catch(exception, mockHost as any);
    expect(mockResponse.status).toHaveBeenCalledWith(400);
    expect(mockResponse.json).toHaveBeenCalledWith(
      expect.objectContaining({
        statusCode: 400,
        errorCode: 'INVALID_OPERATION',
        details: {field: 'x'},
      }),
    );
  });

  it('maps InvalidInputException to 400', () => {
    const exception = new InvalidInputException('Invalid input', {field: 'x'});
    filter.catch(exception, mockHost as any);
    expect(mockResponse.status).toHaveBeenCalledWith(400);
    expect(mockResponse.json).toHaveBeenCalledWith(
      expect.objectContaining({
        statusCode: 400,
        errorCode: 'INVALID_INPUT',
        details: {field: 'x'},
      }),
    );
  });

  /** Builds an error shaped like the `http-errors` the body parser throws. */
  const httpError = (name: string, status: number, expose: boolean) =>
    Object.assign(new Error(`${name} message`), {name, status, expose});

  it.each([
    ['PayloadTooLargeError', 413],
    ['BadRequestError', 400],
    ['UnsupportedMediaTypeError', 415],
  ])('keeps the status of an exposed %s (%i)', (name, status) => {
    filter.catch(httpError(name, status, true), mockHost as any);
    expect(mockResponse.status).toHaveBeenCalledWith(status);
    expect(mockResponse.json).toHaveBeenCalledWith(
      expect.objectContaining({
        statusCode: status,
        errorCode: name,
        message: `${name} message`,
      }),
    );
    expect(mockLogger.logWarn).toHaveBeenCalled();
    expect(mockLogger.logError).not.toHaveBeenCalled();
  });

  it.each([
    ['not exposed', httpError('BadRequestError', 400, false)],
    ['a 5xx status', httpError('InternalServerError', 503, true)],
  ])('maps an http error that is %s to 500', (_label, exception) => {
    filter.catch(exception, mockHost as any);
    expect(mockResponse.status).toHaveBeenCalledWith(500);
    expect(mockResponse.json).toHaveBeenCalledWith(
      expect.objectContaining({errorCode: 'INTERNAL_SERVER_ERROR'}),
    );
  });

  it('maps DomainNotImplementedException to 501', () => {
    const exception = new DomainNotImplementedException('getSubgraphs');
    filter.catch(exception, mockHost as any);
    expect(mockResponse.status).toHaveBeenCalledWith(501);
  });

  it('maps the issues of a domain exception to their wire shape', () => {
    const exception = new DomainRuleViolationException([
      {
        code: 'ARC-INSERT-LINK-001',
        message: 'Duplicate data link',
        severity: IssueSeverity.Error,
        impactedEntity: {entityType: ENTITY_TYPE.DataLink, systemId: 4001},
        fixOptions: [
          {
            systemId: 'delete-duplicate-link',
            description: 'Delete the duplicate link',
            commandType: 'DELETE_LINK',
            commandPayload: {linkId: 4001},
            requiredClientInputs: [],
          },
        ],
      },
      {
        code: ISSUE_CODE.ROUTING_PREVAL_DATALINK_INTEGRITY,
        message: "Data link 0x20 has no source Subgraph 'Mic' (0x5)",
        severity: IssueSeverity.Error,
        relatedEntities: {
          source: {
            entityType: ENTITY_TYPE.Subgraph,
            systemId: 5,
            displayName: "Subgraph 'Mic' (0x5)",
          },
          destination: {
            entityType: ENTITY_TYPE.Subgraph,
            systemId: 6,
            displayName: "Subgraph 'Speaker' (0x6)",
          },
        },
        params: {},
      },
    ]);

    filter.catch(exception, mockHost as any);

    expect(mockResponse.status).toHaveBeenCalledWith(422);
    const body = mockResponse.json.mock.calls[0][0] as {issues: unknown};
    expect(body.issues).toEqual([
      {
        code: 'ARC-INSERT-LINK-001',
        message: 'Duplicate data link',
        severity: IssueSeverity.Error,
        impactedEntity: {entityType: ENTITY_TYPE.DataLink, systemId: '4001'},
        fixOptions: [
          {
            id: 'delete-duplicate-link',
            description: 'Delete the duplicate link',
            commandType: 'DELETE_LINK',
            commandPayload: {linkId: 4001},
            requiredClientInputs: [],
          },
        ],
      },
      {
        code: ISSUE_CODE.ROUTING_PREVAL_DATALINK_INTEGRITY,
        message: "Data link 0x20 has no source Subgraph 'Mic' (0x5)",
        severity: IssueSeverity.Error,
        relatedEntities: {
          source: {
            entityType: ENTITY_TYPE.Subgraph,
            systemId: '5',
            displayName: "Subgraph 'Mic' (0x5)",
          },
          destination: {
            entityType: ENTITY_TYPE.Subgraph,
            systemId: '6',
            displayName: "Subgraph 'Speaker' (0x6)",
          },
        },
      },
    ]);
  });

  it('returns the details of a domain rule violation', () => {
    const details = {
      requiredConfirmations: {confirmedImportedSubgraphSystemIds: ['2001']},
    };
    const exception = new DomainRuleViolationException(
      [
        {
          code: ISSUE_CODE.UC_IMPORTED_SUBGRAPH_REMOVAL_UNCONFIRMED,
          message: "Subgraph 'Mic' (0x5) is imported.",
          severity: IssueSeverity.Error,
        },
      ],
      undefined,
      details,
    );

    filter.catch(exception, mockHost as any);

    expect(mockResponse.status).toHaveBeenCalledWith(422);
    expect(mockResponse.json).toHaveBeenCalledWith(
      expect.objectContaining({errorCode: 'DOMAIN_RULE_VIOLATION', details}),
    );
  });

  it('propagates issues[] from HttpException payload to top-level errorResponse.issues', () => {
    const {HttpException} = jest.requireActual(
      '@nestjs/common',
    ) as typeof import('@nestjs/common');
    const issues = [
      {
        code: 'ENTITY_NOT_FOUND',
        message: 'Module 5 not found',
        severity: 'ERROR',
      },
    ];
    const exception = new HttpException(
      {
        statusCode: 404,
        errorCode: 'ENTITY_NOT_FOUND',
        message: 'Module 5 not found',
        issues,
      },
      404,
    );

    filter.catch(exception, mockHost as any);
    expect(mockResponse.status).toHaveBeenCalledWith(404);
    expect(mockResponse.json).toHaveBeenCalledWith(
      expect.objectContaining({
        statusCode: 404,
        errorCode: 'ENTITY_NOT_FOUND',
        message: 'Module 5 not found',
        issues,
      }),
    );
  });

  it('does not add issues field when HttpException payload has no issues[]', () => {
    const {HttpException} = jest.requireActual(
      '@nestjs/common',
    ) as typeof import('@nestjs/common');
    const exception = new HttpException(
      {statusCode: 400, errorCode: 'BAD_REQUEST', message: 'bad'},
      400,
    );

    filter.catch(exception, mockHost as any);
    const jsonBody = mockResponse.json.mock.calls[0][0] as Record<
      string,
      unknown
    >;
    expect('issues' in jsonBody).toBe(false);
  });
});

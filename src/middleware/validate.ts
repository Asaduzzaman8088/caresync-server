import type { RequestHandler } from 'express';
import type { ZodType } from 'zod';
import { ApiError } from '../utils/ApiError';

function formatIssues(error: import('zod').ZodError): Array<{ path: string; message: string }> {
  return error.issues.map((issue) => ({
    path: issue.path.map((segment) => String(segment)).join('.'),
    message: issue.message,
  }));
}

function validator<T>(
  schema: ZodType<T>,
  source: 'body' | 'query' | 'params',
  label: string,
): RequestHandler {
  return (req, _res, next) => {
    const result = schema.safeParse(req[source]);
    if (!result.success) {
      next(
        new ApiError(400, 'VALIDATION_ERROR', `Invalid request ${label}`, formatIssues(result.error)),
      );
      return;
    }

    if (source === 'body') {
      req.body = result.data;
    } else if (source === 'query') {
      req.query = result.data as typeof req.query;
    } else {
      req.params = result.data as typeof req.params;
    }
    next();
  };
}

export function validateBody<T>(schema: ZodType<T>): RequestHandler {
  return validator(schema, 'body', 'body');
}

export function validateQuery<T>(schema: ZodType<T>): RequestHandler {
  return validator(schema, 'query', 'query');
}

export function validateParams<T>(schema: ZodType<T>): RequestHandler {
  return validator(schema, 'params', 'params');
}

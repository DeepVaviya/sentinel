import type { ErrorRequestHandler, RequestHandler } from 'express';
import mongoose from 'mongoose';
import { ZodError } from 'zod';
import type { ApiErrorBody } from '@sentinel/shared';
import { HttpError } from '../utils/http-error.js';
import { logger } from '../config/logger.js';

export const notFoundHandler: RequestHandler = (req, _res, next) => {
  next(new HttpError(404, 'NOT_FOUND', `Route ${req.method} ${req.path} not found`));
};

function isDatabaseUnavailable(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  return (
    err.name === 'MongoServerSelectionError' ||
    err.name === 'MongoNetworkError' ||
    err.name === 'MongoNotConnectedError' ||
    /before initial connection is complete|buffering timed out|Client must be connected/i.test(err.message)
  );
}

export const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
  let httpErr: HttpError;
  if (err instanceof HttpError) httpErr = err;
  else if (err instanceof ZodError)
    httpErr = new HttpError(400, 'VALIDATION_ERROR', 'Some fields are invalid', err.issues);
  else if (err instanceof mongoose.Error.CastError)
    httpErr = new HttpError(400, 'BAD_REQUEST', 'Invalid identifier');
  else if (err instanceof mongoose.Error.ValidationError)
    httpErr = new HttpError(400, 'VALIDATION_ERROR', err.message);
  else if ((err as { code?: number })?.code === 11000)
    httpErr = new HttpError(409, 'CONFLICT', 'A record with the same unique value already exists');
  else if ((err as { type?: string })?.type === 'entity.parse.failed')
    httpErr = new HttpError(400, 'INVALID_JSON', 'Request body is not valid JSON');
  else if ((err as { type?: string })?.type === 'entity.too.large')
    httpErr = new HttpError(413, 'PAYLOAD_TOO_LARGE', 'Request body is too large');
  else if ((err as { type?: string })?.type === 'encoding.unsupported')
    httpErr = new HttpError(415, 'UNSUPPORTED_ENCODING', 'Unsupported Content-Encoding');
  else if ((err as { code?: string })?.code === 'Z_DATA_ERROR' || (err as { code?: string })?.code === 'Z_BUF_ERROR')
    httpErr = new HttpError(400, 'INVALID_ENCODING', 'Request body is not valid gzip/deflate data');
  else if (isDatabaseUnavailable(err))
    httpErr = new HttpError(503, 'DATABASE_UNAVAILABLE', 'The database is unavailable. Try again shortly.');
  else
    httpErr = new HttpError(
      500,
      'INTERNAL_ERROR',
      'Something went wrong. Try again or check the server logs.',
    );

  if (httpErr.status >= 500) logger.error({ err, requestId: String(req.id) }, 'Request failed');

  const body: ApiErrorBody = {
    error: {
      code: httpErr.code,
      message: httpErr.message,
      details: httpErr.details,
      requestId: String(req.id),
    },
  };
  if (!res.headersSent) res.status(httpErr.status).json(body);
};

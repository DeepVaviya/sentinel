export class HttpError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
    /** Set when the error was returned by another ShopSphere service. */
    public readonly source?: string,
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

export const badRequest = (message: string, details?: unknown, code = 'BAD_REQUEST') =>
  new HttpError(400, code, message, details);
export const unauthorized = (message = 'Sign in to continue', code = 'UNAUTHORIZED') =>
  new HttpError(401, code, message);
export const forbidden = (message = 'You do not have permission to do that') =>
  new HttpError(403, 'FORBIDDEN', message);
export const notFound = (what = 'Resource') => new HttpError(404, 'NOT_FOUND', `${what} not found`);
export const conflict = (message: string, code = 'CONFLICT', details?: unknown) =>
  new HttpError(409, code, message, details);

const BUSINESS_CODES = new Set([
  'OUT_OF_STOCK',
  'INSUFFICIENT_STOCK',
  'CART_EMPTY',
  'CART_INVALID',
  'NOT_CANCELLABLE',
  'ORDER_IN_PROGRESS',
  'PRODUCT_UNAVAILABLE',
  'CART_FULL',
]);

/** Stable error classes for logs and metrics. */
export type ErrorClass =
  | 'validation'
  | 'authentication'
  | 'authorization'
  | 'not_found'
  | 'conflict'
  | 'business_rule'
  | 'rate_limited'
  | 'database'
  | 'dependency_unavailable'
  | 'dependency_timeout'
  | 'dependency_error'
  | 'internal';

export function classifyError(status: number, code: string): ErrorClass {
  if (BUSINESS_CODES.has(code)) return 'business_rule';
  if (code === 'DATABASE_UNAVAILABLE') return 'database';
  if (code === 'DEPENDENCY_UNAVAILABLE' || code === 'SERVICE_UNAVAILABLE') return 'dependency_unavailable';
  if (code === 'DEPENDENCY_TIMEOUT') return 'dependency_timeout';
  if (code === 'DEPENDENCY_ERROR') return 'dependency_error';
  if (status === 400 || status === 413 || status === 422) return 'validation';
  if (status === 401) return 'authentication';
  if (status === 403) return 'authorization';
  if (status === 404) return 'not_found';
  if (status === 409) return 'conflict';
  if (status === 429) return 'rate_limited';
  if (status === 503) return 'dependency_unavailable';
  if (status === 504) return 'dependency_timeout';
  return 'internal';
}

import { observer } from './observability.js';
import { performance } from 'node:perf_hooks';
import type { ApiErrorBody } from '../index.js';
import type { AuthUser } from './app.js';
import { currentContext, round1 } from './context.js';
import { HttpError } from './http-error.js';
import type { Logger } from './logger.js';
import type { Metrics } from './metrics.js';

export interface ServiceClientOptions {
  /** Short name of the target service, used in errors, logs and metrics. */
  target: string;
  baseUrl: string;
  internalToken: string;
  metrics: Metrics;
  logger: Logger;
  timeoutMs?: number;
}

export interface CallOptions {
  body?: unknown;
  user?: AuthUser;
  timeoutMs?: number;
  headers?: Record<string, string | undefined>;
}

export interface RawResponse {
  status: number;
  body: unknown;
  headers: Headers;
}

/** Identity headers the gateway forwards. Values are URI-encoded where they may contain non-ASCII text. */
export function userHeaders(user: AuthUser | undefined): Record<string, string> {
  if (!user) return {};
  const h: Record<string, string> = {
    'x-user-id': user.id,
    'x-user-role': user.role,
    'x-user-email': user.email,
    'x-user-name': encodeURIComponent(user.name),
  };
  if (user.sessionId) h['x-session-id'] = user.sessionId;
  return h;
}

/**
 * HTTP client for calls between ShopSphere processes. Propagates the correlation id, authenticates with the
 * internal token, measures every call and turns transport failures into classified errors.
 */
export class ServiceClient {
  constructor(private readonly opts: ServiceClientOptions) {}

  get target() {
    return this.opts.target;
  }

  async raw(method: string, path: string, call: CallOptions = {}): Promise<RawResponse> {
    const ctx = currentContext();
    const timeoutMs = call.timeoutMs ?? this.opts.timeoutMs ?? 5000;
    const headers: Record<string, string> = {
      accept: 'application/json',
      'x-internal-token': this.opts.internalToken,
      ...userHeaders(call.user),
    };
    if (ctx) {
      headers['x-correlation-id'] = ctx.correlationId;
      headers['x-parent-request-id'] = ctx.requestId;
    }
    for (const [k, v] of Object.entries(call.headers ?? {})) if (v !== undefined) headers[k] = v;
    if (call.body !== undefined) headers['content-type'] = 'application/json';

    const start = performance.now();
    const span =
      path === '/ready' || path === '/health'
        ? undefined
        : observer.span(method + ' ' + this.opts.target, 2, { 'peer.service': this.opts.target });
    if (span) headers.traceparent = span.header;
    let status = 0;
    let outcome = 'ok';
    try {
      const res = await fetch(new URL(path, this.opts.baseUrl), {
        method,
        headers,
        body: call.body === undefined ? undefined : JSON.stringify(call.body),
        signal: AbortSignal.timeout(timeoutMs),
      });
      status = res.status;
      const text = await res.text();
      let body: unknown = null;
      if (text) {
        try {
          body = JSON.parse(text);
        } catch {
          body = {
            error: { code: 'DEPENDENCY_ERROR', message: `${this.opts.target} returned invalid JSON` },
          };
        }
      }
      outcome = status >= 500 ? 'server_error' : status >= 400 ? 'client_error' : 'ok';
      return { status, body, headers: res.headers };
    } catch (err) {
      const e = err as Error;
      if (e.name === 'TimeoutError' || e.name === 'AbortError') {
        outcome = 'timeout';
        throw new HttpError(
          504,
          'DEPENDENCY_TIMEOUT',
          `${this.opts.target} did not respond within ${timeoutMs} ms`,
          undefined,
          this.opts.target,
        );
      }
      outcome = 'unavailable';
      throw new HttpError(
        503,
        'DEPENDENCY_UNAVAILABLE',
        `${this.opts.target} is unavailable. Try again shortly.`,
        undefined,
        this.opts.target,
      );
    } finally {
      span?.finish(!status || status >= 500, undefined, { 'http.response.status_code': status });
      const ms = performance.now() - start;
      if (ctx) {
        ctx.deps.calls++;
        ctx.deps.ms += ms;
      }
      this.opts.metrics.observe(
        'dependency_request_duration_ms',
        { target: this.opts.target, method, outcome },
        ms,
      );
      this.opts.metrics.inc('dependency_requests_total', { target: this.opts.target, outcome });
      this.opts.logger.debug(
        {
          event: 'dependency_call',
          target: this.opts.target,
          method,
          path,
          status,
          outcome,
          durationMs: round1(ms),
          correlationId: ctx?.correlationId,
        },
        `${this.opts.target} ${method} ${path} -> ${status || outcome}`,
      );
    }
  }

  /** Like raw(), but throws the downstream error (code and message preserved) for non-2xx responses. */
  async request<T>(method: string, path: string, call: CallOptions = {}): Promise<T> {
    const res = await this.raw(method, path, call);
    if (res.status >= 400) {
      const err = (res.body as ApiErrorBody | null)?.error;
      if (err?.code) throw new HttpError(res.status, err.code, err.message, err.details, this.opts.target);
      throw new HttpError(
        502,
        'DEPENDENCY_ERROR',
        `${this.opts.target} returned HTTP ${res.status}`,
        undefined,
        this.opts.target,
      );
    }
    return res.body as T;
  }

  get<T>(path: string, call?: CallOptions) {
    return this.request<T>('GET', path, call);
  }
  post<T>(path: string, body?: unknown, call: CallOptions = {}) {
    return this.request<T>('POST', path, { ...call, body: body ?? {} });
  }
}

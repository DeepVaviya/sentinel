import { randomUUID } from 'node:crypto';
import type { ErrorRequestHandler, Request, RequestHandler, Response } from 'express';
import type { SentinelClient } from '../core/client.js';
import { CORRELATION_HEADER, PARENT_REQUEST_HEADER, REQUEST_ID_HEADER, runWithContext, safeId } from '../core/context.js';
import type { TelemetryContext } from '../types/index.js';
import { matchesPath, normalizePath } from '../utils/index.js';

export interface ExpressMiddlewareOptions {
  /**
   * Returns the route label for a finished request, e.g. "/api/products/:id". Called after the response.
   * Default: Express's matched route (baseUrl + route.path), else the normalized URL path.
   */
  routeResolver?: (req: Request, res: Response) => string | undefined;
  /** Error class for a 5xx response that did not go through the error handler (e.g. res.locals.errorClass). */
  errorClassResolver?: (req: Request, res: Response) => string | undefined;
  /**
   * For apps that already assign correlation ids (e.g. ShopSphere's res.locals.ctx): return them here and
   * the middleware will not start its own context. Read when the response finishes.
   */
  contextResolver?: (req: Request, res: Response) => TelemetryContext | undefined;
}

const CAPTURED = Symbol.for('sentinel.errorCaptured');

function safeCall<T>(fn: () => T): T | undefined {
  try {
    return fn();
  } catch {
    return undefined;
  }
}

function defaultRoute(req: Request): string {
  const routePath = (req.route as { path?: unknown } | undefined)?.path;
  if (typeof routePath === 'string') return `${req.baseUrl}${routePath}` || '/';
  return normalizePath(req.originalUrl || req.url);
}

/**
 * Request lifecycle tracking: method, normalized route, status class, duration, aborted requests and
 * correlation ids. It reads only the method, path and correlation headers: never bodies, cookies,
 * authorization headers or query values.
 */
export function expressMiddleware(client: SentinelClient, opts: ExpressMiddlewareOptions = {}): RequestHandler {
  return function sentinelMiddleware(req, res, next) {
    if (!client.enabled) return next();
    const path = (req.originalUrl || req.url).split('?')[0] ?? '/';
    if (matchesPath(path, client.config.ignorePaths)) return next();

    const start = process.hrtime.bigint();
    const startedAt = Date.now();
    client.requestStarted();

    // One 'close' listener covers both outcomes: Node emits it after 'finish' for a completed response,
    // or on its own (writableFinished false) when the client went away first.
    const finish = () => {
      client.requestFinished();
      const aborted = !res.writableFinished;
      try {
        const durationMs = Number(process.hrtime.bigint() - start) / 1e6;
        const route = (opts.routeResolver?.(req, res) ?? defaultRoute(req)) || '/';
        // A 404 that matched no route is folded into one label so scans cannot explode cardinality.
        const label = res.statusCode === 404 && !req.route && !opts.routeResolver ? '[unmatched]' : route;
        const status = aborted ? 499 : res.statusCode;
        client.recordHttp(req.method, label, status, durationMs, aborted);
        if (status >= 500 && !(res.locals as Record<symbol, unknown>)[CAPTURED]) {
          const errorClass = opts.errorClassResolver?.(req, res) ?? `HTTP_${status}`;
          client.captureError(Object.assign(new Error(`${req.method} ${label} responded ${status}`), { name: 'HttpError' }), {
            status,
            method: req.method,
            route: label,
            errorClass,
          });
        }
        const ctx = ctxOf();
        if (ctx?.correlationId) {
          client.recordSpan({
            ts: new Date(startedAt).toISOString(),
            kind: 'http',
            name: label,
            method: req.method,
            status,
            outcome: status >= 500 || aborted ? 'error' : 'ok',
            durationMs,
            correlationId: ctx.correlationId,
            requestId: ctx.requestId,
            parentRequestId: ctx.parentRequestId,
          });
        }
      } catch {
        /* telemetry must never affect the response */
      }
    };

    const captured: TelemetryContext | undefined = opts.contextResolver
      ? undefined
      : {
          correlationId: safeId(req.headers[CORRELATION_HEADER]) ?? randomUUID(),
          requestId: safeId(req.headers[REQUEST_ID_HEADER]) ?? randomUUID(),
          parentRequestId: safeId(req.headers[PARENT_REQUEST_HEADER]),
        };
    const ctxOf = () => (opts.contextResolver ? safeCall(() => opts.contextResolver!(req, res)) : captured);
    res.once('close', finish);

    if (!captured) return next();
    runWithContext(captured, next);
  };
}

/**
 * Express error handler that records the error class (sanitized message, no stack, no body) and passes
 * the error on unchanged. Mount it before the app's own error handler.
 */
export function expressErrorHandler(client: SentinelClient): ErrorRequestHandler {
  return function sentinelErrorHandler(err, req, res, next) {
    try {
      const status = typeof (err as { status?: unknown })?.status === 'number' ? (err as { status: number }).status : 500;
      if (client.enabled && status >= 500) {
        (res.locals as Record<symbol, unknown>)[CAPTURED] = true;
        client.captureError(err, { status, method: req.method, route: defaultRoute(req) });
      }
    } catch {
      /* ignore */
    }
    next(err);
  };
}

/** Marks a response whose error was already captured by the app (avoids a duplicate HTTP_5xx event). */
export function markErrorCaptured(res: Response) {
  (res.locals as Record<symbol, unknown>)[CAPTURED] = true;
}

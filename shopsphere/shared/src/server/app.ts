import { observer, traceFields } from './observability.js';
import { timingSafeEqual } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import express, { type ErrorRequestHandler, type Express, type RequestHandler } from 'express';
import mongoose from 'mongoose';
import { ZodError, type z } from 'zod';
import { ROLES, type ApiErrorBody, type HealthReport, type Role } from '../index.js';
import { ID_PATTERN, newContext, round1, runWithContext, type RequestContext } from './context.js';
import { classifyError, forbidden, HttpError, unauthorized } from './http-error.js';
import type { Logger } from './logger.js';
import type { Metrics } from './metrics.js';
import { monitoringMiddleware } from './monitoring.js';

export interface AuthUser {
  id: string;
  role: Role;
  email: string;
  name: string;
  sessionId?: string;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

export interface ReadinessCheck {
  ok: boolean;
  detail?: string;
  latencyMs?: number;
}

export interface ServiceAppOptions {
  name: string;
  version: string;
  logger: Logger;
  metrics: Metrics;
  /** When set, every route except the probes requires a matching X-Internal-Token header. */
  internalToken: string | null;
  readiness: () => Promise<Record<string, ReadinessCheck>>;
  trustProxy?: boolean;
  /** Runs before the JSON body parser (gateway: helmet, CORS, cookies). */
  beforeRoutes?: (app: Express) => void;
  routes: (app: Express) => void;
  /** Runs after the routes but before the 404 handler (gateway: static frontend). */
  afterRoutes?: (app: Express) => void;
  bodyLimit?: string;
}

const PROBES = new Set(['/health', '/ready', '/metrics']);

export function getContext(res: express.Response): RequestContext {
  return res.locals.ctx as RequestContext;
}

/** Assigns request and correlation ids and runs the rest of the request inside an async context. */
export function requestContext(): RequestHandler {
  return (req, res, next) => {
    const corr = req.get('x-correlation-id');
    const parent = req.get('x-parent-request-id');
    const ctx = newContext({
      correlationId: corr && ID_PATTERN.test(corr) ? corr : undefined,
      parentRequestId: parent && ID_PATTERN.test(parent) ? parent : undefined,
    });
    res.locals.ctx = ctx;
    res.setHeader('X-Request-Id', ctx.requestId);
    res.setHeader('X-Correlation-Id', ctx.correlationId);
    const span = PROBES.has(req.path)
      ? undefined
      : observer.span(
          req.method,
          1,
          { 'sentinel.correlation_id': ctx.correlationId },
          req.get('traceparent') ?? '',
        );
    if (!span) return runWithContext(ctx, () => next());
    observer.requests(1);
    res.locals.otel = span;
    res.once('close', () => {
      observer.requests(-1);
      span.finish(!res.writableFinished || res.statusCode >= 500);
    });
    span.run(() => runWithContext(ctx, () => next()));
  };
}

/** One structured log line and metrics per request, with the measurements gathered during it. */
export function accessLog(logger: Logger, metrics: Metrics): RequestHandler {
  return (req, res, next) => {
    const start = performance.now();
    res.on('finish', () => {
      const ctx = getContext(res);
      const durationMs = round1(performance.now() - start);
      const route = req.route?.path
        ? `${req.baseUrl}${String(req.route.path)}`
        : ((res.locals.routeLabel as string | undefined) ?? 'unmatched');
      const status = res.statusCode;
      const errorClass = res.locals.errorClass as string | undefined;
      const span = res.locals.otel;
      if (span) {
        span.finish(status >= 500, req.method + ' ' + route, {
          'http.route': route,
          'http.response.status_code': status,
          ...(errorClass ? { 'error.type': errorClass } : {}),
        });
        if (status < 500)
          try {
            span.run(() =>
              runWithContext(ctx, () =>
                metrics.sentinel?.log(status >= 400 ? 'warn' : 'info', req.method + ' ' + route, {
                  status,
                  durationMs,
                }),
              ),
            );
          } catch {
            /* best effort */
          }
      }
      metrics.inc('http_requests_total', { method: req.method, route, status });
      metrics.observe('http_request_duration_ms', { method: req.method, route }, durationMs, status);
      if (errorClass) metrics.inc('http_errors_total', { route, errorClass });
      const entry = {
        event: 'http_request',
        ...traceFields(span?.header),
        requestId: ctx.requestId,
        correlationId: ctx.correlationId,
        parentRequestId: ctx.parentRequestId,
        method: req.method,
        route,
        path: req.path,
        status,
        durationMs,
        errorClass,
        errorCode: res.locals.errorCode as string | undefined,
        userId: req.user?.id,
        upstream: res.locals.upstream as string | undefined,
        db: { ops: ctx.db.ops, ms: round1(ctx.db.ms) },
        cache: ctx.cache,
        deps: { calls: ctx.deps.calls, ms: round1(ctx.deps.ms) },
      };
      const level =
        status >= 500 ? 'error' : status >= 400 ? 'warn' : PROBES.has(req.path) ? 'debug' : 'info';
      logger[level](entry, `${req.method} ${req.path} ${status} ${durationMs}ms`);
    });
    next();
  };
}

function safeEqual(a: string, b: string) {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

export function internalAuth(token: string): RequestHandler {
  return (req, _res, next) => {
    const provided = req.get('x-internal-token');
    if (!provided || !safeEqual(provided, token)) {
      return next(
        new HttpError(
          401,
          'INTERNAL_AUTH_REQUIRED',
          'This service only accepts requests from the ShopSphere gateway and services',
        ),
      );
    }
    next();
  };
}

const OBJECT_ID = /^[a-f\d]{24}$/i;

/** Trusts the gateway-provided identity headers (only reachable after internalAuth). */
export const userFromHeaders: RequestHandler = (req, _res, next) => {
  const id = req.get('x-user-id');
  const role = req.get('x-user-role') as Role | undefined;
  if (id && OBJECT_ID.test(id) && role && ROLES.includes(role)) {
    req.user = {
      id,
      role,
      email: req.get('x-user-email') ?? '',
      name: decodeURIComponent(req.get('x-user-name') ?? ''),
      sessionId: req.get('x-session-id') ?? undefined,
    };
  }
  next();
};

export const requireUser: RequestHandler = (req, _res, next) => {
  next(req.user ? undefined : unauthorized());
};

export const requireCustomer: RequestHandler = (req, _res, next) => {
  if (!req.user) return next(unauthorized());
  next(req.user.role === 'customer' ? undefined : forbidden('Customer access required'));
};
export const requireAdmin: RequestHandler = (req, _res, next) => {
  if (!req.user) return next(unauthorized());
  next(req.user.role === 'admin' ? undefined : forbidden('Administrator access required'));
};

export function authUser(req: express.Request): AuthUser {
  if (!req.user) throw unauthorized();
  return req.user;
}

/** Parses untrusted input, throwing a 400 with field-level issues. */
export function parse<S extends z.ZodType>(schema: S, input: unknown): z.infer<S> {
  const result = schema.safeParse(input);
  if (!result.success) {
    throw new HttpError(
      400,
      'VALIDATION_ERROR',
      'Some fields are invalid',
      result.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    );
  }
  return result.data;
}

function isDatabaseUnavailable(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  return (
    /^Mongo(ServerSelection|Network|NotConnected|Topology)/.test(err.name) ||
    /before initial connection|buffering timed out|Client must be connected|connection .* closed/i.test(
      err.message,
    )
  );
}

export function toHttpError(err: unknown): HttpError {
  if (err instanceof HttpError) return err;
  if (err instanceof ZodError)
    return new HttpError(400, 'VALIDATION_ERROR', 'Some fields are invalid', err.issues);
  if (err instanceof mongoose.Error.CastError) return new HttpError(400, 'BAD_REQUEST', 'Invalid identifier');
  if (err instanceof mongoose.Error.ValidationError)
    return new HttpError(400, 'VALIDATION_ERROR', err.message);
  const e = err as { code?: number; type?: string };
  if (e?.code === 11000)
    return new HttpError(409, 'CONFLICT', 'A record with the same unique value already exists');
  if (e?.type === 'entity.parse.failed')
    return new HttpError(400, 'INVALID_JSON', 'Request body is not valid JSON');
  if (e?.type === 'entity.too.large')
    return new HttpError(413, 'PAYLOAD_TOO_LARGE', 'Request body is too large');
  if (isDatabaseUnavailable(err))
    return new HttpError(503, 'DATABASE_UNAVAILABLE', 'The database is unavailable. Try again shortly.');
  return new HttpError(500, 'INTERNAL_ERROR', 'Something went wrong. Try again or check the service logs.');
}

export function errorHandler(logger: Logger): ErrorRequestHandler {
  return (err, req, res, _next) => {
    const httpErr = toHttpError(err);
    const ctx = getContext(res);
    const errorClass = classifyError(httpErr.status, httpErr.code);
    res.locals.errorClass = errorClass;
    res.locals.errorCode = httpErr.code;
    if (httpErr.status >= 500) {
      logger.error(
        {
          err,
          errorClass,
          requestId: ctx?.requestId,
          correlationId: ctx?.correlationId,
          source: httpErr.source,
        },
        `${req.method} ${req.path} failed: ${httpErr.code}`,
      );
    }
    const body: ApiErrorBody = {
      error: {
        code: httpErr.code,
        message: httpErr.message,
        details: httpErr.details,
        requestId: ctx?.requestId,
        correlationId: ctx?.correlationId,
      },
    };
    if (!res.headersSent) res.status(httpErr.status).json(body);
  };
}

/** Builds an Express app with the probes, context, logging and error handling every ShopSphere process shares. */
export function createServiceApp(opts: ServiceAppOptions): Express {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', opts.trustProxy ?? false);
  app.use(requestContext());
  if (opts.metrics.sentinel) app.use(monitoringMiddleware(opts.metrics.sentinel));
  app.use(accessLog(opts.logger, opts.metrics));

  app.get('/health', (_req, res) => {
    const body: HealthReport = {
      service: opts.name,
      version: opts.version,
      status: 'ok',
      uptimeSec: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
    };
    res.json(body);
  });

  app.get('/ready', async (_req, res) => {
    let checks: Record<string, ReadinessCheck>;
    try {
      checks = await opts.readiness();
    } catch (err) {
      checks = { readiness: { ok: false, detail: (err as Error).message } };
    }
    const ok = Object.values(checks).every((c) => c.ok);
    const body: HealthReport = {
      service: opts.name,
      version: opts.version,
      status: ok ? 'ok' : 'degraded',
      checks,
      uptimeSec: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
    };
    res.status(ok ? 200 : 503).json(body);
  });

  app.get('/metrics', (_req, res) => {
    res.json(opts.metrics.snapshot());
  });

  opts.beforeRoutes?.(app);
  app.use(express.json({ limit: opts.bodyLimit ?? '100kb' }));
  if (opts.internalToken) {
    app.use(internalAuth(opts.internalToken));
    app.use(userFromHeaders);
  }
  opts.routes(app);
  opts.afterRoutes?.(app);

  app.use((req, _res, next) =>
    next(new HttpError(404, 'NOT_FOUND', `Route ${req.method} ${req.path} not found`)),
  );
  app.use(errorHandler(opts.logger));
  return app;
}

/** Times an async readiness check. */
export async function timedCheck(fn: () => Promise<unknown>, timeoutMs = 2000): Promise<ReadinessCheck> {
  const start = performance.now();
  try {
    await Promise.race([
      fn(),
      new Promise((_, reject) =>
        setTimeout(() => reject(new Error(`timed out after ${timeoutMs} ms`)), timeoutMs).unref(),
      ),
    ]);
    return { ok: true, latencyMs: round1(performance.now() - start) };
  } catch (err) {
    return { ok: false, detail: (err as Error).message, latencyMs: round1(performance.now() - start) };
  }
}

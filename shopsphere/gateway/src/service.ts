import { observer } from '@shopsphere/shared/server';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseCookie, stringifySetCookie, type SetCookie } from 'cookie';
import express, { type Request, type RequestHandler, type Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import helmet from 'helmet';
import { SERVICE_NAMES, SHOP_VERSION, type ApiErrorBody, type PublicUser } from '@shopsphere/shared';
import {
  classifyError,
  createLogger,
  createServiceApp,
  createMonitoring,
  forbidden,
  getContext,
  HttpError,
  Metrics,
  ServiceClient,
  timedCheck,
  unauthorized,
  type AuthUser,
  type Logger,
  type ShopConfig,
} from '@shopsphere/shared/server';
import { createCsrf } from './csrf.js';
import { matchRoute, type Target } from './routes.js';

const serialize = (name: string, value: string, attrs: Omit<SetCookie, 'name' | 'value'>) =>
  stringifySetCookie({ name, value, ...attrs });

export const SESSION_COOKIE = 'shopsphere_session';
export const CSRF_COOKIE = 'shopsphere_csrf';
const UNSAFE = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const TARGETS: Target[] = ['auth', 'product', 'cart', 'order', 'payment', 'workers'];

function errorBody(res: Response, code: string, message: string): ApiErrorBody {
  const ctx = getContext(res);
  return { error: { code, message, requestId: ctx?.requestId, correlationId: ctx?.correlationId } };
}

export function createGateway(config: ShopConfig, opts: { logger?: Logger } = {}) {
  const name = SERVICE_NAMES.gateway;
  const logger =
    opts.logger ??
    createLogger({
      service: name,
      version: SHOP_VERSION,
      level: config.log.level,
      pretty: config.log.pretty,
    });
  const metrics = new Metrics(name, SHOP_VERSION);
  // Phase 3: Sentinel live monitoring (null when disabled). Must exist before the app is built.
  metrics.sentinel = createMonitoring(config, name, logger);
  if (!config.internalToken) throw new Error('SHOP_INTERNAL_TOKEN is required');
  const internalToken = config.internalToken;
  let csrfSecret = config.csrfSecret;
  if (!csrfSecret) {
    if (config.isProduction) throw new Error('SHOP_CSRF_SECRET is required in production');
    csrfSecret = randomBytes(32).toString('base64url');
    logger.warn(
      'SHOP_CSRF_SECRET is not set: using a random secret for this process (pages re-fetch their CSRF token).',
    );
  }
  const csrf = createCsrf(csrfSecret);

  const clients = Object.fromEntries(
    TARGETS.map((t) => [
      t,
      new ServiceClient({
        target: t,
        baseUrl: config.urls[t],
        internalToken,
        metrics,
        logger,
        timeoutMs: 15_000,
      }),
    ]),
  ) as Record<Target, ServiceClient>;

  // The gateway has no direct DB/cache handles. Check the order service's shared dependencies.
  const monitoring = metrics.sentinel;
  const probe = monitoring
    ? setInterval(async () => {
        try {
          const r = await clients.order.raw('GET', '/ready', { timeoutMs: 2200 });
          const checks = (r.body as { checks?: Record<string, { ok: boolean }> })?.checks;
          if (!checks?.mongodb || !checks.redis) throw new Error('No dependency evidence');
          monitoring.setDbConnection(checks.mongodb.ok ? 'connected' : 'disconnected');
          monitoring.setCacheConnection(checks.redis.ok ? 'connected' : 'disconnected');
        } catch {
          monitoring.setDbConnection('unknown');
          monitoring.setCacheConnection('unknown');
        }
      }, 15000)
    : undefined;
  probe?.unref();
  const cookieBase = { path: '/', sameSite: 'lax' as const, secure: config.cookieSecure };
  const setSessionCookie = (res: Response, token: string, expiresAt: string) =>
    res.append(
      'Set-Cookie',
      serialize(SESSION_COOKIE, token, { ...cookieBase, httpOnly: true, expires: new Date(expiresAt) }),
    );
  const clearSessionCookie = (res: Response) =>
    res.append('Set-Cookie', serialize(SESSION_COOKIE, '', { ...cookieBase, httpOnly: true, maxAge: 0 }));

  const cookies = (req: Request) => parseCookie(req.headers.cookie ?? '');

  const clientHeaders = (req: Request) => ({
    'x-client-ip': req.ip ?? '',
    'x-client-user-agent': (req.get('user-agent') ?? '').slice(0, 200),
  });

  // ---- Middleware ------------------------------------------------------------------------------
  const cors: RequestHandler = (req, res, next) => {
    const origin = req.get('origin');
    const allowed = origin ? config.clientOrigins.includes(origin) : false;
    if (origin && allowed) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Vary', 'Origin');
    }
    if (req.method === 'OPTIONS') {
      if (!allowed) return res.status(403).json(errorBody(res, 'ORIGIN_NOT_ALLOWED', 'Origin not allowed'));
      res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PATCH,PUT,DELETE');
      res.setHeader(
        'Access-Control-Allow-Headers',
        'content-type,x-csrf-token,idempotency-key,x-correlation-id',
      );
      res.setHeader('Access-Control-Max-Age', '600');
      return res.status(204).end();
    }
    if (origin && !allowed && UNSAFE.has(req.method)) {
      return res.status(403).json(errorBody(res, 'ORIGIN_NOT_ALLOWED', 'Origin not allowed'));
    }
    next();
  };

  const csrfCheck: RequestHandler = (req, _res, next) => {
    if (!UNSAFE.has(req.method)) return next();
    const ok = csrf.matches(cookies(req)[CSRF_COOKIE], req.get('x-csrf-token'));
    next(
      ok
        ? undefined
        : new HttpError(
            403,
            'CSRF_INVALID',
            'Your session security token is missing or expired. Refresh and try again.',
          ),
    );
  };

  /** Resolves the session cookie to a user through the auth service. */
  const resolveUser: RequestHandler = async (req, res, next) => {
    const token = cookies(req)[SESSION_COOKIE];
    if (!token) return next();
    try {
      const out = await clients.auth.post<{ user: PublicUser; sessionId: string }>(
        '/internal/sessions/verify',
        { token },
      );
      const user: AuthUser = {
        id: out.user.id,
        role: out.user.role,
        email: out.user.email,
        name: out.user.name,
        sessionId: out.sessionId,
      };
      req.user = user;
    } catch (err) {
      if (err instanceof HttpError && err.status === 401) clearSessionCookie(res);
      else res.locals.authUnavailable = err;
    }
    next();
  };

  const authLimiter = rateLimit({
    windowMs: 15 * 60_000,
    limit: config.authRateLimitMax,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (_req, res) => {
      res.locals.errorClass = 'rate_limited';
      res
        .status(429)
        .json(errorBody(res, 'RATE_LIMITED', 'Too many attempts. Wait a few minutes and try again.'));
    },
  });
  const apiLimiter = rateLimit({
    windowMs: 60_000,
    limit: 1200,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (_req, res) => {
      res.locals.errorClass = 'rate_limited';
      res.status(429).json(errorBody(res, 'RATE_LIMITED', 'Too many requests. Slow down and try again.'));
    },
  });

  /** Sends an upstream response back unchanged (status, JSON body, cache header). */
  function relay(res: Response, target: Target, r: { status: number; body: unknown; headers: Headers }) {
    res.locals.upstream = target;
    const xc = r.headers.get('x-cache');
    if (xc) res.setHeader('X-Cache', xc);
    const err = (r.body as ApiErrorBody | null)?.error;
    if (r.status >= 400 && err?.code) {
      res.locals.errorClass = classifyError(r.status, err.code);
      res.locals.errorCode = err.code;
    }
    if (r.status === 204 || r.body === null) return res.status(r.status).end();
    res.status(r.status).json(r.body);
  }

  const frontendDist = fileURLToPath(new URL('../../frontend/dist', import.meta.url));

  const app = createServiceApp({
    name,
    version: SHOP_VERSION,
    logger,
    metrics,
    internalToken: null,
    trustProxy: config.trustProxy,
    readiness: async () => {
      const entries = await Promise.all(
        TARGETS.map(async (t) => {
          const check = await timedCheck(async () => {
            const r = await clients[t].raw('GET', '/ready', { timeoutMs: 2200 });
            const failed = Object.entries(
              (r.body as { checks?: Record<string, { ok: boolean; detail?: string }> })?.checks ?? {},
            )
              .filter(([, c]) => !c.ok || c.detail?.startsWith('degraded'))
              .map(([dep, c]) => dep + ': ' + (c.detail ?? 'unavailable'));
            if (r.status !== 200 || failed.length)
              throw new Error(failed.join(', ') || t + ' not ready (HTTP ' + r.status + ')');
          }, 2400);
          return [t, check] as const;
        }),
      );
      return Object.fromEntries(entries);
    },
    beforeRoutes: (app) => {
      app.use(
        helmet({
          contentSecurityPolicy: {
            directives: {
              'img-src': ["'self'", 'data:', 'https://images.unsplash.com'],
              'connect-src': ["'self'"],
            },
          },
          crossOriginEmbedderPolicy: false,
        }),
      );
      app.use('/api', cors, apiLimiter);
    },
    routes: (app) => {
      app.use('/api', csrfCheck);
      app.use('/api', resolveUser);

      app.get('/api/auth/csrf', (req, res) => {
        let token = cookies(req)[CSRF_COOKIE];
        if (!csrf.isValid(token)) {
          token = csrf.issue();
          res.append(
            'Set-Cookie',
            serialize(CSRF_COOKIE, token, { ...cookieBase, httpOnly: false, maxAge: 7 * 86400 }),
          );
        }
        res.json({ csrfToken: token });
      });

      app.get('/api/auth/session', (req, res) => {
        if (res.locals.authUnavailable) throw res.locals.authUnavailable;
        res.json({
          user: req.user
            ? { id: req.user.id, name: req.user.name, email: req.user.email, role: req.user.role }
            : null,
        });
      });

      for (const action of ['register', 'login'] as const) {
        app.post(`/api/auth/${action}`, authLimiter, async (req, res) => {
          const r = await clients.auth.raw('POST', `/auth/${action}`, {
            body: req.body ?? {},
            headers: clientHeaders(req),
          });
          if (r.status < 300) {
            const body = r.body as { user: PublicUser; session: { token: string; expiresAt: string } };
            setSessionCookie(res, body.session.token, body.session.expiresAt);
            relay(res, 'auth', { ...r, body: { user: body.user } });
            return;
          }
          relay(res, 'auth', r);
        });
      }

      app.post('/api/auth/logout', async (req, res) => {
        const token = cookies(req)[SESSION_COOKIE];
        if (token) {
          await clients.auth
            .post('/auth/logout', { token })
            .catch((err: Error) => logger.warn({ err: err.message }, 'Logout call failed'));
        }
        clearSessionCookie(res);
        res.status(204).end();
      });

      // Everything else under /api is routed by the table in routes.ts.
      app.use('/api', async (req, res, next) => {
        const path = `/api${req.path}`;
        const rule = matchRoute(path);
        if (!rule || (rule.methods && !rule.methods.includes(req.method))) return next();
        res.locals.routeLabel = `${rule.prefix}/*`;
        if (rule.access !== 'public') {
          if (!req.user) throw res.locals.authUnavailable ?? unauthorized();
          if (rule.access === 'customer' && req.user.role !== 'customer')
            throw forbidden('Customer access required');
          if (rule.access === 'admin' && req.user.role !== 'admin')
            throw forbidden('Administrator access required');
        }
        const upstreamPath = req.originalUrl.replace(/^\/api/, '');
        const r = await clients[rule.target].raw(req.method, upstreamPath, {
          body: UNSAFE.has(req.method) ? (req.body ?? {}) : undefined,
          user: req.user,
          headers: { 'idempotency-key': req.get('idempotency-key'), ...clientHeaders(req) },
          // Checkout waits for the (simulated) payment gateway, including its timeout scenario.
          timeoutMs: rule.target === 'order' ? config.payment.clientTimeoutMs + 10_000 : 15_000,
        });
        relay(res, rule.target, r);
      });
    },
    afterRoutes: (app) => {
      if (config.serveFrontend && existsSync(frontendDist)) {
        app.use(express.static(frontendDist, { index: false, maxAge: '1h' }));
        app.get(/^(?!\/api\/).*/, (_req, res) => res.sendFile(`${frontendDist}/index.html`));
        logger.info({ dir: frontendDist }, 'Serving the built storefront');
      }
    },
  });

  return {
    name,
    version: SHOP_VERSION,
    app,
    logger,
    metrics,
    start: async () => undefined,
    stop: async () => {
      clearInterval(probe);
      await metrics.sentinel?.shutdown();
      await observer.close();
      metrics.stop();
    },
  };
}

export type Gateway = ReturnType<typeof createGateway>;

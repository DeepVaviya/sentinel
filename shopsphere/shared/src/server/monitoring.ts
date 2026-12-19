import { observer, traceFields } from './observability.js';
import {
  SentinelClient,
  SentinelConfigError,
  expressMiddleware,
  setContextProvider,
  type ServiceEnvironment,
} from '@sentinel-ai/sdk';
import type { Request, RequestHandler, Response } from 'express';
import { SHOP_VERSION } from '../index.js';
import type { ShopConfig } from './config.js';
import { currentContext, type RequestContext } from './context.js';
import type { Logger } from './logger.js';

export type { SentinelClient };

/**
 * Creates and starts the Sentinel SDK client for one ShopSphere process, or returns null when monitoring
 * is off (SENTINEL_ENABLED not true) or misconfigured. ShopSphere never fails to start because of
 * monitoring, and keeps working when Sentinel is offline: the SDK buffers, retries and drops (counted).
 */
export function createMonitoring(
  config: ShopConfig,
  serviceName: string,
  logger: Logger,
): SentinelClient | null {
  const s = config.sentinel;
  if (!s.enabled) return null;
  if (!s.apiKey || !s.projectId || !s.endpoint) {
    logger.warn(
      'SENTINEL_ENABLED=true but SENTINEL_API_KEY, SENTINEL_PROJECT_ID or SENTINEL_ENDPOINT is empty: monitoring disabled. Run `npm run monitor:setup`.',
    );
    return null;
  }
  try {
    const client = new SentinelClient({
      enabled: true,
      projectId: s.projectId,
      apiKey: s.apiKey,
      endpoint: s.endpoint,
      serviceName,
      serviceVersion: SHOP_VERSION,
      ...(observer.enabled ? { logLevel: 'info' as const } : {}),
      environment: (s.environment as ServiceEnvironment | undefined) ?? 'development',
      flushIntervalMs: s.flushIntervalMs,
      systemIntervalMs: s.systemIntervalMs,
      heartbeatIntervalMs: s.heartbeatIntervalMs,
      spanSampleRate: s.spanSampleRate,
      slowDbMs: config.slowDbMs,
      onDiagnostic: (message) => logger.warn({ event: 'sentinel_sdk' }, `Sentinel SDK: ${message}`),
    });
    // Correlation ids come from ShopSphere's own request/job context.
    setContextProvider(() => {
      const ctx = currentContext();
      return ctx
        ? {
            ...traceFields(),
            correlationId: ctx.correlationId,
            requestId: ctx.requestId,
            parentRequestId: ctx.parentRequestId,
          }
        : undefined;
    });
    client.start();
    logger.info(
      { event: 'sentinel_sdk', endpoint: s.endpoint, environment: client.config.environment },
      'Sentinel monitoring enabled',
    );
    return client;
  } catch (err) {
    const issues = err instanceof SentinelConfigError ? err.issues.join('; ') : (err as Error).message;
    logger.warn({ event: 'sentinel_sdk' }, `Sentinel monitoring disabled: ${issues}`);
    return null;
  }
}

/** Route label used by both the access log and Sentinel (never the raw path with ids). */
export function routeLabel(req: Request, res: Response): string {
  return req.route?.path
    ? `${req.baseUrl}${String(req.route.path)}`
    : ((res.locals.routeLabel as string | undefined) ?? 'unmatched');
}

/** SDK request middleware wired to ShopSphere's route labels, error classes and correlation context. */
export function monitoringMiddleware(client: SentinelClient): RequestHandler {
  return expressMiddleware(client, {
    routeResolver: routeLabel,
    errorClassResolver: (_req, res) => res.locals.errorClass as string | undefined,
    contextResolver: (_req, res) => {
      const ctx = res.locals.ctx as RequestContext | undefined;
      return ctx
        ? {
            ...traceFields(res.locals.otel?.header),
            correlationId: ctx.correlationId,
            requestId: ctx.requestId,
            parentRequestId: ctx.parentRequestId,
          }
        : undefined;
    },
  });
}

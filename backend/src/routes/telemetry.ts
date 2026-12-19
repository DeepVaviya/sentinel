import express, { Router, type Request, type RequestHandler } from 'express';
import { rateLimit } from 'express-rate-limit';
import { heartbeatSchema, telemetryBatchSchema, telemetryRegisterSchema, type IntegrationVerifyDTO, type LiveEnvironment, type ServiceStatus } from '@sentinel/shared';
import { env } from '../config/env.js';
import { IngestionKey, MonitoredService, Project } from '../models/index.js';
import type { Services } from '../services/container.js';
import { maskKey, type IngestionPrincipal } from '../services/live/keys.service.js';
import { HttpError } from '../utils/http-error.js';
import { parseInput } from '../utils/validation.js';

function principal(req: Request): IngestionPrincipal {
  if (!req.ingestion) throw new HttpError(401, 'INVALID_API_KEY', 'Missing ingestion key');
  return req.ingestion;
}

/**
 * SDK ingestion API (/api/v1/telemetry). Server-to-server only: authenticated by a project ingestion key
 * (Authorization: Bearer snt_...), never by browser sessions, so it sits outside CSRF protection.
 * The key decides the project; an X-Sentinel-Project header that disagrees is rejected.
 */
export function createTelemetryRouter(services: Services): Router {
  const router = Router();

  const auth: RequestHandler = async (req, _res, next) => {
    const header = req.get('authorization') ?? '';
    const raw = header.startsWith('Bearer ') ? header.slice(7).trim() : undefined;
    const p = await services.ingestionKeys.authenticate(raw);
    const claimed = req.get('x-sentinel-project');
    if (claimed && claimed !== p.projectId) {
      throw new HttpError(403, 'PROJECT_MISMATCH', 'This ingestion key belongs to a different project');
    }
    req.ingestion = p;
    next();
  };

  const limiter = rateLimit({
    windowMs: 60_000,
    limit: env.telemetry.rateLimitPerMin,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    keyGenerator: (req) => req.ingestion?.keyId ?? 'anonymous',
    handler: (req, res) =>
      res.status(429).json({
        error: { code: 'RATE_LIMITED', message: 'Telemetry rate limit exceeded for this key; the SDK will retry later.', requestId: String(req.id) },
      }),
  });

  // Gzip bodies are inflated by the parser; the size limit applies to the inflated body.
  router.use(express.json({ limit: env.telemetry.bodyLimitBytes, inflate: true }));
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  router.use(auth, limiter);

  router.post('/register', async (req, res) => {
    const input = parseInput(telemetryRegisterSchema, req.body);
    res.status(201).json({ data: await services.telemetry.register(principal(req), input) });
  });

  router.post('/heartbeat', async (req, res) => {
    const input = parseInput(heartbeatSchema, req.body);
    res.json({ data: await services.telemetry.heartbeat(principal(req), input) });
  });

  router.post('/batch', async (req, res) => {
    const input = parseInput(telemetryBatchSchema, req.body);
    const result = await services.telemetry.ingestBatch(principal(req), input);
    res.status(result.duplicate ? 200 : 202).json({ data: result });
  });

  /** Used by `npm run monitor:verify`: confirms the key and reports what Sentinel has received. */
  router.get('/verify', async (req, res) => {
    const p = principal(req);
    const [project, key, list] = await Promise.all([
      Project.findById(p.projectId).select('name').lean(),
      IngestionKey.findById(p.keyId).select('prefix last4 name').lean(),
      MonitoredService.find({ project: p.projectId }).select('name environment status lastHeartbeatAt lastTelemetryAt instances.lastSeenAt').lean(),
    ]);
    const data: IntegrationVerifyDTO = {
      project: { id: p.projectId, name: project?.name ?? '' },
      key: { name: key?.name ?? '', masked: key ? maskKey(key.prefix, key.last4) : '' },
      serverTime: new Date().toISOString(),
      services: list.map((s) => ({
        name: s.name,
        environment: s.environment as LiveEnvironment,
        status: s.status as ServiceStatus,
        lastHeartbeatAt: s.lastHeartbeatAt?.toISOString() ?? null,
        lastTelemetryAt: s.lastTelemetryAt?.toISOString() ?? null,
        instances: s.instances?.filter((i) => i.lastSeenAt && Date.now() - i.lastSeenAt.getTime() <= env.live.offlineAfterMs).length ?? 0,
      })),
    };
    res.json({ data });
  });

  return router;
}

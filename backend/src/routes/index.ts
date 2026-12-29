import { observability } from '../controllers/observability.js';
import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { env } from '../config/env.js';
import { createAuthController } from '../controllers/auth.controller.js';
import { createIncidentController } from '../controllers/incident.controller.js';
import { createIngestionKeyController, createLiveController } from '../controllers/live.controller.js';
import { createProjectController } from '../controllers/project.controller.js';
import { createSimulationController } from '../controllers/simulation.controller.js';
import { createSystemController } from '../controllers/system.controller.js';
import { authenticate, requireOrganization, requirePermission } from '../middleware/auth.js';
import { csrfProtection } from '../middleware/csrf.js';
import type { Services } from '../services/container.js';

import { recoveryRouter } from '../services/recovery/routes.js';

/** Versioned API: everything is mounted under /api/v1. */
export function createApiRouter(services: Services): Router {
  const router = Router();
  const system = createSystemController(services);
  const auth = createAuthController(services);
  const projects = createProjectController(services);
  const incidents = createIncidentController(services);
  const simulations = createSimulationController(services);
  const live = createLiveController(services);
  const keys = createIngestionKeyController(services);

  const authLimiter = rateLimit({
    windowMs: 15 * 60_000,
    limit: env.authRateLimitMax,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (req, res) =>
      res.status(429).json({
        error: {
          code: 'RATE_LIMITED',
          message: 'Too many attempts. Wait a few minutes and try again.',
          requestId: String(req.id),
        },
      }),
  });

  // Public
  router.get('/health', system.health);
  router.get('/ready', system.ready);
  router.get('/auth/csrf', auth.csrf);

  // Every state-changing request below must carry a valid CSRF token.
  router.use(csrfProtection);
  router.post('/auth/register', authLimiter, (req, res, next) => {
    if (env.registrationOpen) return next();
    res.status(403).json({
      error: {
        code: 'REGISTRATION_CLOSED',
        message: 'New registrations are closed. Existing users can still sign in.',
        requestId: String(req.id),
      },
    });
  }, auth.register);
  router.post('/auth/login', authLimiter, auth.login);

  // Authenticated
  router.use(authenticate);
  router.post('/auth/logout', auth.logout);
  router.get('/auth/me', auth.me);
  router.patch('/auth/me', auth.updateMe);
  router.post('/auth/change-password', authLimiter, auth.changePassword);
  router.patch('/auth/session', auth.switchOrganization);
  router.get('/model', system.model);

  // Organization scoped
  router.use(requireOrganization);
  router.use('/recovery', recoveryRouter(services));
  router.get('/dashboard/overview', requirePermission('project:read'), system.overview);

  router.get('/projects', requirePermission('project:read'), projects.list);
  router.post('/projects', requirePermission('project:create'), projects.create);
  router.get('/projects/:id', requirePermission('project:read'), projects.get);
  router.patch('/projects/:id', requirePermission('project:update'), projects.update);
  router.delete('/projects/:id', requirePermission('project:delete'), projects.remove);

  router.get('/incidents', requirePermission('incident:read'), incidents.list);
  router.get('/incidents/:id', requirePermission('incident:read'), incidents.get);
  router.post('/incidents/:id/acknowledge', requirePermission('incident:acknowledge'), incidents.acknowledge);

  router.get('/simulations/scenarios', requirePermission('project:read'), simulations.scenarios);
  router.get('/simulations/state', requirePermission('project:read'), simulations.state);
  router.post('/simulations/start', requirePermission('simulation:control'), simulations.start);
  router.post('/simulations/stop', requirePermission('simulation:control'), simulations.stop);
  router.post('/simulations/recover', requirePermission('recovery:approve'), simulations.recover);

  // Phase 3: LIVE monitoring reads (real SDK telemetry; never mixed with simulation data)
  router.use('/observability', observability());
  router.get('/monitoring/services', requirePermission('project:read'), live.services);
  router.get('/monitoring/overview', requirePermission('project:read'), live.overview);
  router.get('/monitoring/metrics', requirePermission('project:read'), live.metrics);
  router.get('/monitoring/endpoints', requirePermission('project:read'), live.endpoints);
  router.get('/monitoring/errors', requirePermission('project:read'), live.errors);
  router.get('/monitoring/database', requirePermission('project:read'), live.database);
  router.get('/monitoring/cache', requirePermission('project:read'), live.cache);
  router.get('/monitoring/queues', requirePermission('project:read'), live.queues);
  router.get('/monitoring/requests', requirePermission('project:read'), live.requests);
  router.get('/monitoring/requests/:correlationId', requirePermission('project:read'), live.journey);
  router.get('/monitoring/incidents', requirePermission('incident:read'), live.incidents);
  router.get('/monitoring/incidents/:id', requirePermission('incident:read'), live.incident);
  router.get('/monitoring/incidents/:id/investigation', requirePermission('incident:read'), live.investigation);
  router.get('/monitoring/incidents/:id/dashboard', requirePermission('incident:read'), live.dashboard);
  router.post('/monitoring/incidents/:id/copilot', requirePermission('incident:read'), rateLimit({
    windowMs: 60_000,
    limit: 10,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    keyGenerator: req => req.auth!.user.id,
    handler: (req,res) => res.status(429).json({
      error: {code:'RATE_LIMITED', message:'Please wait a minute before asking again.',requestId:String(req.id)}
    }),
  }), live.copilot);
  router.get('/monitoring/environments', requirePermission('project:read'), live.environments);
  router.get('/monitoring/thresholds', requirePermission('project:read'), live.thresholds);

  // Phase 3: project ingestion keys for the SDK
  router.get('/projects/:id/ingestion-keys', requirePermission('integration:read'), keys.list);
  router.post('/projects/:id/ingestion-keys', requirePermission('integration:manage'), keys.create);
  router.post(
    '/projects/:id/ingestion-keys/:keyId/revoke',
    requirePermission('integration:manage'),
    keys.revoke,
  );
  router.post(
    '/projects/:id/ingestion-keys/:keyId/rotate',
    requirePermission('integration:manage'),
    keys.rotate,
  );

  return router;
}

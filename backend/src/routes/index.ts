import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { env } from '../config/env.js';
import { createAuthController } from '../controllers/auth.controller.js';
import { createIncidentController } from '../controllers/incident.controller.js';
import { createProjectController } from '../controllers/project.controller.js';
import { createSimulationController } from '../controllers/simulation.controller.js';
import { createSystemController } from '../controllers/system.controller.js';
import { authenticate, requireOrganization, requirePermission } from '../middleware/auth.js';
import { csrfProtection } from '../middleware/csrf.js';
import type { Services } from '../services/container.js';

/** Versioned API: everything is mounted under /api/v1. */
export function createApiRouter(services: Services): Router {
  const router = Router();
  const system = createSystemController(services);
  const auth = createAuthController(services);
  const projects = createProjectController(services);
  const incidents = createIncidentController(services);
  const simulations = createSimulationController(services);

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
  router.post('/auth/register', authLimiter, auth.register);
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

  return router;
}

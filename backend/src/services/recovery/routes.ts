import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { type RecoveryCenter } from '@sentinel/shared';
import { orgContext, requirePermission } from '../../middleware/auth.js';
import { badRequest, forbidden } from '../../utils/http-error.js';
import type { Services } from '../container.js';
import { actions, recommend, summary } from './registry.js';
import { enabled } from './lab.js';
import { load, history } from './store.js';
import { input, operate } from './engine.js';

export function recoveryRouter(services: Services) {
  const router = Router();
  router.use(requirePermission('incident:read'));
  router.use(
    rateLimit({
      windowMs: 60000,
      limit: 180,
      keyGenerator: (req) => req.auth!.user.id,
      skip: (req) => req.method !== 'GET',
    }),
  );
  router.get('/:project', async (req, res) => {
    const { organizationId } = orgContext(req),
      project = req.params.project;
    const incidents = await services.liveQuery.incidents(organizationId, project, 'open');
    const head = await load(organizationId, project),
      runs = await history(head);
    const data: RecoveryCenter = {
      controls: head.controls.slice(-10).map(({ at, role, operation }) => ({ at, role, operation })),
      revision: head.revision,
      enabled: enabled(project),
      blocked: head.blocked,
      stopped: head.stopped,
      actions,
      plans: incidents.map((i) => recommend(i, runs)),
      runs,
      stats: summary(runs),
      cooldownUntil: head.cooldownUntil,
    };
    res.set('Cache-Control', 'no-store').json({ data });
  });
  router.post(
    '/',
    requirePermission('recovery:approve'),
    rateLimit({
      windowMs: 60000,
      limit: 40,
      keyGenerator: (req) => req.auth!.user.id + (req.body?.command === 'stop' ? '-stop' : '-lab'),
    }),
    async (req, res) => {
      const { organizationId, role, user } = orgContext(req);
      const address = req.socket.remoteAddress?.replace(/^::ffff:/, '');
      const origin = req.get('origin');
      if (
        !address ||
        !['::1', '127.0.0.1'].includes(address) ||
        req.get('forwarded') ||
        req.get('x-forwarded-for') ||
        (origin && !/^https?:\/\/(?:localhost|127\.0\.0\.[12]|\[::1\])(?::\d+)?$/.test(origin))
      )
        throw forbidden('Use the local Sentinel UI.');
      const parsed = input.safeParse(req.body);
      if (!parsed.success)
        throw badRequest('Invalid recovery request. Use a registered action and a short non-sensitive note.');
      await operate(organizationId, { actor: user.id, role }, parsed.data, services.realtime);
      res.json({ data: { ok: true } });
    },
  );
  return router;
}

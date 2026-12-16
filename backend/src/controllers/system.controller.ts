import type { RequestHandler } from 'express';
import { overviewQuerySchema } from '@sentinel/shared';
import { isDatabaseConnected } from '../config/database.js';
import { orgContext } from '../middleware/auth.js';
import type { Services } from '../services/container.js';
import { parseInput } from '../utils/validation.js';

const VERSION = '0.2.0';

export function createSystemController({ inference, dashboard }: Services) {
  const health: RequestHandler = (_req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json({
      data: {
        status: 'ok',
        version: VERSION,
        uptimeSec: Math.round(process.uptime()),
        time: new Date().toISOString(),
      },
    });
  };

  const ready: RequestHandler = (_req, res) => {
    const checks = {
      database: isDatabaseConnected() ? 'up' : 'down',
      model: inference.available ? 'loaded' : 'unavailable',
    };
    const ok = checks.database === 'up' && checks.model === 'loaded';
    res.set('Cache-Control', 'no-store');
    res.status(ok ? 200 : 503).json({ data: { status: ok ? 'ready' : 'not_ready', checks } });
  };

  const model: RequestHandler = (_req, res) => {
    res.json({ data: inference.info() });
  };

  const overview: RequestHandler = async (req, res) => {
    const { organizationId } = orgContext(req);
    const q = parseInput(overviewQuerySchema, req.query);
    res.json({ data: await dashboard.overview(organizationId, q.projectId, q.range) });
  };

  return { health, ready, model, overview };
}

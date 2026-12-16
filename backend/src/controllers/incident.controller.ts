import type { RequestHandler } from 'express';
import { incidentQuerySchema } from '@sentinel/shared';
import { orgContext } from '../middleware/auth.js';
import { audit } from '../services/audit.service.js';
import type { Services } from '../services/container.js';
import { getIncident, listIncidents } from '../services/incident.service.js';
import { parseInput } from '../utils/validation.js';

export function createIncidentController({ simulations }: Services) {
  const list: RequestHandler = async (req, res) => {
    const { organizationId } = orgContext(req);
    const query = parseInput(incidentQuerySchema, req.query);
    res.json({ data: await listIncidents(organizationId, query) });
  };

  const get: RequestHandler<{ id: string }> = async (req, res) => {
    const { organizationId } = orgContext(req);
    res.json({ data: await getIncident(organizationId, req.params.id) });
  };

  const acknowledge: RequestHandler<{ id: string }> = async (req, res) => {
    const ctx = orgContext(req);
    const incident = await simulations.acknowledge(ctx.organizationId, req.params.id, ctx.user);
    await audit(req, { action: 'incident.acknowledge', targetType: 'incident', targetId: incident.id });
    res.json({ data: incident });
  };

  return { list, get, acknowledge };
}

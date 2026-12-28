import type { RequestHandler } from 'express';
import { z } from 'zod';
import { copilotQuestionSchema, dashboardQuery, ingestionKeyCreateSchema, liveQuerySchema } from '@sentinel/shared';
import { investigate } from '../services/live/investigation.js';
import { dashboard } from '../services/live/incident-dashboard.js';
import { askCopilot } from '../services/live/copilot.js';
import { orgContext } from '../middleware/auth.js';
import { audit } from '../services/audit.service.js';
import type { Services } from '../services/container.js';
import { parseInput } from '../utils/validation.js';

const errorsQuery = liveQuerySchema.extend({
  kind: z.enum(['error', 'log']).optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
});
const projectQuery = z.object({ projectId: liveQuerySchema.shape.projectId });
const incidentsQuery = projectQuery.extend({ status: z.enum(['open', 'resolved']).optional() });
const correlationParam = z.string().regex(/^[A-Za-z0-9._:-]{1,100}$/, 'Invalid correlation id');

/** Dashboard reads for LIVE monitoring (session-authenticated, organization-scoped). */
export function createLiveController({ liveQuery, live }: Services) {
  const q = (handler: (orgId: string, query: ReturnType<typeof liveQuerySchema.parse>) => Promise<unknown>): RequestHandler =>
    async (req, res) => {
      const { organizationId } = orgContext(req);
      res.set('Cache-Control', 'no-store');
      res.json({ data: await handler(organizationId, parseInput(liveQuerySchema, req.query)) });
    };

  return {
    services: q((o, query) => liveQuery.services(o, query)),
    overview: q((o, query) => liveQuery.overview(o, query)),
    metrics: q((o, query) => liveQuery.metrics(o, query)),
    endpoints: q((o, query) => liveQuery.endpoints(o, query)),
    database: q((o, query) => liveQuery.database(o, query)),
    cache: q((o, query) => liveQuery.cache(o, query)),
    queues: q((o, query) => liveQuery.queues(o, query)),
    requests: q((o, query) => liveQuery.recentJourneys(o, query)),
    errors: (async (req, res) => {
      const { organizationId } = orgContext(req);
      res.json({ data: await liveQuery.errors(organizationId, parseInput(errorsQuery, req.query)) });
    }) as RequestHandler,
    journey: (async (req, res) => {
      const { organizationId } = orgContext(req);
      const { projectId } = parseInput(projectQuery, req.query);
      const correlationId = parseInput(correlationParam, req.params.correlationId);
      res.json({ data: await liveQuery.journey(organizationId, projectId, correlationId) });
    }) as RequestHandler,
    incidents: (async (req, res) => {
      const { organizationId } = orgContext(req);
      const { projectId, status } = parseInput(incidentsQuery, req.query);
      res.json({ data: await liveQuery.incidents(organizationId, projectId, status) });
    }) as RequestHandler,
    investigation: (async(req,res)=>{
      const {organizationId}=orgContext(req);
      const {projectId}=parseInput(projectQuery,req.query);
      const incident=await liveQuery.incident(organizationId,projectId,String(req.params.id));
      res.set('Cache-Control','no-store').json({data:await investigate(organizationId,incident)});
    }) as RequestHandler,
    dashboard: (async(req,res)=>{
      const {organizationId}=orgContext(req);
      const {projectId,metric,range}=parseInput(dashboardQuery,req.query);
      const incident=await liveQuery.incident(organizationId,projectId,String(req.params.id));
      res.set('Cache-Control','no-store').json({data:await dashboard(organizationId,incident,metric,range)});
    }) as RequestHandler,
    copilot: (async (req, res) => {
      const { organizationId,user } = orgContext(req);
      const { projectId, question, evidenceOnly } = parseInput(copilotQuestionSchema, req.body);
      const stop = new AbortController();
      res.once('close', () => stop.abort());
      res.set('Cache-Control', 'no-store');
      const incident = await liveQuery.incident(organizationId, projectId, String(req.params.id));
      if (!stop.signal.aborted) {
        const data = await askCopilot(organizationId, incident, question, stop.signal, evidenceOnly,user.id);
        if (!stop.signal.aborted) res.json({ data });
      }
    }) as RequestHandler,
    incident: (async (req, res) => {
      const { organizationId } = orgContext(req);
      const { projectId } = parseInput(projectQuery, req.query);
      res.json({ data: await liveQuery.incident(organizationId, projectId, String(req.params.id)) });
    }) as RequestHandler,
    environments: (async (req, res) => {
      const { organizationId } = orgContext(req);
      const { projectId } = parseInput(projectQuery, req.query);
      res.json({ data: await liveQuery.environments(organizationId, projectId) });
    }) as RequestHandler,
    thresholds: ((_req, res) => {
      res.json({ data: live.thresholds });
    }) as RequestHandler,
  };
}

/** Project ingestion keys: the full key is returned only by create/rotate. */
export function createIngestionKeyController({ ingestionKeys }: Services) {
  const list: RequestHandler<{ id: string }> = async (req, res) => {
    const { organizationId } = orgContext(req);
    res.json({ data: await ingestionKeys.list(organizationId, req.params.id) });
  };

  const create: RequestHandler<{ id: string }> = async (req, res) => {
    const ctx = orgContext(req);
    const { name } = parseInput(ingestionKeyCreateSchema, req.body);
    const result = await ingestionKeys.create(ctx.organizationId, req.params.id, { id: ctx.user.id, name: ctx.user.name }, name);
    await audit(req, { action: 'ingestion_key.create', targetType: 'ingestion_key', targetId: result.key.id, metadata: { projectId: req.params.id, name } });
    res.set('Cache-Control', 'no-store');
    res.status(201).json({ data: result });
  };

  const revoke: RequestHandler<{ id: string; keyId: string }> = async (req, res) => {
    const ctx = orgContext(req);
    const key = await ingestionKeys.revoke(ctx.organizationId, req.params.id, req.params.keyId, ctx.user.id);
    await audit(req, { action: 'ingestion_key.revoke', targetType: 'ingestion_key', targetId: key.id, metadata: { projectId: req.params.id } });
    res.json({ data: key });
  };

  const rotate: RequestHandler<{ id: string; keyId: string }> = async (req, res) => {
    const ctx = orgContext(req);
    const result = await ingestionKeys.rotate(ctx.organizationId, req.params.id, req.params.keyId, { id: ctx.user.id, name: ctx.user.name });
    await audit(req, { action: 'ingestion_key.rotate', targetType: 'ingestion_key', targetId: result.key.id, metadata: { projectId: req.params.id, replaced: req.params.keyId } });
    res.set('Cache-Control', 'no-store');
    res.status(201).json({ data: result });
  };

  return { list, create, revoke, rotate };
}

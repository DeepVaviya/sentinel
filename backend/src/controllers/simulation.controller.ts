import type { RequestHandler } from 'express';
import { z } from 'zod';
import { SCENARIOS, simulationProjectSchema, simulationStartSchema } from '@sentinel/shared';
import { orgContext } from '../middleware/auth.js';
import { audit } from '../services/audit.service.js';
import type { Services } from '../services/container.js';
import { parseInput } from '../utils/validation.js';

const recoverSchema = simulationProjectSchema.extend({ note: z.string().trim().max(500).default('') });

export function createSimulationController({ simulations }: Services) {
  const ctxFor = (req: Parameters<RequestHandler>[0], projectId: string) => {
    const ctx = orgContext(req);
    return { organizationId: ctx.organizationId, projectId, actor: ctx.user };
  };

  const scenarios: RequestHandler = (_req, res) => {
    res.json({ data: SCENARIOS });
  };

  const state: RequestHandler = async (req, res) => {
    const { projectId } = parseInput(simulationProjectSchema, req.query);
    const { organizationId } = orgContext(req);
    res.json({ data: await simulations.getState(organizationId, projectId) });
  };

  const start: RequestHandler = async (req, res) => {
    const input = parseInput(simulationStartSchema, req.body);
    const result = await simulations.start(ctxFor(req, input.projectId), input.scenario);
    await audit(req, {
      action: 'simulation.start',
      targetType: 'project',
      targetId: input.projectId,
      metadata: { scenario: input.scenario },
    });
    res.json({ data: result });
  };

  const stop: RequestHandler = async (req, res) => {
    const input = parseInput(simulationProjectSchema, req.body);
    const result = await simulations.stop(ctxFor(req, input.projectId));
    await audit(req, { action: 'simulation.stop', targetType: 'project', targetId: input.projectId });
    res.json({ data: result });
  };

  const recover: RequestHandler = async (req, res) => {
    const input = parseInput(recoverSchema, req.body);
    const result = await simulations.recover(ctxFor(req, input.projectId), input.note);
    await audit(req, {
      action: 'simulation.recovery_approved',
      targetType: 'incident',
      targetId: result.incident.id,
      metadata: { projectId: input.projectId, scope: 'simulator-only' },
    });
    res.json({ data: result });
  };

  return { scenarios, state, start, stop, recover };
}

import type { RequestHandler } from 'express';
import { projectCreateSchema, projectUpdateSchema } from '@sentinel/shared';
import { orgContext } from '../middleware/auth.js';
import { audit } from '../services/audit.service.js';
import type { Services } from '../services/container.js';
import { parseInput } from '../utils/validation.js';

export function createProjectController({ projects }: Services) {
  const list: RequestHandler = async (req, res) => {
    const { organizationId } = orgContext(req);
    res.json({ data: await projects.list(organizationId) });
  };

  const get: RequestHandler<{ id: string }> = async (req, res) => {
    const { organizationId } = orgContext(req);
    res.json({ data: await projects.get(organizationId, req.params.id) });
  };

  const create: RequestHandler = async (req, res) => {
    const ctx = orgContext(req);
    const input = parseInput(projectCreateSchema, req.body);
    const project = await projects.create(ctx.organizationId, ctx.user.id, input);
    await audit(req, {
      action: 'project.create',
      targetType: 'project',
      targetId: project.id,
      metadata: { name: project.name },
    });
    res.status(201).json({ data: project });
  };

  const update: RequestHandler<{ id: string }> = async (req, res) => {
    const ctx = orgContext(req);
    const input = parseInput(projectUpdateSchema, req.body);
    const project = await projects.update(ctx.organizationId, req.params.id, input);
    await audit(req, {
      action: 'project.update',
      targetType: 'project',
      targetId: project.id,
      metadata: input,
    });
    res.json({ data: project });
  };

  const remove: RequestHandler<{ id: string }> = async (req, res) => {
    const ctx = orgContext(req);
    await projects.remove(ctx.organizationId, req.params.id);
    await audit(req, { action: 'project.delete', targetType: 'project', targetId: req.params.id });
    res.status(204).end();
  };

  return { list, get, create, update, remove };
}

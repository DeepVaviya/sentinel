import { Types } from 'mongoose';
import type { ProjectCreateInput, ProjectDTO, ProjectUpdateInput } from '@sentinel/shared';
import {
  Incident,
  IncidentEvent,
  IngestionKey,
  LiveIncident,
  MetricRollup,
  MetricSample,
  MonitoredService,
  Project,
  RequestSpan,
  SimulationSession,
  TelemetryBatch,
  TelemetryError,
} from '../models/index.js';
import { conflict, notFound } from '../utils/http-error.js';
import { slugify } from '../utils/slug.js';
import { toProjectDTO } from './mappers.js';
import type { SimulationManager } from './simulation/manager.js';

/** Every query is scoped by organization so projects stay isolated between tenants. */
export class ProjectService {
  constructor(private readonly simulations: SimulationManager) {}

  async findOwned(organizationId: string, projectId: string) {
    if (!Types.ObjectId.isValid(projectId)) throw notFound('Project');
    const project = await Project.findOne({ _id: projectId, organization: organizationId });
    if (!project) throw notFound('Project');
    return project;
  }

  private async uniqueSlug(organizationId: string, name: string, excludeId?: string) {
    const base = slugify(name);
    for (let i = 0; i < 50; i += 1) {
      const slug = i === 0 ? base : `${base}-${i + 1}`;
      const clash = await Project.exists({
        organization: organizationId,
        slug,
        ...(excludeId ? { _id: { $ne: excludeId } } : {}),
      });
      if (!clash) return slug;
    }
    throw conflict('Choose a more distinctive project name');
  }

  async list(organizationId: string): Promise<ProjectDTO[]> {
    const projects = await Project.find({ organization: organizationId }).sort({ createdAt: -1 });
    const counts = await Incident.aggregate<{ _id: Types.ObjectId; count: number }>([
      { $match: { organization: new Types.ObjectId(organizationId), isActive: true } },
      { $group: { _id: '$project', count: { $sum: 1 } } },
    ]);
    const countMap = new Map(counts.map((c) => [c._id.toString(), c.count]));
    return Promise.all(
      projects.map(async (p) => ({
        ...toProjectDTO(p),
        activeIncidentCount: countMap.get(p._id.toString()) ?? 0,
        simulation: await this.simulations.getState(organizationId, p._id.toString()),
      })),
    );
  }

  async get(organizationId: string, projectId: string): Promise<ProjectDTO> {
    const project = await this.findOwned(organizationId, projectId);
    return {
      ...toProjectDTO(project),
      activeIncidentCount: await Incident.countDocuments({ project: project._id, isActive: true }),
      simulation: await this.simulations.getState(organizationId, projectId),
    };
  }

  async create(
    organizationId: string,
    userId: string,
    input: Required<ProjectCreateInput>,
  ): Promise<ProjectDTO> {
    const project = await Project.create({
      organization: organizationId,
      name: input.name,
      slug: await this.uniqueSlug(organizationId, input.name),
      description: input.description,
      environment: input.environment,
      createdBy: userId,
    });
    return { ...toProjectDTO(project), activeIncidentCount: 0 };
  }

  async update(organizationId: string, projectId: string, input: ProjectUpdateInput): Promise<ProjectDTO> {
    const project = await this.findOwned(organizationId, projectId);
    if (input.name && input.name !== project.name) {
      project.name = input.name;
      project.slug = await this.uniqueSlug(organizationId, input.name, projectId);
    }
    if (input.description !== undefined) project.description = input.description;
    if (input.environment) project.environment = input.environment;
    await project.save();
    return this.get(organizationId, projectId);
  }

  /** Deletes the project and everything recorded for it. */
  async remove(organizationId: string, projectId: string): Promise<void> {
    const project = await this.findOwned(organizationId, projectId);
    this.simulations.forget(projectId);
    await Promise.all([
      MetricSample.deleteMany({ project: project._id }),
      IncidentEvent.deleteMany({ project: project._id }),
      Incident.deleteMany({ project: project._id }),
      SimulationSession.deleteMany({ project: project._id }),
      // Phase 3 live monitoring data and keys
      IngestionKey.deleteMany({ project: project._id }),
      MonitoredService.deleteMany({ project: project._id }),
      MetricRollup.deleteMany({ project: project._id }),
      TelemetryError.deleteMany({ project: project._id }),
      RequestSpan.deleteMany({ project: project._id }),
      TelemetryBatch.deleteMany({ project: project._id }),
      LiveIncident.deleteMany({ project: project._id }),
    ]);
    await project.deleteOne();
  }
}

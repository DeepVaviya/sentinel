import { Types, type QueryFilter } from 'mongoose';
import type { IncidentDTO, IncidentDetailDTO, IncidentQuery, Paginated } from '@sentinel/shared';
import { Incident, IncidentEvent, Project, type IncidentAttrs } from '../models/index.js';
import { notFound } from '../utils/http-error.js';
import { toIncidentDTO, toIncidentEventDTO } from './mappers.js';

async function projectNames(organizationId: string): Promise<Map<string, string>> {
  const projects = await Project.find({ organization: organizationId }).select('name');
  return new Map(projects.map((p) => [p._id.toString(), p.name]));
}

export async function listIncidents(
  organizationId: string,
  q: IncidentQuery,
): Promise<Paginated<IncidentDTO>> {
  const filter: QueryFilter<IncidentAttrs> = { organization: new Types.ObjectId(organizationId) };
  if (q.status?.length) filter.status = { $in: q.status };
  if (q.severity?.length) filter.severity = { $in: q.severity };
  if (q.projectId) filter.project = new Types.ObjectId(q.projectId);
  if (q.category) filter.category = q.category;
  if (q.from || q.to) {
    filter.detectedAt = {};
    if (q.from) filter.detectedAt.$gte = q.from;
    if (q.to) filter.detectedAt.$lte = q.to;
  }
  const [total, docs, names] = await Promise.all([
    Incident.countDocuments(filter),
    Incident.find(filter)
      .sort({ detectedAt: -1 })
      .skip((q.page - 1) * q.pageSize)
      .limit(q.pageSize)
      .select('-evidence'),
    projectNames(organizationId),
  ]);
  return {
    items: docs.map((d) => toIncidentDTO(d, names.get(d.project.toString()) ?? 'Deleted project')),
    page: q.page,
    pageSize: q.pageSize,
    total,
    totalPages: Math.max(1, Math.ceil(total / q.pageSize)),
  };
}

export async function getIncident(organizationId: string, incidentId: string): Promise<IncidentDetailDTO> {
  if (!Types.ObjectId.isValid(incidentId)) throw notFound('Incident');
  const incident = await Incident.findOne({ _id: incidentId, organization: organizationId });
  if (!incident) throw notFound('Incident');
  const [project, events] = await Promise.all([
    Project.findById(incident.project).select('name'),
    IncidentEvent.find({ incident: incident._id }).sort({ at: 1, seq: 1 }).limit(500),
  ]);
  return {
    ...toIncidentDTO(incident, project?.name ?? 'Deleted project'),
    timeline: events.map(toIncidentEventDTO),
  };
}

export async function recentIncidents(organizationId: string, projectId: string | undefined, limit = 5) {
  const filter: QueryFilter<IncidentAttrs> = { organization: organizationId };
  if (projectId) filter.project = projectId;
  const [docs, names] = await Promise.all([
    Incident.find(filter).sort({ detectedAt: -1 }).limit(limit).select('-evidence'),
    projectNames(organizationId),
  ]);
  return docs.map((d) => toIncidentDTO(d, names.get(d.project.toString()) ?? 'Deleted project'));
}

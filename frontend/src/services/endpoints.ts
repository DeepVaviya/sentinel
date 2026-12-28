import type {
  ChangePasswordInput,
  DashboardOverviewDTO,
  IncidentDetailDTO,
  IncidentDTO,
  LoginInput,
  ModelInfoDTO,
  Paginated,
  ProjectCreateInput,
  ProjectDTO,
  ProjectUpdateInput,
  RegisterInput,
  ScenarioId,
  SessionDTO,
  SimulationStateDTO,
  TimeRange,
  UpdateProfileInput,
  IngestionKeyDTO,
  IngestionKeySecretDTO,
  LiveCacheDTO,
  LiveDatabaseDTO,
  LiveEndpointsDTO,
  LiveEnvironment,
  LiveErrorsDTO,
  LiveIncidentDTO,
  CopilotReply,
  InvestigationDTO,
  IncidentDashboard,
  DashboardMetric,
  LiveMetricsDTO,
  LiveOverviewDTO,
  LiveQueuesDTO,
  LiveRange,
  LiveThresholdsDTO,
  MonitoredServiceDTO,
  RecentJourneyDTO,
  RequestJourneyDTO,
} from '@sentinel/shared';
import { api, ApiError } from './api';

export interface IncidentFilters {
  page?: number;
  pageSize?: number;
  status?: string[];
  severity?: string[];
  projectId?: string;
  category?: number;
  from?: string;
  to?: string;
}

export interface LiveFilters {
  projectId: string;
  range: LiveRange;
  environment?: LiveEnvironment | null;
  service?: string | null;
}

const liveQuery = (f: LiveFilters, extra: Record<string, string | undefined> = {}) => ({
  query: { projectId: f.projectId, range: f.range, environment: f.environment ?? undefined, service: f.service ?? undefined, ...extra },
});

/** LIVE monitoring API (real SDK telemetry). Never mixed with the simulation endpoints above. */
export const liveEndpoints = {
  environments: (projectId: string) => api<LiveEnvironment[]>('/monitoring/environments', { query: { projectId } }),
  overview: (f: LiveFilters) => api<LiveOverviewDTO>('/monitoring/overview', liveQuery(f)),
  services: (f: LiveFilters) => api<MonitoredServiceDTO[]>('/monitoring/services', liveQuery(f)),
  metrics: (f: LiveFilters) => api<LiveMetricsDTO>('/monitoring/metrics', liveQuery(f)),
  endpoints: (f: LiveFilters) => api<LiveEndpointsDTO>('/monitoring/endpoints', liveQuery(f)),
  database: (f: LiveFilters) => api<LiveDatabaseDTO>('/monitoring/database', liveQuery(f)),
  cache: (f: LiveFilters) => api<LiveCacheDTO>('/monitoring/cache', liveQuery(f)),
  queues: (f: LiveFilters) => api<LiveQueuesDTO>('/monitoring/queues', liveQuery(f)),
  errors: (f: LiveFilters, kind?: 'error' | 'log') => api<LiveErrorsDTO>('/monitoring/errors', liveQuery(f, { kind })),
  recentJourneys: (f: LiveFilters) => api<RecentJourneyDTO[]>('/monitoring/requests', liveQuery(f)),
  journey: (projectId: string, correlationId: string) =>
    api<RequestJourneyDTO>(`/monitoring/requests/${encodeURIComponent(correlationId)}`, { query: { projectId } }),
  incidents: (projectId: string, status?: 'open' | 'resolved') =>
    api<LiveIncidentDTO[]>('/monitoring/incidents', { query: { projectId, status } }),
  incident:(projectId:string,id:string)=>api<LiveIncidentDTO>(`/monitoring/incidents/${id}`,{query:{projectId}}),
  investigation:(projectId:string,id:string)=>api<InvestigationDTO>(`/monitoring/incidents/${id}/investigation`,{query:{projectId}}),
  dashboard:(projectId:string,id:string,metric:DashboardMetric,range:LiveRange)=>api<IncidentDashboard>(`/monitoring/incidents/${id}/dashboard`,{query:{projectId,metric,range}}),
  askCopilot: (projectId: string, incidentId: string, question: string, signal: AbortSignal, evidenceOnly = false) =>
    api<CopilotReply>(`/monitoring/incidents/${incidentId}/copilot`, {
      method: 'POST', body: {projectId, question, evidenceOnly}, signal,
    }),
  thresholds: () => api<LiveThresholdsDTO>('/monitoring/thresholds'),
  keys: (projectId: string) => api<IngestionKeyDTO[]>(`/projects/${projectId}/ingestion-keys`),
  createKey: (projectId: string, name: string) =>
    api<IngestionKeySecretDTO>(`/projects/${projectId}/ingestion-keys`, { method: 'POST', body: { name } }),
  revokeKey: (projectId: string, keyId: string) =>
    api<IngestionKeyDTO>(`/projects/${projectId}/ingestion-keys/${keyId}/revoke`, { method: 'POST' }),
  rotateKey: (projectId: string, keyId: string) =>
    api<IngestionKeySecretDTO>(`/projects/${projectId}/ingestion-keys/${keyId}/rotate`, { method: 'POST' }),
};

export const endpoints = {
  /** Returns null when not signed in. */
  me: async (): Promise<SessionDTO | null> => {
    try {
      return await api<SessionDTO>('/auth/me');
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return null;
      throw err;
    }
  },
  login: (body: LoginInput) => api<{ session: SessionDTO }>('/auth/login', { method: 'POST', body }),
  register: (body: RegisterInput) => api<{ session: SessionDTO }>('/auth/register', { method: 'POST', body }),
  logout: () => api<{ ok: true }>('/auth/logout', { method: 'POST' }),
  updateProfile: (body: UpdateProfileInput) => api<SessionDTO>('/auth/me', { method: 'PATCH', body }),
  changePassword: (body: ChangePasswordInput) =>
    api<{ ok: true; revokedSessions: number }>('/auth/change-password', { method: 'POST', body }),
  switchOrganization: (organizationId: string) =>
    api<SessionDTO>('/auth/session', { method: 'PATCH', body: { organizationId } }),

  model: () => api<ModelInfoDTO>('/model'),
  overview: (projectId: string | null, range: TimeRange) =>
    api<DashboardOverviewDTO>('/dashboard/overview', { query: { projectId, range } }),

  projects: () => api<ProjectDTO[]>('/projects'),
  project: (id: string) => api<ProjectDTO>(`/projects/${id}`),
  createProject: (body: ProjectCreateInput) => api<ProjectDTO>('/projects', { method: 'POST', body }),
  updateProject: (id: string, body: ProjectUpdateInput) =>
    api<ProjectDTO>(`/projects/${id}`, { method: 'PATCH', body }),
  deleteProject: (id: string) => api<void>(`/projects/${id}`, { method: 'DELETE' }),

  incidents: (filters: IncidentFilters) =>
    api<Paginated<IncidentDTO>>('/incidents', { query: { ...filters } }),
  incident: (id: string) => api<IncidentDetailDTO>(`/incidents/${id}`),
  acknowledgeIncident: (id: string) => api<IncidentDTO>(`/incidents/${id}/acknowledge`, { method: 'POST' }),

  startSimulation: (projectId: string, scenario: ScenarioId) =>
    api<SimulationStateDTO>('/simulations/start', { method: 'POST', body: { projectId, scenario } }),
  stopSimulation: (projectId: string) =>
    api<SimulationStateDTO>('/simulations/stop', { method: 'POST', body: { projectId } }),
  recover: (projectId: string, note = '') =>
    api<{ state: SimulationStateDTO; incident: IncidentDTO }>('/simulations/recover', {
      method: 'POST',
      body: { projectId, note },
    }),
};

export const queryKeys = {
  session: ['session'] as const,
  model: ['model'] as const,
  projects: ['projects'] as const,
  project: (id: string) => ['projects', id] as const,
  overview: (projectId: string | null, range: TimeRange) => ['overview', projectId, range] as const,
  incidents: (filters: IncidentFilters) => ['incidents', filters] as const,
  incident: (id: string) => ['incident', id] as const,
};

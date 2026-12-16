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

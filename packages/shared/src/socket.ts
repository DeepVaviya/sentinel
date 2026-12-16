import type { IncidentDTO, IncidentEventDTO, MetricSampleDTO, SimulationStateDTO } from './dto.js';

export type Ack<T> = (
  response: { ok: true; data: T } | { ok: false; error: { code: string; message: string } },
) => void;

export interface ProjectSnapshot {
  projectId: string;
  simulation: SimulationStateDTO;
  recentSamples: MetricSampleDTO[];
  activeIncident: IncidentDTO | null;
}

export interface ServerToClientEvents {
  'metrics:sample': (sample: MetricSampleDTO) => void;
  'simulation:state': (state: SimulationStateDTO) => void;
  'incident:created': (incident: IncidentDTO) => void;
  'incident:updated': (incident: IncidentDTO) => void;
  'incident:event': (event: IncidentEventDTO & { projectId: string }) => void;
  'session:revoked': () => void;
}

export interface ClientToServerEvents {
  'project:subscribe': (payload: { projectId: string }, ack: Ack<ProjectSnapshot>) => void;
  'project:unsubscribe': (payload: { projectId: string }) => void;
}

export const projectRoom = (projectId: string) => `project:${projectId}`;
export const organizationRoom = (organizationId: string) => `org:${organizationId}`;
export const sessionRoom = (sessionId: string) => `session:${sessionId}`;

/** Maximum samples kept in client chart buffers. */
export const LIVE_BUFFER_SIZE = 300;

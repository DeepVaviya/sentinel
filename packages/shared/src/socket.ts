import type { IncidentDTO, IncidentEventDTO, MetricSampleDTO, SimulationStateDTO } from './dto.js';
import type { LiveIncidentDTO, LiveServiceNotice, LiveTelemetryNotice } from './telemetry.js';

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
  'recovery:changed': (notice: { projectId: string }) => void;
  'metrics:sample': (sample: MetricSampleDTO) => void;
  'simulation:state': (state: SimulationStateDTO) => void;
  'incident:created': (incident: IncidentDTO) => void;
  'incident:updated': (incident: IncidentDTO) => void;
  'incident:event': (event: IncidentEventDTO & { projectId: string }) => void;
  'session:revoked': () => void;
  /** LIVE monitoring (Phase 3): never mixed with the simulation events above. Throttled per project. */
  'live:telemetry': (notice: LiveTelemetryNotice) => void;
  'live:service': (notice: LiveServiceNotice) => void;
  'live:incident': (incident: LiveIncidentDTO) => void;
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

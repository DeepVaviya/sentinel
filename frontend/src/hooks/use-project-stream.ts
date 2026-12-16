import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  LIVE_BUFFER_SIZE,
  type IncidentDTO,
  type IncidentEventDTO,
  type MetricSampleDTO,
  type SimulationStateDTO,
} from '@sentinel/shared';
import { socketManager } from '@/services/socket';
import { appendBounded, mergeBounded } from '@/utils/buffer';

export interface LiveEvent {
  id: string;
  at: string;
  kind: 'incident' | 'state' | 'info';
  tone: 'neutral' | 'accent' | 'warning' | 'critical';
  message: string;
  incidentId?: string;
}

const MAX_EVENTS = 60;
const sampleKey = (s: MetricSampleDTO) => s.ts;

function toneFor(type: IncidentEventDTO['type']): LiveEvent['tone'] {
  if (type === 'detected' || type === 'opened') return 'critical';
  if (type === 'verification_reset' || type === 'prediction_changed' || type === 'monitoring_paused')
    return 'warning';
  if (type === 'resolved' || type === 'recovery_approved') return 'accent';
  return 'neutral';
}

/**
 * Live state for one project over the shared socket: bounded sample buffer, simulation state, active
 * incident and a live event feed. Snapshots on (re)subscribe re-synchronise everything.
 */
export function useProjectStream(projectId: string | null | undefined) {
  const qc = useQueryClient();
  const [samples, setSamples] = useState<MetricSampleDTO[]>([]);
  const [simulation, setSimulation] = useState<SimulationStateDTO | null>(null);
  const [incident, setIncident] = useState<IncidentDTO | null>(null);
  const [events, setEvents] = useState<LiveEvent[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [synced, setSynced] = useState(false);
  const [streamProject, setStreamProject] = useState(projectId);

  // Reset during render when the project changes (React's recommended pattern, no extra effect pass).
  if (streamProject !== projectId) {
    setStreamProject(projectId);
    setSamples([]);
    setSimulation(null);
    setIncident(null);
    setEvents([]);
    setError(null);
    setSynced(false);
  }

  useEffect(() => {
    if (!projectId) return undefined;

    const pushEvent = (e: LiveEvent) =>
      setEvents((prev) => (prev.some((p) => p.id === e.id) ? prev : [e, ...prev].slice(0, MAX_EVENTS)));

    const offs = [
      socketManager.on('metrics:sample', (s) => {
        if (s.projectId === projectId)
          setSamples((prev) => appendBounded(prev, s, LIVE_BUFFER_SIZE, sampleKey));
      }),
      socketManager.on('simulation:state', (s) => {
        if (s.projectId !== projectId) return;
        setSimulation((prev) => {
          if (prev && prev.running !== s.running) {
            pushEvent({
              id: `state-${s.sessionId ?? prev.sessionId}-${s.running}`,
              at: new Date().toISOString(),
              kind: 'state',
              tone: 'neutral',
              message: s.running ? 'Simulation started' : 'Simulation stopped',
            });
          }
          if (prev && prev.running && s.running && prev.scenario !== s.scenario) {
            pushEvent({
              id: `scenario-${s.sessionId}-${s.scenario}-${s.lastSampleAt}`,
              at: new Date().toISOString(),
              kind: 'state',
              tone: s.scenario === 0 ? 'accent' : 'warning',
              message:
                s.scenario === 0
                  ? 'Simulator reset to healthy conditions'
                  : 'Fault injected into the simulator',
            });
          }
          return s;
        });
      }),
      socketManager.on('incident:created', (i) => {
        if (i.projectId === projectId) setIncident(i);
      }),
      socketManager.on('incident:updated', (i) => {
        if (i.projectId !== projectId) return;
        setIncident(i);
        qc.setQueryData(['incident', i.id], (old: unknown) => (old ? { ...(old as object), ...i } : old));
      }),
      socketManager.on('incident:event', (e) => {
        if (e.projectId !== projectId) return;
        pushEvent({
          id: e.id,
          at: e.at,
          kind: 'incident',
          tone: toneFor(e.type),
          message: e.message,
          incidentId: e.incidentId,
        });
      }),
    ];

    const unwatch = socketManager.watchProject(
      projectId,
      (snap) => {
        setSamples((prev) => mergeBounded(snap.recentSamples, prev, LIVE_BUFFER_SIZE, sampleKey));
        setSimulation(snap.simulation);
        setIncident(snap.activeIncident);
        setError(null);
        setSynced(true);
      },
      (message) => setError(message),
    );

    return () => {
      offs.forEach((off) => off());
      unwatch();
    };
  }, [projectId, qc]);

  return { samples, simulation, incident, events, error, synced, latest: samples.at(-1) ?? null };
}

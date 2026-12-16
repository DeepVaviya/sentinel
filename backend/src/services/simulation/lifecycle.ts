import {
  DETECTION_STREAK,
  VERIFICATION_STREAK,
  type IncidentStatus,
  type MonitorPhase,
} from '@sentinel/shared';

/**
 * Pure incident lifecycle state machine. It consumes one model prediction (class index) at a time
 * and returns the next state plus the side effects the caller must persist. It never sees the
 * injected simulator scenario, only predictions.
 *
 *   MONITORING -> ANOMALY_DETECTED -> INCIDENT_OPEN -> INVESTIGATING (operator)
 *     -> RECOVERY_APPROVED (operator) -> VERIFYING -> RESOLVED
 */
export interface LifecycleState {
  /** Status of the project's active incident, or null when none is active. */
  incidentStatus: IncidentStatus | null;
  incidentClass: number | null;
  abnormalClass: number | null;
  abnormalStreak: number;
  healthyStreak: number;
  /** Last class recorded on the active incident's timeline, to note prediction changes once. */
  lastNotedClass: number | null;
  justResolved: boolean;
}

export type LifecycleAction =
  | { type: 'open'; classIndex: number }
  | { type: 'prediction_changed'; from: number | null; to: number }
  | { type: 'start_verification' }
  | { type: 'verification_sample'; count: number }
  | { type: 'verification_reset'; classIndex: number }
  | { type: 'resolve' };

export const initialLifecycle = (): LifecycleState => ({
  incidentStatus: null,
  incidentClass: null,
  abnormalClass: null,
  abnormalStreak: 0,
  healthyStreak: 0,
  lastNotedClass: null,
  justResolved: false,
});

export function lifecycleFromIncident(
  incident: { status: IncidentStatus; category: number } | null,
): LifecycleState {
  if (!incident || incident.status === 'resolved') return initialLifecycle();
  return {
    ...initialLifecycle(),
    incidentStatus: incident.status,
    incidentClass: incident.category,
    lastNotedClass: incident.category,
  };
}

export function step(
  prev: LifecycleState,
  classIndex: number,
): { next: LifecycleState; actions: LifecycleAction[] } {
  const next: LifecycleState = { ...prev, justResolved: false };
  const actions: LifecycleAction[] = [];
  const healthy = classIndex === 0;

  if (next.incidentStatus === null) {
    if (healthy) {
      next.abnormalClass = null;
      next.abnormalStreak = 0;
    } else {
      next.abnormalStreak = classIndex === next.abnormalClass ? next.abnormalStreak + 1 : 1;
      next.abnormalClass = classIndex;
      if (next.abnormalStreak >= DETECTION_STREAK) {
        actions.push({ type: 'open', classIndex });
        next.incidentStatus = 'open';
        next.incidentClass = classIndex;
        next.lastNotedClass = classIndex;
        next.abnormalStreak = 0;
        next.abnormalClass = null;
      }
    }
    return { next, actions };
  }

  if (next.incidentStatus === 'open' || next.incidentStatus === 'investigating') {
    if (classIndex !== next.lastNotedClass) {
      actions.push({ type: 'prediction_changed', from: next.lastNotedClass, to: classIndex });
      next.lastNotedClass = classIndex;
    }
    return { next, actions };
  }

  if (next.incidentStatus === 'recovery_approved') {
    actions.push({ type: 'start_verification' });
    next.incidentStatus = 'verifying';
    next.healthyStreak = 0;
  }

  if (next.incidentStatus === 'verifying') {
    if (healthy) {
      next.healthyStreak += 1;
      actions.push({ type: 'verification_sample', count: next.healthyStreak });
      if (next.healthyStreak >= VERIFICATION_STREAK) {
        actions.push({ type: 'resolve' });
        return { next: { ...initialLifecycle(), justResolved: true }, actions };
      }
    } else {
      if (next.healthyStreak > 0) actions.push({ type: 'verification_reset', classIndex });
      next.healthyStreak = 0;
    }
  }
  return { next, actions };
}

export function phaseOf(state: LifecycleState): MonitorPhase {
  switch (state.incidentStatus) {
    case 'open':
      return 'incident_open';
    case 'investigating':
      return 'investigating';
    case 'recovery_approved':
      return 'recovery_approved';
    case 'verifying':
      return 'verifying';
    default:
      if (state.justResolved) return 'resolved';
      return state.abnormalStreak > 0 ? 'anomaly_detected' : 'monitoring';
  }
}

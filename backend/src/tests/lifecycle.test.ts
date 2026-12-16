import { describe, expect, it } from 'vitest';
import { initialLifecycle, phaseOf, step, type LifecycleState } from '../services/simulation/lifecycle.js';

function run(state: LifecycleState, classes: number[]) {
  const actions: string[] = [];
  let s = state;
  for (const c of classes) {
    const r = step(s, c);
    s = r.next;
    actions.push(...r.actions.map((a) => a.type));
  }
  return { state: s, actions };
}

describe('incident lifecycle state machine', () => {
  it('opens only after three consecutive matching abnormal predictions', () => {
    const a = run(initialLifecycle(), [1, 1]);
    expect(a.actions).toEqual([]);
    expect(phaseOf(a.state)).toBe('anomaly_detected');
    const b = run(a.state, [1]);
    expect(b.actions).toEqual(['open']);
    expect(phaseOf(b.state)).toBe('incident_open');
  });

  it('resets the streak on a different or healthy prediction', () => {
    expect(run(initialLifecycle(), [1, 1, 2, 1, 1]).actions).toEqual([]);
    expect(run(initialLifecycle(), [3, 3, 0, 3, 3]).actions).toEqual([]);
  });

  it('never opens a second incident while one is active', () => {
    const { actions } = run(initialLifecycle(), [2, 2, 2, 2, 2, 2, 2, 2, 2]);
    expect(actions.filter((a) => a === 'open')).toHaveLength(1);
  });

  it('records prediction changes once per change while open', () => {
    const { actions } = run(initialLifecycle(), [1, 1, 1, 1, 3, 3, 1]);
    expect(actions).toEqual(['open', 'prediction_changed', 'prediction_changed']);
  });

  it('verifies recovery with three consecutive healthy predictions', () => {
    let s = run(initialLifecycle(), [1, 1, 1]).state;
    s = { ...s, incidentStatus: 'recovery_approved' };
    const r = run(s, [0, 0, 1, 0, 0, 0]);
    expect(r.actions).toEqual([
      'start_verification',
      'verification_sample',
      'verification_sample',
      'verification_reset',
      'verification_sample',
      'verification_sample',
      'verification_sample',
      'resolve',
    ]);
    expect(phaseOf(r.state)).toBe('resolved');
    expect(phaseOf(step(r.state, 0).next)).toBe('monitoring');
  });

  it('does not resolve before recovery is approved, even when healthy', () => {
    const s = run(initialLifecycle(), [1, 1, 1]).state;
    const r = run(s, [0, 0, 0, 0]);
    expect(r.actions).not.toContain('resolve');
    expect(r.state.incidentStatus).toBe('open');
  });
});

import { describe, expect, it } from 'vitest';
import { evaluation, summarize } from './evaluation';
import snapshot from './phase6c.json';

const recorded = evaluation.parse(snapshot);
const trial = {
  actual: 1,
  previous: [1, 1, 1],
  candidate: [2, 1, 1],
  review: [false, true, false],
  durationMs: [3900, 4100, 4200],
};
describe('offline evaluation', () => {
  it('reproduces the recorded Colab matrix and counts at most one alarm per healthy trial', () => {
    const m = summarize(recorded, 'candidate');
    expect(m.matrix).toEqual([
      [9, 0, 3, 0, 0],
      [0, 18, 0, 0, 0],
      [0, 1, 17, 0, 0],
      [0, 0, 0, 18, 0],
    ]);
    expect(m.correct).toBe(62);
    expect(summarize(recorded, 'previous').correct).toBe(49);
    expect(m.falseAlarms).toBe(2);
    expect(m.alarmsPerHour).toBeCloseTo(7200000 / m.healthyMs);
    expect(m.detected).toBe(18);
    expect(m.healthyRuns).toBe(4);
  });
  it('counts unknowns in raw denominators and measures time through the first correct window', () => {
    const d = { ...recorded, runs: [trial] };
    expect(summarize(d, 'candidate').meanDelay).toBeCloseTo(8);
    expect(summarize(d, 'review')).toMatchObject({
      unknown: 1,
      correct: 1,
      windows: 3,
      meanDelay: 12.2,
      alarmsPerHour: null,
    });
    const noHit = summarize({ ...d, runs: [{ ...trial, review: [true, true, true] }] }, 'review');
    expect(noHit).toMatchObject({ unknown: 3, detected: 0, meanDelay: null, faults: 1 });
  });
  it('rejects malformed files and accepts valid offline trials without mutating the baseline', () => {
    expect(
      evaluation.parse({ ...recorded, phase: '6D', baseline: 'Phase 6C', runs: [trial] }).runs,
    ).toHaveLength(1);
    for (const patch of [
      { actual: 4 },
      { durationMs: [4, 0, 4] },
      { previous: [0, 1] },
      { candidate: [-1, 1, 1] },
      { extra: 1 },
    ])
      expect(evaluation.safeParse({ ...recorded, runs: [{ ...trial, ...patch }] }).success).toBe(false);
    expect(recorded.runs.length).toBe(22);
  });
});

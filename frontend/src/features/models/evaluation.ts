import { z } from 'zod';

const label = z.number().int().min(0).max(3);
const run = z.strictObject({
  actual: label,
  durationMs: z.array(z.number().positive().max(60000)).length(3),
  previous: z.array(label).length(3),
  candidate: z.array(label).length(3),
  review: z.array(z.boolean()).length(3),
});

export const evaluation = z.strictObject({
  schema: z.literal('sentinel-evaluation-v1'),
  phase: z.enum(['6C', '6D']),
  model: z.enum(['Extra trees', 'Random forest', 'Logistic']),
  baseline: z.enum(['Pilot forest', 'Phase 6C']),
  runs: z.array(run).min(1).max(250),
});
export type Evaluation = z.infer<typeof evaluation>;
export type Mode = 'previous' | 'candidate' | 'review';
export const conditions = ['Healthy', 'Database delay', 'CPU load', 'Cache misses'];

// Each trial starts a new episode. Only the first correct alarm in a fault trial
// contributes to detection delay. Abstentions stay in every applicable denominator.
export function summarize(data: Evaluation, mode: Mode) {
  const matrix = conditions.map(() => [0, 0, 0, 0, 0]);
  let correct = 0,
    healthyMs = 0,
    healthyRuns = 0,
    falseAlarms = 0,
    unknown = 0;
  const delays: number[] = [];
  for (const trial of data.runs) {
    let elapsed = 0,
      detected = false,
      alarm = false;
    const guesses = mode === 'previous' ? trial.previous : trial.candidate;
    guesses.forEach((raw, i) => {
      elapsed += trial.durationMs[i]!;
      const prediction = mode === 'review' && trial.review[i] ? 4 : raw;
      matrix[trial.actual]![prediction]!++;
      if (prediction === 4) unknown++;
      else if (prediction !== 0) alarm = true;
      if (trial.actual !== prediction) return;
      correct++;
      if (trial.actual && !detected) {
        delays.push(elapsed / 1000);
        detected = true;
      }
    });
    if (trial.actual === 0) {
      healthyRuns++;
      healthyMs += elapsed;
      if (alarm) falseAlarms++;
    }
  }
  const windows = data.runs.length * 3;
  const faults = data.runs.length - healthyRuns;
  return {
    matrix,
    correct,
    windows,
    unknown,
    faults,
    healthyRuns,
    healthyMs,
    falseAlarms,
    alarmsPerHour: healthyMs ? (falseAlarms * 3600000) / healthyMs : null,
    detected: delays.length,
    meanDelay: delays.length ? delays.reduce((s, x) => s + x, 0) / delays.length : null,
  };
}

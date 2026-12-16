import { sample } from '@sentinel/ml';
import type { ScenarioId, Severity, MetricSnapshot } from '@sentinel/shared';

export interface GeneratedTelemetry {
  /** Model features: [database ms, worker CPU %, cache miss %] */
  x: [number, number, number];
  responseMs: number;
  errorRatePct: number;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/**
 * Error rate is not produced by the v0.1 generator, so it is derived consistently from the simulated
 * checkout latency: requests slower than ~250 ms start timing out. It is displayed, never fed to the model.
 */
export function deriveErrorRate(responseMs: number, random: () => number): number {
  const base = 0.15 + Math.max(0, responseMs - 250) / 30;
  return Math.round(clamp(base + (random() - 0.5) * 0.2, 0, 100) * 100) / 100;
}

/** Generates one sample with the unchanged v0.1 generator and keeps model features within valid ranges. */
export function generateTelemetry(scenario: ScenarioId, random: () => number): GeneratedTelemetry {
  const s = sample(scenario, random);
  const x: [number, number, number] = [Math.max(0, s.x[0]), clamp(s.x[1], 0, 100), clamp(s.x[2], 0, 100)];
  const responseMs = Math.max(1, s.ms);
  return { x, responseMs, errorRatePct: deriveErrorRate(responseMs, random) };
}

/** Rule-based severity from the user-facing impact (latency) at detection time. */
export function severityFor(snapshot: MetricSnapshot | null): Severity {
  const ms = snapshot?.responseMs ?? 0;
  if (ms >= 600) return 'critical';
  if (ms >= 350) return 'high';
  if (ms >= 200) return 'medium';
  return 'low';
}

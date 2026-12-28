import type { LiveAssessment } from '@sentinel/shared';
import type { Classifier, Inputs } from './catalog-model.js';

export interface CatalogSamples {
  dbOps: number;
  dbMean?: number;
  dbAt?: number;
  cpuAvg: number | null;
  systemSamples: number;
  systemAt?: number;
  cpuHistory?: { at: number; cpu: number }[];
  cacheAt?: number;
  hits?: number;
  misses?: number;
}

const names = ['Healthy', 'Database slowdown', 'CPU pressure', 'Cache misses'] as const;
// Frozen with the Phase 6D model. These are experimental scores, not incident probabilities.
const healthy = [11.1450004578, 9.7419996262, 0];
const upper = [372.1174926758, 68.6374969482, 125];

// Never allow a wedged native session to accumulate calls across monitor passes.
const busy = new WeakSet<Classifier>();
async function boundedScore(model: Classifier, inputs: Inputs) {
  if (busy.has(model)) throw Error('Catalog session still running');
  busy.add(model);
  let timer: NodeJS.Timeout | undefined;
  try {
    const request = Promise.resolve()
      .then(() => model.score(inputs))
      .finally(() => busy.delete(model));
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(Error('Catalog timeout')), 250);
    });
    return await Promise.race([request, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

export function uncertain(now: number, reason: string): LiveAssessment {
  return { at: new Date(now).toISOString(), engine: 'rules', label: 'Unknown', reason };
}

export async function assess(
  model: Classifier | undefined,
  samples: CatalogSamples | undefined,
  now: number,
  freshness: number,
  conflict?: string,
): Promise<LiveAssessment> {
  const unknown = (reason: string) => uncertain(now, reason);
  if (!model) return unknown('Catalog model unavailable. Rule evaluation continues.');
  if (!samples) return unknown('No catalog measurements in this window.');
  const { dbMean, cpuAvg, hits, misses, dbAt, systemAt, cacheAt } = samples;
  const fresh = (at?: number) => at !== undefined && at <= now && now - at <= freshness;
  if (![dbAt, systemAt, cacheAt].every(fresh))
    return unknown('Missing or stale database, CPU or cache measurements.');
  if (
    dbMean == null ||
    cpuAvg == null ||
    hits == null ||
    misses == null ||
    samples.dbOps < 3 ||
    samples.systemSamples < 3 ||
    hits + misses < 3
  )
    return unknown('Need at least three DB operations, CPU samples and cache lookups each.');
  const inputs: Inputs = [dbMean, cpuAvg, (100 * misses) / (hits + misses)];
  if (inputs.some((x) => !Number.isFinite(x) || x < 0) || hits < 0 || misses < 0 || cpuAvg > 100)
    return unknown('Invalid catalog measurements.');
  if (inputs.some((x, i) => x > upper[i]!))
    return unknown('Outside the measured model range. Use rule evidence.');
  try {
    const raw = await boundedScore(model, inputs);
    if (
      raw.length !== 4 ||
      raw.some((n) => !Number.isFinite(n) || n < 0) ||
      Math.abs(raw.reduce((s, x) => s + x, 0) - 1) > 1e-4
    )
      return unknown('Invalid model output. Using rules.');
    const scaled = raw.map((x) => Math.max(1e-6, x) ** (1 / 0.75));
    const confidence = Math.max(...scaled) / scaled.reduce((s, x) => s + x, 0);
    const label = names[scaled.indexOf(Math.max(...scaled))]!;
    const last = samples.cpuHistory?.slice(-3) ?? [];
    const abrupt =
      last.length === 3 &&
      last.every(
        (v, i) => fresh(v.at) && (!i || (v.at > last[i - 1]!.at && v.at - last[i - 1]!.at <= 20000)),
      ) &&
      last[0]!.cpu > healthy[1]! &&
      last[1]!.cpu > healthy[1]! &&
      last[2]!.cpu <= healthy[1]!;
    let reason = '';
    if (label === 'Healthy' && conflict) reason = 'Conflicting telemetry. ' + conflict;
    else if (label === 'Healthy' && abrupt)
      reason = 'CPU just fell after two elevated readings. Await another sample.';
    else if (confidence < 0.7) reason = 'Score below the 70% review threshold.';
    else if (label !== 'Healthy' && inputs.every((x, i) => x <= healthy[i]!))
      reason = 'Measurements overlap healthy catalog traffic.';
    return {
      at: new Date(now).toISOString(),
      engine: model.engine,
      inputs,
      confidence,
      label: reason ? 'Unknown' : label,
      reason: reason || 'Experimental catalog estimate from service-level averages.',
    };
  } catch {
    return unknown('Inference failed. Using rule evidence.');
  }
}

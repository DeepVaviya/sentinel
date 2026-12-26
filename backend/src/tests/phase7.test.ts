import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ObservedSpan, ObservedTrace } from '@sentinel/shared';
import { LiveIncident } from '../models/index.js';
import { processAnalysis } from '../services/live/analysis-jobs.js';
import { assess, type CatalogSamples } from '../services/live/assessment.js';
import { loadCatalogModel, type Classifier } from '../services/live/catalog-model.js';
import { enrich, initialAnalysis } from '../services/live/diagnosis.js';
import * as evidence from '../services/observability/evidence.js';
import { RealtimeHub } from '../services/realtime.js';

const now = 1800000000000;
const service = 'shopsphere-product-service';
const samples: CatalogSamples = {
  cpuAvg: 5,
  dbOps: 20,
  dbMean: 5,
  hits: 20,
  misses: 0,
  systemSamples: 3,
  dbAt: now,
  systemAt: now,
  cacheAt: now,
};
const portable = () =>
  loadCatalogModel(() => {
    throw Error('Native runtime unavailable');
  });
const sdk = (scores: number[]): Classifier => ({ engine: 'portable', score: async () => scores });
const seed = () => initialAnalysis(now, { rule: 'slow_api', unit: 'ms', value: 1700, samples: 30 }, [], 0, 0);

afterEach(() => vi.restoreAllMocks());
describe('live catalog evidence', () => {
  it('loads the pinned forest and flags both falling CPU sequences without looking ahead', async () => {
    const model = await portable();
    expect(model.engine).toBe('portable');
    for (const [history, dbMean, confidence] of [
      [[13.258, 14.812, 7.815], 5.032, 0.95748373],
      [[11.692, 10.928, 3.514], 4.976, 0.9637023],
    ] as const) {
      const input = {
        ...samples,
        dbMean,
        cpuAvg: history[2],
        cpuHistory: history.map((cpu, i) => ({ cpu, at: now - (2 - i) * 4000 })),
      };
      const decision = await assess(model, input, now, 45000);
      expect(decision.label).toBe('Unknown');
      expect(decision.confidence).toBeCloseTo(confidence, 5);
      expect(decision.reason).toMatch(/two elevated/);
      expect((await assess(model, { ...input, cpuHistory: [] }, now, 45000)).label).toBe('Healthy');
    }
  });
  it('handles missing, sparse, stale and invalid signals without imputing zeros', async () => {
    const model = sdk([1, 0, 0, 0]);
    const score = vi.spyOn(model, 'score');
    for (const partial of [
      { cpuAvg: null },
      { dbMean: NaN },
      { hits: 0 },
      { hits: undefined },
      { systemSamples: 2 },
      { cacheAt: now - 45001 },
      { dbAt: now + 1 },
      { dbMean: 999 },
      { misses: -1 },
    ])
      expect((await assess(model, { ...samples, ...partial }, now, 45000)).label).toBe('Unknown');
    expect(score).not.toHaveBeenCalled();
  });
  it('abstains for weak scores, overlapping values and contradictory evidence', async () => {
    expect((await assess(sdk([0.4, 0.3, 0.2, 0.1]), samples, now, 45000)).reason).toMatch(/threshold/);
    expect((await assess(sdk([0, 0, 1, 0]), samples, now, 45000)).reason).toMatch(/overlap/);
    expect((await assess(sdk([1, 0, 0, 0]), samples, now, 45000, 'DB failure')).reason).toMatch(/DB failure/);
    expect((await assess(sdk([0, 1, 0, 0]), { ...samples, dbMean: 80 }, now, 45000)).label).toBe(
      'Database slowdown',
    );
  });
  it('survives an unavailable or failing session and malformed model output', async () => {
    for (const model of [
      undefined,
      sdk([NaN, 0, 0, 0]),
      sdk([0, 0, 0, 0]),
      {
        ...sdk([]),
        score: async () => {
          throw Error('fault');
        },
      },
    ]) {
      expect(await assess(model, samples, now, 45000)).toMatchObject({ engine: 'rules', label: 'Unknown' });
    }
  });
  it('bounds a stalled inference and prevents an unbounded backlog', async () => {
    const score = vi.fn(() => new Promise<number[]>(() => {}));
    const model: Classifier = { engine: 'onnxruntime', score };
    expect((await assess(model, samples, now, 45000)).engine).toBe('rules');
    expect((await assess(model, samples, now, 45000)).engine).toBe('rules');
    expect(score).toHaveBeenCalledOnce();
  });
  it('uses the ONNX session contract with ordered float inputs and closes it', async () => {
    const release = vi.fn(async () => undefined);
    const run = vi.fn(async () => ({ probs: { data: [0, 1, 0, 0] } }));
    const model = await loadCatalogModel(() => ({
      Tensor: class {
        constructor(
          readonly type: string,
          readonly values: Float32Array,
          readonly shape: number[],
        ) {}
      },
      InferenceSession: {
        create: async () => ({ run, release, inputNames: ['input'], outputNames: ['labels', 'probs'] }),
      },
    }));
    expect(model.engine).toBe('onnxruntime');
    await assess(model, { ...samples, dbMean: 55, hits: 15, misses: 5 }, now, 45000);
    expect(run).toHaveBeenCalledWith({
      input: expect.objectContaining({ values: new Float32Array([55, 5, 25]), shape: [1, 3] }),
    });
    await model.close?.();
    expect(release).toHaveBeenCalledOnce();
  });
});

const span = (id: string, parent: string, name: string, other: Partial<ObservedSpan> = {}): ObservedSpan => ({
  service: name,
  id,
  parent,
  name: 'GET /products',
  ms: 800,
  start: now - 1000,
  failed: false,
  attributes: { 'deployment.environment.name': 'development' },
  ...other,
});
function trace(): ObservedTrace {
  return {
    id: '1'.repeat(32),
    name: 'request',
    service,
    start: now - 1000,
    ms: 800,
    errors: 1,
    spans: [
      span('a', '', 'shopsphere-gateway'),
      span('b', 'a', service),
      span('c', 'b', service, {
        failed: true,
        attributes: { 'deployment.environment.name': 'development', 'db.system.name': 'mongodb' },
      }),
      span('d', 'b', 'shopsphere-payment-service', {
        attributes: { 'deployment.environment.name': 'production' },
      }),
      span('e', 'b', 'shopsphere-cart-service', { start: now + 10000 }),
    ],
  };
}
describe('incident hypotheses', () => {
  it('ranks slow, failing outgoing dependencies without leaking other environments or future spans', () => {
    const scoped = evidence.incidentTraces([trace()], service, 'development', now - 120000, now);
    const analysis = enrich(seed(), service, scoped);
    expect(analysis.causes.map((c) => c.target)).toEqual(['MongoDB', 'Request latency']);
    expect(analysis.causes[0]!.evidence[0]).toContain('1/1');
    expect(evidence.incidentTraces([trace()], service, 'production', 0, now)).toEqual([]);
  });
  it('walks downstream to the database, excluding unrelated sibling dependencies', () => {
    const t = trace();
    t.spans = t.spans.slice(0, 3);
    t.spans.push(
      span('r', 'none', 'shopsphere-cart-service', {
        failed: true,
        attributes: { 'db.system.name': 'redis' },
      }),
    );
    const enriched = enrich(seed(), 'shopsphere-gateway', [t]);
    expect(enriched.causes[0]!.target).toBe('MongoDB');
    expect(enriched.causes[0]!.evidence[0]).toContain(
      'shopsphere-gateway → shopsphere-product-service → MongoDB',
    );
    expect(enriched.causes.some((x) => x.target === 'Redis')).toBe(false);
  });
  it('keeps dependency evidence when traces are missing, without manufacturing a cause', () => {
    const initial = initialAnalysis(
      now,
      { rule: 'error_rate', value: 90, unit: '%', samples: 10 },
      ['Redis disconnected'],
      0,
      4,
    );
    const result = enrich(initial, service, undefined);
    expect(result.state).toBe('limited');
    expect(result.causes[0]).toMatchObject({
      target: 'Redis',
      evidence: ['Redis disconnected', '4 cache errors'],
    });
    expect(initial.state).toBe('pending');
    expect(enrich(initial, service, []).note).toMatch(/No matching/);
  });
  it('rejects untrusted IDs and ignores completed or cross-project jobs', async () => {
    const db = vi.spyOn(LiveIncident, 'findOne').mockReturnValue({ lean: async () => null } as never);
    const rt = new RealtimeHub();
    await processAnalysis({ id: 'malformed', project: 'abc' }, rt);
    expect(db).not.toHaveBeenCalled();
    await processAnalysis({ id: '1'.repeat(24), project: '2'.repeat(24) }, rt);
    expect(db).toHaveBeenCalledWith({
      _id: '1'.repeat(24),
      project: '2'.repeat(24),
      source: 'LIVE',
      'analysis.state': 'pending',
    });
  });
  it('commits at most one enrichment without modifying incident status or history', async () => {
    const task = { id: '1'.repeat(24), project: '2'.repeat(24) };
    const row = { service, environment: 'development', analysis: seed(), openedAt: new Date(now) };
    vi.spyOn(LiveIncident, 'findOne').mockReturnValue({ lean: async () => row } as never);
    vi.spyOn(evidence, 'capture').mockResolvedValue([trace()]);
    const write = vi.spyOn(LiveIncident, 'findOneAndUpdate').mockResolvedValue(null);
    const rt = new RealtimeHub();
    const emit = vi.spyOn(rt, 'toProject');
    await processAnalysis(task, rt);
    expect(write).toHaveBeenCalledWith(
      expect.objectContaining({ 'analysis.state': 'pending' }),
      { $set: { analysis: expect.objectContaining({ state: 'complete' }) } },
      { returnDocument: 'after' },
    );
    expect(emit).not.toHaveBeenCalled();
  });
});

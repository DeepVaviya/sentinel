import { randomUUID } from 'node:crypto';
import { Queue } from 'bullmq';
import { afterEach, expect, it, vi } from 'vitest';
import { logger } from '../config/logger.js';
import { LiveIncident, MetricRollup, MonitoredService } from '../models/index.js';
import { AnalysisJobs, processAnalysis } from '../services/live/analysis-jobs.js';
import { initialAnalysis } from '../services/live/diagnosis.js';
import { defaultThresholds } from '../services/live/monitor.js';
import * as evidence from '../services/observability/evidence.js';
import { registerUser, createProject, startTestApp } from './helpers.js';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

it('uses real rollups only for the bound catalog, keeps detection rule-based and preserves history', async () => {
  let now = Date.now();
  const thresholds = defaultThresholds();
  thresholds.evalIntervalMs = 120000;
  thresholds.rules.breachesToOpen = 1;
  const ctx = await startTestApp({ live: { clock: () => now, thresholds } });
  try {
    const owner = await registerUser(ctx.app);
    const outsider = await registerUser(ctx.app);
    const project = await createProject(owner, 'ShopSphere');
    const other = await createProject(owner, 'Other');
    vi.spyOn(evidence, 'binding').mockReturnValue(project.id);
    vi.spyOn(evidence, 'capture').mockResolvedValue([]);
    const fields = { organization: owner.organizationId, environment: 'development' } as const;
    const name = 'shopsphere-product-service';
    for (const id of [project.id, other.id]) {
      await MonitoredService.create({
        ...fields,
        project: id,
        name,
        firstSeenAt: new Date(now),
        lastHeartbeatAt: new Date(now),
      });
      const rollup = {
        ...fields,
        project: id,
        service: name,
        res: '10s',
        key: '_total',
        bucket: new Date(now - 1000),
        expireAt: new Date(now + 300000),
        m: { sampleAt: now - 1000 },
      };
      await MetricRollup.insertMany([
        { ...rollup, kind: 'db', c: 20, sum: 1600, max: 80 },
        { ...rollup, kind: 'cache', v: { hits: 20, misses: 0 } },
        { ...rollup, kind: 'system', v: { cpu: 15, n: 3, rss: 150000000 } },
      ]);
    }
    ctx.services.live.start();
    const read = async (id: string) =>
      (await ctx.services.liveQuery.services(owner.organizationId, { projectId: id, range: '15m' }))[0]!;
    await vi.waitFor(async () => {
      await ctx.services.live.evaluate();
      expect((await read(project.id)).assessment).toMatchObject({
        inputs: [80, 5, 0],
        label: 'Database slowdown',
      });
    });
    expect((await read(other.id)).assessment).toBeUndefined();
    expect(await LiveIncident.countDocuments()).toBe(0);
    await MetricRollup.updateOne({ project: project.id, kind: 'system' }, { $set: { 'v.cpu': 276 } });
    await ctx.services.live.evaluate();
    await vi.waitFor(async () =>
      expect(await LiveIncident.countDocuments({ 'analysis.state': 'limited' })).toBe(1),
    );
    const incident = await LiveIncident.findOne({ project: project.id }).lean();
    expect(incident).toMatchObject({
      rule: 'cpu_sustained',
      detectionMethod: 'RULE_BASED',
      status: 'open',
      analysis: { assessment: { label: 'Unknown' }, causes: [{ target: 'CPU pressure' }] },
    });
    const id = String(incident!._id);
    const query = ctx.services.liveQuery;
    expect((await query.incident(owner.organizationId, project.id, id)).analysis?.state).toBe('limited');
    await expect(query.incident(outsider.organizationId, project.id, id)).rejects.toThrow();
    await expect(query.incident(owner.organizationId, other.id, id)).rejects.toThrow();
    now += 70000;
    expect((await read(project.id)).assessment).toBeUndefined();
    expect((await query.incident(owner.organizationId, project.id, id)).analysis?.assessment?.label).toBe(
      'Unknown',
    );
  } finally {
    await ctx.close();
  }
});

// Opt in when the real local Redis is available. Each test owns its own random queue prefix.
it.runIf(process.env.TEST_ANALYSIS_REDIS === '1')(
  'replays a pending incident through BullMQ exactly once',
  async () => {
    const ctx = await startTestApp();
    const prefix = 'sentinel-test-' + randomUUID();
    vi.stubEnv('SENTINEL_ANALYSIS_QUEUE', 'true');
    const jobs = new AnalysisJobs(ctx.services.realtime, logger, prefix);
    const inspect = new Queue('sentinel-incident-analysis-v1', {
      prefix,
      connection: { host: '127.0.0.1', port: 6380, db: 9 },
    });
    try {
      const owner = await registerUser(ctx.app);
      const project = await createProject(owner, 'Job replay');
      const now = Date.now();
      const opened = await LiveIncident.create({
        organization: owner.organizationId,
        project: project.id,
        environment: 'development',
        service: 'shopsphere-product-service',
        rule: 'slow_api',
        status: 'resolved',
        openedAt: new Date(now - 1000),
        resolvedAt: new Date(now),
        threshold: 100,
        unit: 'ms',
        peakValue: 150,
        lastValue: 8,
        dedupeKey: randomUUID(),
        severity: 'warning',
        title: 'Resolved during restart',
        analysis: initialAnalysis(now, { rule: 'slow_api', unit: 'ms', value: 150, samples: 20 }, [], 0, 0),
      });
      const id = String(opened._id);
      const capture = vi.spyOn(evidence, 'capture').mockResolvedValue([]);
      jobs.start();
      await vi.waitFor(
        async () => {
          const job = await inspect.getJob(id);
          expect(job?.data).toEqual({ id, project: project.id });
          expect(await job?.getState()).toBe('completed');
        },
        { timeout: 8000 },
      );
      await processAnalysis({ id, project: project.id }, ctx.services.realtime);
      expect(capture).toHaveBeenCalledOnce();
      expect(await LiveIncident.findById(id).lean()).toMatchObject({
        status: 'resolved',
        lastValue: 8,
        analysis: { state: 'limited' },
      });
    } finally {
      await jobs.stop();
      await inspect.obliterate({ force: true });
      await inspect.close();
      await ctx.close();
    }
  },
);

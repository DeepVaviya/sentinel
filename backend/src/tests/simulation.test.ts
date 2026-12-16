import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { Incident, IncidentEvent, MetricSample, SimulationSession } from '../models/index.js';
import {
  API,
  addMember,
  createProject,
  registerUser,
  startTestApp,
  type TestContext,
  type TestUser,
} from './helpers.js';

let ctx: TestContext;
beforeAll(async () => {
  ctx = await startTestApp();
});
afterAll(async () => ctx.close());

const post = (u: TestUser, path: string, body: object) =>
  u.agent.post(`${API}${path}`).set('X-CSRF-Token', u.csrf).send(body);

async function tickUntil(projectId: string, done: () => Promise<boolean>, max = 25) {
  for (let i = 0; i < max; i += 1) {
    if (await done()) return i;
    await ctx.services.simulations.tick(projectId);
  }
  throw new Error('condition not reached');
}

describe('simulation lifecycle', () => {
  it('runs the full MONITORING -> RESOLVED lifecycle from real predictions', async () => {
    const owner = await registerUser(ctx.app);
    const project = await createProject(owner);
    const predictSpy = vi.spyOn(ctx.services.inference, 'predict');

    const started = await post(owner, '/simulations/start', { projectId: project.id, scenario: 0 }).expect(
      200,
    );
    expect(started.body.data).toMatchObject({ running: true, scenario: 0, phase: 'monitoring' });
    for (let i = 0; i < 5; i += 1) await ctx.services.simulations.tick(project.id);
    expect(await Incident.countDocuments({ project: project.id })).toBe(0);

    // The model only ever receives the 3-feature telemetry vector, never the scenario id.
    for (const call of predictSpy.mock.calls) {
      expect(call[0]).toHaveLength(3);
    }

    await post(owner, '/simulations/start', { projectId: project.id, scenario: 1 }).expect(200);
    await tickUntil(project.id, async () => (await Incident.countDocuments({ project: project.id })) > 0);

    const incident = await Incident.findOne({ project: project.id });
    expect(incident).toMatchObject({ status: 'open', category: 1, isActive: true, key: 'INC-0001' });
    expect(incident!.evidence).toHaveLength(3);
    expect(incident!.evidence.every((e) => e.classIndex === 1)).toBe(true);
    expect(incident!.metricsBefore?.samples).toBeGreaterThan(0);
    expect(incident!.metricsAtDetection!.dbMs!).toBeGreaterThan(incident!.metricsBefore!.dbMs!);
    expect(incident!.recommendedAction).toBe('Inspect slow queries and test an index');

    // Duplicate prevention: the fault keeps going but no second incident is created.
    for (let i = 0; i < 8; i += 1) await ctx.services.simulations.tick(project.id);
    expect(await Incident.countDocuments({ project: project.id })).toBe(1);

    // Cannot inject a second fault or "un-inject" without approval.
    await post(owner, '/simulations/start', { projectId: project.id, scenario: 2 }).expect(409);
    await post(owner, '/simulations/start', { projectId: project.id, scenario: 0 }).expect(409);

    const ack = await owner.agent
      .post(`${API}/incidents/${incident!.id}/acknowledge`)
      .set('X-CSRF-Token', owner.csrf)
      .expect(200);
    expect(ack.body.data.status).toBe('investigating');
    await owner.agent
      .post(`${API}/incidents/${incident!.id}/acknowledge`)
      .set('X-CSRF-Token', owner.csrf)
      .expect(409);

    const recovered = await post(owner, '/simulations/recover', {
      projectId: project.id,
      note: 'Index added',
    }).expect(200);
    expect(recovered.body.data.incident.status).toBe('recovery_approved');
    expect(recovered.body.data.incident.recoveryApprovals[0]).toMatchObject({ note: 'Index added' });
    expect(recovered.body.data.state.scenario).toBe(0);
    await post(owner, '/simulations/recover', { projectId: project.id }).expect(409);

    await tickUntil(project.id, async () => (await Incident.findById(incident!.id))!.status === 'resolved');
    const resolved = await Incident.findById(incident!.id);
    expect(resolved!.isActive).toBe(false);
    expect(resolved!.resolvedAt!.getTime()).toBeGreaterThanOrEqual(resolved!.detectedAt.getTime());
    expect(resolved!.metricsAfter?.samples).toBe(3);

    const timeline = await owner.agent.get(`${API}/incidents/${incident!.id}`).expect(200);
    const types = timeline.body.data.timeline.map((e: { type: string }) => e.type);
    expect(types[0]).toBe('detected');
    expect(types).toEqual(
      expect.arrayContaining([
        'opened',
        'acknowledged',
        'recovery_approved',
        'verification_started',
        'resolved',
      ]),
    );
    expect(types.indexOf('recovery_approved')).toBeLessThan(types.indexOf('resolved'));
    expect(types.filter((t: string) => t === 'verification_sample').length).toBeGreaterThanOrEqual(3);

    // Samples are persisted with a bounded TTL and the scenario recorded separately from the prediction.
    const sample = await MetricSample.findOne({ project: project.id });
    expect(sample!.expiresAt.getTime()).toBeGreaterThan(sample!.ts.getTime());
    expect(sample!.prediction?.modelVersion).toMatch(/^lr-/);

    await post(owner, '/simulations/stop', { projectId: project.id }).expect(200);
    const session = await SimulationSession.findOne({ project: project.id });
    expect(session!.status).toBe('stopped');
    predictSpy.mockRestore();
  });

  it('keeps a single worker per project when many tabs start it at once', async () => {
    const owner = await registerUser(ctx.app);
    const project = await createProject(owner);
    const results = await Promise.all(
      Array.from({ length: 5 }, () =>
        post(owner, '/simulations/start', { projectId: project.id, scenario: 0 }),
      ),
    );
    expect(results.every((r) => r.status === 200)).toBe(true);
    expect(await SimulationSession.countDocuments({ project: project.id, status: 'running' })).toBe(1);
    expect(ctx.services.simulations.runningProjectIds().filter((id) => id === project.id)).toHaveLength(1);
    await post(owner, '/simulations/stop', { projectId: project.id }).expect(200);
  });

  it('requires an active incident and a running simulation to approve recovery', async () => {
    const owner = await registerUser(ctx.app);
    const project = await createProject(owner);
    const notRunning = await post(owner, '/simulations/recover', { projectId: project.id }).expect(409);
    expect(notRunning.body.error.code).toBe('SIMULATION_NOT_RUNNING');
    await post(owner, '/simulations/start', { projectId: project.id, scenario: 0 }).expect(200);
    const none = await post(owner, '/simulations/recover', { projectId: project.id }).expect(409);
    expect(none.body.error.code).toBe('NO_ACTIVE_INCIDENT');
    await post(owner, '/simulations/stop', { projectId: project.id }).expect(200);
  });

  it('forbids viewers from approving recovery', async () => {
    const owner = await registerUser(ctx.app);
    const project = await createProject(owner);
    const viewer = await addMember(ctx.app, owner, 'viewer');
    await post(owner, '/simulations/start', { projectId: project.id, scenario: 3 }).expect(200);
    await tickUntil(project.id, async () => (await Incident.countDocuments({ project: project.id })) > 0);
    await post(viewer, '/simulations/recover', { projectId: project.id }).expect(403);
    const incident = await Incident.findOne({ project: project.id });
    await viewer.agent
      .post(`${API}/incidents/${incident!.id}/acknowledge`)
      .set('X-CSRF-Token', viewer.csrf)
      .expect(403);
    await post(owner, '/simulations/stop', { projectId: project.id }).expect(200);
    const paused = await IncidentEvent.findOne({ incident: incident!._id, type: 'monitoring_paused' });
    expect(paused).toBeTruthy();
  });

  it('prevents duplicate active incidents at the database level', async () => {
    const owner = await registerUser(ctx.app);
    const project = await createProject(owner);
    await post(owner, '/simulations/start', { projectId: project.id, scenario: 2 }).expect(200);
    await tickUntil(project.id, async () => (await Incident.countDocuments({ project: project.id })) > 0);
    const existing = await Incident.findOne({ project: project.id }).lean();
    const { _id: _ignored, ...copy } = existing!;
    await expect(Incident.create({ ...copy, number: 999, key: 'INC-0999' })).rejects.toMatchObject({
      code: 11000,
    });
    await post(owner, '/simulations/stop', { projectId: project.id }).expect(200);
  });

  it('lists incidents with filters and pagination, and builds the dashboard', async () => {
    const owner = await registerUser(ctx.app);
    const project = await createProject(owner);
    await post(owner, '/simulations/start', { projectId: project.id, scenario: 1 }).expect(200);
    await tickUntil(project.id, async () => (await Incident.countDocuments({ project: project.id })) > 0);

    const all = await owner.agent.get(`${API}/incidents?pageSize=1&page=1`).expect(200);
    expect(all.body.data).toMatchObject({ total: 1, page: 1, pageSize: 1, totalPages: 1 });
    const open = await owner.agent
      .get(`${API}/incidents?status=open,investigating&category=1&projectId=${project.id}`)
      .expect(200);
    expect(open.body.data.items).toHaveLength(1);
    const resolved = await owner.agent.get(`${API}/incidents?status=resolved`).expect(200);
    expect(resolved.body.data.items).toHaveLength(0);
    await owner.agent.get(`${API}/incidents?status=bogus`).expect(400);

    const overview = await owner.agent
      .get(`${API}/dashboard/overview?projectId=${project.id}&range=15m`)
      .expect(200);
    const d = overview.body.data;
    expect(d.dataSource).toBe('simulator');
    expect(d.summary.activeIncidents).toBe(1);
    expect(d.summary.samples).toBeGreaterThan(0);
    expect(d.series.length).toBeGreaterThan(0);
    expect(d.services).toHaveLength(4);
    expect(d.latestPrediction.classIndex).toBe(1);
    expect(d.model.available).toBe(true);

    const other = await registerUser(ctx.app);
    const otherList = await other.agent.get(`${API}/incidents`).expect(200);
    expect(otherList.body.data.total).toBe(0);
    await other.agent.get(`${API}/incidents/${d.recentIncidents[0].id}`).expect(404);
    await post(owner, '/simulations/stop', { projectId: project.id }).expect(200);
  });
});

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { API, addMember, createProject, registerUser, startTestApp, type TestContext } from './helpers.js';

let ctx: TestContext;
beforeAll(async () => {
  ctx = await startTestApp();
});
afterAll(async () => ctx.close());

describe('project CRUD', () => {
  it('creates, lists, reads, updates and deletes a project', async () => {
    const owner = await registerUser(ctx.app);
    const created = await createProject(owner, 'Checkout Platform');
    expect(created).toMatchObject({
      name: 'Checkout Platform',
      slug: 'checkout-platform',
      environment: 'production',
    });

    const list = await owner.agent.get(`${API}/projects`).expect(200);
    expect(list.body.data).toHaveLength(1);
    expect(list.body.data[0].simulation.running).toBe(false);

    const got = await owner.agent.get(`${API}/projects/${created.id}`).expect(200);
    expect(got.body.data.activeIncidentCount).toBe(0);

    const updated = await owner.agent
      .patch(`${API}/projects/${created.id}`)
      .set('X-CSRF-Token', owner.csrf)
      .send({ name: 'Checkout API', description: 'Renamed' })
      .expect(200);
    expect(updated.body.data).toMatchObject({
      name: 'Checkout API',
      slug: 'checkout-api',
      description: 'Renamed',
    });

    await owner.agent.delete(`${API}/projects/${created.id}`).set('X-CSRF-Token', owner.csrf).expect(204);
    await owner.agent.get(`${API}/projects/${created.id}`).expect(404);
  });

  it('generates unique slugs within an organization', async () => {
    const owner = await registerUser(ctx.app);
    const a = await createProject(owner, 'Same Name');
    const b = await createProject(owner, 'Same Name');
    expect(a.slug).not.toBe(b.slug);
  });

  it('validates project input', async () => {
    const owner = await registerUser(ctx.app);
    const res = await owner.agent
      .post(`${API}/projects`)
      .set('X-CSRF-Token', owner.csrf)
      .send({ name: 'x', environment: 'moon' })
      .expect(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    await owner.agent
      .patch(`${API}/projects/${'a'.repeat(24)}`)
      .set('X-CSRF-Token', owner.csrf)
      .send({})
      .expect(400);
    await owner.agent.get(`${API}/projects/not-an-id`).expect(404);
  });
});

describe('organization isolation', () => {
  it('never exposes another organization’s projects', async () => {
    const alice = await registerUser(ctx.app);
    const bob = await registerUser(ctx.app);
    const project = await createProject(alice, 'Alice Project');

    const bobList = await bob.agent.get(`${API}/projects`).expect(200);
    expect(bobList.body.data.map((p: { id: string }) => p.id)).not.toContain(project.id);
    await bob.agent.get(`${API}/projects/${project.id}`).expect(404);
    await bob.agent
      .patch(`${API}/projects/${project.id}`)
      .set('X-CSRF-Token', bob.csrf)
      .send({ name: 'Hijack' })
      .expect(404);
    await bob.agent.delete(`${API}/projects/${project.id}`).set('X-CSRF-Token', bob.csrf).expect(404);
    await bob.agent.get(`${API}/dashboard/overview?projectId=${project.id}`).expect(404);
    await bob.agent
      .post(`${API}/simulations/start`)
      .set('X-CSRF-Token', bob.csrf)
      .send({ projectId: project.id, scenario: 0 })
      .expect(404);
  });

  it('refuses to switch into an organization the user does not belong to', async () => {
    const alice = await registerUser(ctx.app);
    const bob = await registerUser(ctx.app);
    await bob.agent
      .patch(`${API}/auth/session`)
      .set('X-CSRF-Token', bob.csrf)
      .send({ organizationId: alice.organizationId })
      .expect(403);
  });
});

describe('role-based permissions', () => {
  it('lets viewers read but not write', async () => {
    const owner = await registerUser(ctx.app);
    const project = await createProject(owner);
    const viewer = await addMember(ctx.app, owner, 'viewer');

    await viewer.agent.get(`${API}/projects`).expect(200);
    await viewer.agent.get(`${API}/projects/${project.id}`).expect(200);
    await viewer.agent
      .post(`${API}/projects`)
      .set('X-CSRF-Token', viewer.csrf)
      .send({ name: 'Nope' })
      .expect(403);
    await viewer.agent
      .patch(`${API}/projects/${project.id}`)
      .set('X-CSRF-Token', viewer.csrf)
      .send({ name: 'Nope' })
      .expect(403);
    await viewer.agent.delete(`${API}/projects/${project.id}`).set('X-CSRF-Token', viewer.csrf).expect(403);
    await viewer.agent
      .post(`${API}/simulations/start`)
      .set('X-CSRF-Token', viewer.csrf)
      .send({ projectId: project.id, scenario: 0 })
      .expect(403);
  });

  it('lets developers control simulations but not manage projects', async () => {
    const owner = await registerUser(ctx.app);
    const project = await createProject(owner);
    const dev = await addMember(ctx.app, owner, 'developer');
    await dev.agent.post(`${API}/projects`).set('X-CSRF-Token', dev.csrf).send({ name: 'Nope' }).expect(403);
    await dev.agent
      .post(`${API}/simulations/start`)
      .set('X-CSRF-Token', dev.csrf)
      .send({ projectId: project.id, scenario: 0 })
      .expect(200);
    await dev.agent
      .post(`${API}/simulations/stop`)
      .set('X-CSRF-Token', dev.csrf)
      .send({ projectId: project.id })
      .expect(200);
  });

  it('lets admins edit but only owners delete', async () => {
    const owner = await registerUser(ctx.app);
    const project = await createProject(owner);
    const admin = await addMember(ctx.app, owner, 'admin');
    await admin.agent
      .patch(`${API}/projects/${project.id}`)
      .set('X-CSRF-Token', admin.csrf)
      .send({ description: 'ok' })
      .expect(200);
    await admin.agent.delete(`${API}/projects/${project.id}`).set('X-CSRF-Token', admin.csrf).expect(403);
    await owner.agent.delete(`${API}/projects/${project.id}`).set('X-CSRF-Token', owner.csrf).expect(204);
  });
});

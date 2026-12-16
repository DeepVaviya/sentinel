import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { Session } from '../models/index.js';
import { API, csrfAgent, registerUser, startTestApp, type TestContext } from './helpers.js';

let ctx: TestContext;
beforeAll(async () => {
  ctx = await startTestApp();
});
afterAll(async () => ctx.close());

describe('registration', () => {
  it('creates a user, an owned organization and an HttpOnly session cookie', async () => {
    const { agent, csrf } = await csrfAgent(ctx.app);
    const res = await agent
      .post(`${API}/auth/register`)
      .set('X-CSRF-Token', csrf)
      .send({
        name: 'Ada',
        email: 'Ada@Example.com',
        password: 'analytical-engine-1',
        organizationName: 'Engines',
      })
      .expect(201);
    const cookies = ([] as string[]).concat(res.headers['set-cookie'] ?? []);
    const session = cookies.find((c) => c.startsWith('sentinel_session='));
    expect(session).toMatch(/HttpOnly/i);
    expect(session).toMatch(/SameSite=Lax/i);
    expect(res.body.data.session.user.email).toBe('ada@example.com');
    expect(res.body.data.session.role).toBe('owner');
    expect(res.body.data.session.memberships).toHaveLength(1);
    // The raw session token is never part of the JSON body.
    expect(JSON.stringify(res.body)).not.toContain(session!.split(';')[0]!.split('=')[1]);
    // Only a hash is stored server side.
    const stored = await Session.findOne({});
    expect(stored?.tokenHash).toMatch(/^[a-f0-9]{64}$/);
  });

  it('rejects duplicate emails with 409', async () => {
    const user = await registerUser(ctx.app);
    const { agent, csrf } = await csrfAgent(ctx.app);
    const res = await agent
      .post(`${API}/auth/register`)
      .set('X-CSRF-Token', csrf)
      .send({
        name: 'Copy',
        email: user.email.toUpperCase(),
        password: 'another-pass-9',
        organizationName: 'Copy Org',
      })
      .expect(409);
    expect(res.body.error.code).toBe('EMAIL_IN_USE');
  });

  it('validates input and reports field errors', async () => {
    const { agent, csrf } = await csrfAgent(ctx.app);
    const res = await agent
      .post(`${API}/auth/register`)
      .set('X-CSRF-Token', csrf)
      .send({ name: 'A', email: 'not-an-email', password: 'short', organizationName: '' })
      .expect(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    const paths = res.body.error.details.map((d: { path: string }) => d.path);
    expect(paths).toEqual(expect.arrayContaining(['name', 'email', 'password', 'organizationName']));
  });
});

describe('login and logout', () => {
  it('logs in with valid credentials and returns the session', async () => {
    const user = await registerUser(ctx.app);
    const { agent, csrf } = await csrfAgent(ctx.app);
    const res = await agent
      .post(`${API}/auth/login`)
      .set('X-CSRF-Token', csrf)
      .send({ email: user.email, password: user.password })
      .expect(200);
    expect(res.body.data.session.user.email).toBe(user.email);
    expect(res.body.data.session.activeOrganizationId).toBe(user.organizationId);
    await agent.get(`${API}/auth/me`).expect(200);
  });

  it('rejects wrong passwords and unknown emails with the same 401', async () => {
    const user = await registerUser(ctx.app);
    const { agent, csrf } = await csrfAgent(ctx.app);
    const wrong = await agent
      .post(`${API}/auth/login`)
      .set('X-CSRF-Token', csrf)
      .send({ email: user.email, password: 'wrong-password-1' })
      .expect(401);
    const unknown = await agent
      .post(`${API}/auth/login`)
      .set('X-CSRF-Token', csrf)
      .send({ email: 'nobody@example.com', password: 'wrong-password-1' })
      .expect(401);
    expect(wrong.body.error.message).toBe(unknown.body.error.message);
  });

  it('invalidates the session on logout, including replay of the old cookie', async () => {
    const user = await registerUser(ctx.app);
    await user.agent.get(`${API}/auth/me`).expect(200);
    await user.agent.post(`${API}/auth/logout`).set('X-CSRF-Token', user.csrf).expect(200);
    await user.agent.get(`${API}/auth/me`).expect(401);
    await request(ctx.app).get(`${API}/auth/me`).set('Cookie', user.cookie).expect(401);
  });

  it('expires sessions server side', async () => {
    const user = await registerUser(ctx.app);
    await Session.updateMany({ user: user.userId }, { expiresAt: new Date(Date.now() - 1000) });
    await user.agent.get(`${API}/auth/me`).expect(401);
  });
});

describe('protection', () => {
  it('requires authentication for protected endpoints', async () => {
    for (const path of ['/auth/me', '/projects', '/incidents', '/dashboard/overview', '/model']) {
      const res = await request(ctx.app).get(`${API}${path}`).expect(401);
      expect(res.body.error.code).toBe('UNAUTHORIZED');
    }
  });

  it('rejects state-changing requests without a valid CSRF token', async () => {
    const user = await registerUser(ctx.app);
    const missing = await user.agent.post(`${API}/projects`).send({ name: 'No token' }).expect(403);
    expect(missing.body.error.code).toBe('CSRF_INVALID');
    await user.agent
      .post(`${API}/projects`)
      .set('X-CSRF-Token', 'forged.token')
      .send({ name: 'Forged' })
      .expect(403);
    // A token minted for another session is rejected too.
    const other = await registerUser(ctx.app);
    await user.agent
      .post(`${API}/projects`)
      .set('X-CSRF-Token', other.csrf)
      .send({ name: 'Swapped' })
      .expect(403);
  });

  it('updates the profile and changes the password, revoking other sessions', async () => {
    const user = await registerUser(ctx.app);
    const { agent: second, csrf } = await csrfAgent(ctx.app);
    await second
      .post(`${API}/auth/login`)
      .set('X-CSRF-Token', csrf)
      .send({ email: user.email, password: user.password })
      .expect(200);

    const profile = await user.agent
      .patch(`${API}/auth/me`)
      .set('X-CSRF-Token', user.csrf)
      .send({ name: 'Renamed User' })
      .expect(200);
    expect(profile.body.data.user.name).toBe('Renamed User');

    await user.agent
      .post(`${API}/auth/change-password`)
      .set('X-CSRF-Token', user.csrf)
      .send({ currentPassword: 'wrong-one-1', newPassword: 'brand-new-pass-7' })
      .expect(400);
    const changed = await user.agent
      .post(`${API}/auth/change-password`)
      .set('X-CSRF-Token', user.csrf)
      .send({ currentPassword: user.password, newPassword: 'brand-new-pass-7' })
      .expect(200);
    expect(changed.body.data.revokedSessions).toBe(1);
    await second.get(`${API}/auth/me`).expect(401);
    await user.agent.get(`${API}/auth/me`).expect(200);
  });
});

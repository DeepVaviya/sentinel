import { io } from 'socket.io-client';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { env } from '../config/env.js';
import { API, createProject, csrfAgent, registerUser, startTestApp, type TestContext } from './helpers.js';

let ctx: TestContext;
beforeAll(async () => {
  if (
    process.env.MONGODB_URI_TEST &&
    !/^mongodb:\/\/(127\.0\.0\.1|localhost):27018\/?$/.test(process.env.MONGODB_URI_TEST)
  ) throw new Error('Pilot tests require the isolated local MongoDB service on 27018');
  ctx = await startTestApp();
});

afterAll(async () => {
  await ctx?.close();
});

it('blocks new registrations at the API while allowing existing members to log in', async () => {
  const member = await registerUser(ctx.app);
  const previous = env.registrationOpen;
  try {
    Object.assign(env, { registrationOpen: false });
    const { agent, csrf } = await csrfAgent(ctx.app);
    const denied = await agent.post(API + '/auth/register')
      .set('X-CSRF-Token', csrf)
      .send({ email: 'pilot@example.test', name: 'Pilot Test', password: member.password, organizationName: 'Pilot' })
      .expect(403);
    expect(denied.body.error.code).toBe('REGISTRATION_CLOSED');
    await agent.post(API + '/auth/login')
      .set('X-CSRF-Token', csrf)
      .send({ email: member.email, password: member.password })
      .expect(200);
    await agent.get(API + '/auth/me').expect('Cache-Control', /no-store/).expect(200);
  } finally {
    Object.assign(env, { registrationOpen: previous });
  }
});

it('keeps projects private across organizations in HTTP and socket subscriptions', async () => {
  const [a, b] = await Promise.all([registerUser(ctx.app), registerUser(ctx.app)]);
  const own = await createProject(a, 'Pilot checkout');
  const other = await createProject(b, 'Other checkout');
  const list = await a.agent.get(API + '/projects').expect('Cache-Control', /no-store/).expect(200);
  expect(list.body.data.map((p: { id: string }) => p.id)).toEqual([own.id]);
  await a.agent.get(API + '/projects/' + other.id).expect(404);
  const socket = io(ctx.baseUrl, {
    autoConnect: false,
    timeout: 5000,
    transports: ['websocket'],
    reconnection: false,
    extraHeaders: { Cookie: a.cookie, Origin: 'http://localhost:5173' },
  });
  try {
    await new Promise<void>((resolve, reject) => {
      socket.once('connect', resolve);
      socket.once('connect_error', reject);
      socket.connect();
    });
    const subscribe = (projectId: string) => socket.timeout(3000).emitWithAck('project:subscribe', { projectId });
    expect(await subscribe(own.id)).toMatchObject({ ok: true });
    expect(await subscribe(other.id)).toMatchObject({ ok: false });
  } finally {
    socket.disconnect();
  }
});

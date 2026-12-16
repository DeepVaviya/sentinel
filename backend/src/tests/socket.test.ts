import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { io as connect, type Socket } from 'socket.io-client';
import type {
  ClientToServerEvents,
  MetricSampleDTO,
  ProjectSnapshot,
  ServerToClientEvents,
} from '@sentinel/shared';
import { API, createProject, registerUser, startTestApp, type TestContext } from './helpers.js';

type Client = Socket<ServerToClientEvents, ClientToServerEvents>;
let ctx: TestContext;
const sockets: Client[] = [];

beforeAll(async () => {
  ctx = await startTestApp();
});
afterAll(async () => {
  sockets.forEach((s) => s.disconnect());
  await ctx.close();
});

function open(cookie?: string, origin = 'http://localhost:5173'): Client {
  const s: Client = connect(ctx.baseUrl, {
    transports: ['websocket'],
    reconnection: false,
    forceNew: true,
    extraHeaders: { ...(cookie ? { Cookie: cookie } : {}), Origin: origin },
  });
  sockets.push(s);
  return s;
}

const connected = (s: Client) =>
  new Promise<void>((resolve, reject) => {
    s.once('connect', () => resolve());
    s.once('connect_error', (e) => reject(e));
  });

const subscribe = (s: Client, projectId: string) =>
  new Promise<Parameters<Parameters<ClientToServerEvents['project:subscribe']>[1]>[0]>((resolve) =>
    s.emit('project:subscribe', { projectId }, resolve),
  );

describe('socket authentication and authorization', () => {
  it('rejects connections without a valid session', async () => {
    await expect(connected(open())).rejects.toThrow('UNAUTHORIZED');
    await expect(connected(open('sentinel_session=forged-token'))).rejects.toThrow('UNAUTHORIZED');
  });

  it('rejects connections from origins outside the allow-list', async () => {
    const user = await registerUser(ctx.app);
    await expect(connected(open(user.cookie, 'https://evil.example'))).rejects.toBeTruthy();
  });

  it('only lets a user subscribe to projects of their own organization', async () => {
    const alice = await registerUser(ctx.app);
    const bob = await registerUser(ctx.app);
    const project = await createProject(alice);

    const bobSocket = open(bob.cookie);
    await connected(bobSocket);
    const denied = await subscribe(bobSocket, project.id);
    expect(denied.ok).toBe(false);

    const aliceSocket = open(alice.cookie);
    await connected(aliceSocket);
    const allowed = await subscribe(aliceSocket, project.id);
    expect(allowed.ok).toBe(true);

    // Bob must not receive Alice's telemetry, even though he tried to subscribe.
    const bobReceived: MetricSampleDTO[] = [];
    bobSocket.on('metrics:sample', (s) => bobReceived.push(s));
    const aliceSample = new Promise<MetricSampleDTO>((resolve) =>
      aliceSocket.once('metrics:sample', resolve),
    );

    await alice.agent
      .post(`${API}/simulations/start`)
      .set('X-CSRF-Token', alice.csrf)
      .send({ projectId: project.id, scenario: 0 })
      .expect(200);
    await ctx.services.simulations.tick(project.id);
    const sample = await aliceSample;
    expect(sample.projectId).toBe(project.id);
    expect(sample.source).toBe('simulator');
    await new Promise((r) => setTimeout(r, 100));
    expect(bobReceived).toHaveLength(0);
    await alice.agent
      .post(`${API}/simulations/stop`)
      .set('X-CSRF-Token', alice.csrf)
      .send({ projectId: project.id })
      .expect(200);
  });

  it('resynchronises state after a reconnect', async () => {
    const user = await registerUser(ctx.app);
    const project = await createProject(user);
    await user.agent
      .post(`${API}/simulations/start`)
      .set('X-CSRF-Token', user.csrf)
      .send({ projectId: project.id, scenario: 0 })
      .expect(200);

    const first = open(user.cookie);
    await connected(first);
    await subscribe(first, project.id);
    first.disconnect();

    // Samples produced while the client is offline...
    for (let i = 0; i < 4; i += 1) await ctx.services.simulations.tick(project.id);

    // ...are delivered in the snapshot after reconnecting.
    const second = open(user.cookie);
    await connected(second);
    const res = await subscribe(second, project.id);
    expect(res.ok).toBe(true);
    const snapshot = (res as { ok: true; data: ProjectSnapshot }).data;
    expect(snapshot.recentSamples.length).toBeGreaterThanOrEqual(4);
    expect(snapshot.simulation.running).toBe(true);
    await user.agent
      .post(`${API}/simulations/stop`)
      .set('X-CSRF-Token', user.csrf)
      .send({ projectId: project.id })
      .expect(200);
  });

  it('delivers each incident event exactly once to a socket in both the project and org rooms', async () => {
    const user = await registerUser(ctx.app);
    const project = await createProject(user);
    const s = open(user.cookie);
    await connected(s);
    await subscribe(s, project.id);
    const ids: string[] = [];
    const created: string[] = [];
    s.on('incident:event', (e) => ids.push(e.id));
    s.on('incident:created', (i) => created.push(i.id));
    await user.agent
      .post(`${API}/simulations/start`)
      .set('X-CSRF-Token', user.csrf)
      .send({ projectId: project.id, scenario: 2 })
      .expect(200);
    for (let i = 0; i < 6; i += 1) await ctx.services.simulations.tick(project.id);
    await new Promise((r) => setTimeout(r, 150));
    expect(created).toHaveLength(1);
    expect(ids.length).toBeGreaterThanOrEqual(2);
    expect(new Set(ids).size).toBe(ids.length);
    await user.agent
      .post(`${API}/simulations/stop`)
      .set('X-CSRF-Token', user.csrf)
      .send({ projectId: project.id })
      .expect(200);
  });

  it('disconnects sockets when their session logs out', async () => {
    const user = await registerUser(ctx.app);
    const s = open(user.cookie);
    await connected(s);
    const revoked = new Promise<void>((resolve) => s.once('session:revoked', () => resolve()));
    const disconnected = new Promise<string>((resolve) => s.once('disconnect', resolve));
    await user.agent.post(`${API}/auth/logout`).set('X-CSRF-Token', user.csrf).expect(200);
    await revoked;
    expect(await disconnected).toBe('io server disconnect');
    await expect(connected(open(user.cookie))).rejects.toThrow('UNAUTHORIZED');
  });
});

import { expect } from 'vitest';
import { randomBytes } from 'node:crypto';
import { createServer, type Server as HttpServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import mongoose from 'mongoose';
import request from 'supertest';
import type { Express } from 'express';
import { createApp } from '../app.js';
import { logger } from '../config/logger.js';
import { createServices, type Services } from '../services/container.js';
import { createSocketServer } from '../sockets/index.js';
import type { SentinelIO } from '../services/realtime.js';
import { Membership } from '../models/index.js';
import type { Role } from '@sentinel/shared';

export const API = '/api/v1';
const MONGO_BASE = process.env.MONGODB_URI_TEST ?? 'mongodb://127.0.0.1:27018';

export interface TestContext {
  app: Express;
  services: Services;
  httpServer: HttpServer;
  io: SentinelIO;
  baseUrl: string;
  close: () => Promise<void>;
}

/** Seeded PRNG so simulator output (and therefore predictions) is reproducible in tests. */
export function seededRandom(seed = 12345) {
  let s = seed;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

export async function startTestApp(
  opts: { modelPath?: string; live?: Parameters<typeof createServices>[0]['live'] } = {},
): Promise<TestContext> {
  const dbName = `sentinel_test_${randomBytes(4).toString('hex')}`;
  try {
    await mongoose.connect(MONGO_BASE, { dbName, serverSelectionTimeoutMS: 3000 });
  } catch (err) {
    throw new Error(
      `MongoDB is not reachable at ${MONGO_BASE} (${(err as Error).message}). ` +
        'Start MongoDB (see README > Database setup) or set MONGODB_URI_TEST.',
      { cause: err },
    );
  }
  await Promise.all(Object.values(mongoose.models).map((m) => m.createIndexes()));

  const services = createServices({
    logger,
    modelPath: opts.modelPath,
    simulation: { autoTick: false, random: seededRandom() },
    live: opts.live,
  });
  await services.inference.load();
  const app = createApp(services);
  const httpServer = createServer(app);
  const io = createSocketServer(httpServer, services, logger);
  await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
  const { port } = httpServer.address() as AddressInfo;

  return {
    app,
    services,
    httpServer,
    io,
    baseUrl: `http://127.0.0.1:${port}`,
    close: async () => {
      await services.simulations.shutdown();
      await services.live.stop();
      await new Promise<void>((resolve) => io.close(() => resolve()));
      if (httpServer.listening) await new Promise<void>((resolve) => httpServer.close(() => resolve()));
      await mongoose.connection.dropDatabase().catch(() => undefined);
      await mongoose.disconnect();
    },
  };
}

export interface TestUser {
  agent: ReturnType<typeof request.agent>;
  csrf: string;
  cookie: string;
  userId: string;
  organizationId: string;
  email: string;
  password: string;
}

function cookieHeader(setCookie: string[] | string | undefined): string {
  const list = Array.isArray(setCookie) ? setCookie : setCookie ? [setCookie] : [];
  return list.map((c) => c.split(';')[0]).join('; ');
}

export async function csrfAgent(app: Express) {
  const agent = request.agent(app);
  const res = await agent.get(`${API}/auth/csrf`).expect(200);
  return { agent, csrf: res.body.data.csrfToken as string };
}

let counter = 0;
export async function registerUser(
  app: Express,
  overrides: Partial<{ name: string; email: string; organizationName: string; password: string }> = {},
): Promise<TestUser> {
  counter += 1;
  const { agent, csrf } = await csrfAgent(app);
  const body = {
    name: 'Test User',
    email: `user${counter}-${randomBytes(3).toString('hex')}@example.com`,
    password: 'correct-horse-42',
    organizationName: `Org ${counter}`,
    ...overrides,
  };
  const res = await agent.post(`${API}/auth/register`).set('X-CSRF-Token', csrf).send(body).expect(201);
  return {
    agent,
    csrf: res.body.data.csrfToken,
    cookie: cookieHeader(res.headers['set-cookie']),
    userId: res.body.data.session.user.id,
    organizationId: res.body.data.session.activeOrganizationId,
    email: body.email,
    password: body.password,
  };
}

/** Adds an existing user to another user's organization with a role, then logs them in there. */
export async function addMember(app: Express, owner: TestUser, role: Role): Promise<TestUser> {
  const member = await registerUser(app);
  await Membership.create({ user: member.userId, organization: owner.organizationId, role });
  const res = await member.agent
    .patch(`${API}/auth/session`)
    .set('X-CSRF-Token', member.csrf)
    .send({ organizationId: owner.organizationId })
    .expect(200);
  expect(res.body.data.role).toBe(role);
  return { ...member, organizationId: owner.organizationId };
}

export async function createProject(user: TestUser, name = 'Checkout') {
  const res = await user.agent
    .post(`${API}/projects`)
    .set('X-CSRF-Token', user.csrf)
    .send({ name, environment: 'production' })
    .expect(201);
  return res.body.data as { id: string; name: string; slug: string; environment: string };
}

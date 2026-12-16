/**
 * Development seed. Creates a demo organization, two projects, an owner and a viewer account, and
 * a few hours of SIMULATED history produced by the real pipeline (generator -> model -> lifecycle)
 * with a backdated clock. Nothing is hand-written: every sample and incident comes from the engine.
 *
 *   npm run seed            create demo data (skips if it already exists)
 *   npm run seed -- --reset delete the demo organization first, then recreate it
 *
 * Credentials come from SEED_OWNER_EMAIL / SEED_OWNER_PASSWORD (and SEED_VIEWER_*). When unset a
 * random password is generated and printed once. No reusable credentials are hard-coded.
 */
import { randomBytes } from 'node:crypto';
import mongoose from 'mongoose';
import { SCENARIOS, type ScenarioId } from '@sentinel/shared';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import { connectDatabase, disconnectDatabase } from '../config/database.js';
import {
  AuditLog,
  Incident,
  IncidentEvent,
  Membership,
  MetricSample,
  Organization,
  Project,
  Session,
  SimulationSession,
  User,
} from '../models/index.js';
import { hashPassword } from '../services/auth.service.js';
import { createServices } from '../services/container.js';

const DEMO_ORG_SLUG = 'sentinel-demo';
const STEP_MS = 10_000;
// Roughly the number of ticks replayed per project, so the history ends a few minutes before now.
const HISTORY_TICKS = 700;

const generatedPassword = () => `${randomBytes(9).toString('base64url')}7a`;

async function removeDemoOrganization() {
  const org = await Organization.findOne({ slug: DEMO_ORG_SLUG });
  if (!org) return;
  const memberships = await Membership.find({ organization: org._id });
  const userIds = memberships.map((m) => m.user);
  await Promise.all([
    MetricSample.deleteMany({ organization: org._id }),
    IncidentEvent.deleteMany({ organization: org._id }),
    Incident.deleteMany({ organization: org._id }),
    SimulationSession.deleteMany({ organization: org._id }),
    Project.deleteMany({ organization: org._id }),
    AuditLog.deleteMany({ organization: org._id }),
    Membership.deleteMany({ organization: org._id }),
  ]);
  // Remove demo users that no longer belong to any organization.
  for (const id of userIds) {
    if (!(await Membership.exists({ user: id }))) {
      await Promise.all([User.deleteOne({ _id: id }), Session.deleteMany({ user: id })]);
    }
  }
  await org.deleteOne();
}

async function upsertUser(name: string, email: string, password: string) {
  const existing = await User.findOne({ email });
  if (existing) {
    existing.passwordHash = await hashPassword(password);
    existing.name = name;
    await existing.save();
    return existing;
  }
  return User.create({ name, email, passwordHash: await hashPassword(password) });
}

async function main() {
  const reset = process.argv.includes('--reset');
  await connectDatabase(env.mongodbUri, logger);

  if (await Organization.exists({ slug: DEMO_ORG_SLUG })) {
    if (!reset) {
      console.log('Demo organization already exists. Run "npm run seed -- --reset" to recreate it.');
      return;
    }
    await removeDemoOrganization();
    console.log('Removed previous demo organization.');
  }

  const ownerEmail = (process.env.SEED_OWNER_EMAIL ?? 'owner@sentinel.local').toLowerCase();
  const ownerPassword = process.env.SEED_OWNER_PASSWORD ?? generatedPassword();
  const viewerEmail = (process.env.SEED_VIEWER_EMAIL ?? 'viewer@sentinel.local').toLowerCase();
  const viewerPassword = process.env.SEED_VIEWER_PASSWORD ?? generatedPassword();

  const owner = await upsertUser('Demo Owner', ownerEmail, ownerPassword);
  const viewer = await upsertUser('Demo Viewer', viewerEmail, viewerPassword);
  const org = await Organization.create({ name: 'Sentinel Demo', slug: DEMO_ORG_SLUG, createdBy: owner._id });
  await Membership.create([
    { user: owner._id, organization: org._id, role: 'owner' },
    { user: viewer._id, organization: org._id, role: 'viewer' },
  ]);
  const [checkout, storefront] = await Project.create([
    {
      organization: org._id,
      name: 'Checkout Platform',
      slug: 'checkout-platform',
      description: 'Simulated checkout API with orders database, order worker and session cache.',
      environment: 'production',
      createdBy: owner._id,
    },
    {
      organization: org._id,
      name: 'Storefront Staging',
      slug: 'storefront-staging',
      description: 'Second simulated service used to demonstrate project isolation.',
      environment: 'staging',
      createdBy: owner._id,
    },
  ]);

  // Replay the engine with a deterministic random source and a clock that advances per tick.
  let seed = 2026;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  let now = Date.now() - HISTORY_TICKS * STEP_MS;
  const services = createServices({
    logger,
    simulation: { autoTick: false, random, clock: () => new Date(now) },
  });
  if (!(await services.inference.load())) throw new Error('Model failed to load; run npm run train first');
  const sims = services.simulations;
  const actor = { id: owner._id.toString(), name: owner.name };

  const run = async (projectId: string, ticks: number) => {
    for (let i = 0; i < ticks; i += 1) {
      now += STEP_MS;
      await sims.tick(projectId);
    }
  };
  const runUntil = async (projectId: string, done: () => Promise<boolean>, max = 30) => {
    for (let i = 0; i < max && !(await done()); i += 1) await run(projectId, 1);
  };
  const activeIncident = (projectId: string) => Incident.findOne({ project: projectId, isActive: true });

  const replayIncident = async (projectId: string, scenario: ScenarioId, ackAfter = 6, recoverAfter = 12) => {
    const ctx = { organizationId: org._id.toString(), projectId, actor };
    await sims.start(ctx, scenario);
    await runUntil(projectId, async () => !!(await activeIncident(projectId)));
    const incident = await activeIncident(projectId);
    if (!incident) return;
    await run(projectId, ackAfter);
    await sims.acknowledge(ctx.organizationId, incident._id.toString(), actor);
    await run(projectId, recoverAfter);
    await sims.recover(ctx, 'Seeded demonstration recovery');
    await runUntil(projectId, async () => !(await activeIncident(projectId)));
  };

  for (const project of [checkout!, storefront!]) {
    const projectId = project._id.toString();
    const ctx = { organizationId: org._id.toString(), projectId, actor };
    await sims.start(ctx, 0);
    await run(projectId, 120);
    if (project === checkout) {
      await replayIncident(projectId, 1);
      await run(projectId, 150);
      await replayIncident(projectId, 3);
      await run(projectId, 150);
      await replayIncident(projectId, 2);
      await run(projectId, 120);
    } else {
      await run(projectId, 300);
      await replayIncident(projectId, 2);
      await run(projectId, 200);
    }
    await sims.stop(ctx, 'seed_complete');
    now = Date.now() - HISTORY_TICKS * STEP_MS;
  }

  const [samples, incidents] = await Promise.all([
    MetricSample.countDocuments({ organization: org._id }),
    Incident.countDocuments({ organization: org._id }),
  ]);

  console.log('\nSentinel demo data created (all telemetry is SIMULATED).');
  console.log(`  Organization: ${org.name}`);
  console.log(`  Projects:     ${checkout!.name}, ${storefront!.name}`);
  console.log(
    `  Samples:      ${samples} over the last ~2 hours (retention ${env.metricRetentionMs / 3_600_000}h)`,
  );
  console.log(
    `  Incidents:    ${incidents} (${SCENARIOS.slice(1)
      .map((s) => s.label)
      .join(', ')})`,
  );
  console.log('\nSign in with (shown once; store them in a password manager or set SEED_* variables):');
  console.log(`  Owner   ${ownerEmail}  /  ${ownerPassword}`);
  console.log(`  Viewer  ${viewerEmail}  /  ${viewerPassword}   (read-only role)`);
}

main()
  .catch((err) => {
    console.error('Seed failed:', (err as Error).message);
    if ((err as Error).name === 'MongooseServerSelectionError') {
      console.error('MongoDB is not reachable at MONGODB_URI. See README > Database setup.');
    }
    process.exitCode = 1;
  })
  .finally(async () => {
    if (mongoose.connection.readyState !== 0) await disconnectDatabase();
  });

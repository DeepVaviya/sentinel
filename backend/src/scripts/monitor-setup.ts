/**
 * Connects the local ShopSphere demo to Sentinel live monitoring.
 *
 *   npm run monitor:setup                         (single organization in the database)
 *   npm run monitor:setup -- --email you@x.dev    (organization where you are owner/admin)
 *   npm run monitor:setup -- --org my-org-slug
 *   npm run monitor:setup -- --rotate             (replace an existing key: the only time a value is overwritten)
 *
 * It finds or creates a "ShopSphere" project, issues a project ingestion key and writes the SENTINEL_*
 * values into shopsphere/.env, filling only empty values. The key is printed masked; only its hash is
 * stored in MongoDB. Nothing is sent anywhere else.
 */
import { copyFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import mongoose from 'mongoose';
import { env } from '../config/env.js';
import { REPO_ROOT } from '../config/paths.js';
import { IngestionKey, Membership, Organization, Project, User } from '../models/index.js';
import { IngestionKeyService, maskKey } from '../services/live/keys.service.js';
import { sha256 } from '../utils/crypto.js';
import { slugify } from '../utils/slug.js';
import { fillEnvFile, readEnvFile } from './env-file.js';

const SHOP_ENV = join(REPO_ROOT, 'shopsphere', '.env');
const SHOP_ENV_EXAMPLE = join(REPO_ROOT, 'shopsphere', '.env.example');

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1] : undefined;
}
const flag = (name: string) => process.argv.includes(`--${name}`);
const fail = (msg: string): never => {
  console.error(`\n✖ ${msg}\n`);
  process.exit(1);
};

async function chooseOrganization() {
  const email = arg('email');
  const orgSlug = arg('org');
  if (email) {
    const user = await User.findOne({ email: email.toLowerCase() }).lean();
    if (!user) fail(`No Sentinel user with email ${email}. Register in the dashboard first.`);
    const m = await Membership.findOne({ user: user!._id, role: { $in: ['owner', 'admin'] } }).lean();
    if (!m) fail('That user is not an owner or admin of any organization.');
    return { orgId: m!.organization, userId: user!._id, userName: user!.name };
  }
  const orgs = orgSlug ? await Organization.find({ slug: orgSlug }).lean() : await Organization.find().limit(20).lean();
  if (!orgs.length) fail(orgSlug ? `Organization "${orgSlug}" not found.` : 'No organization found. Register in the Sentinel dashboard (or run npm run seed) first.');
  if (orgs.length > 1) fail(`Several organizations exist. Choose one with --org <slug>: ${orgs.map((o) => o.slug).join(', ')}`);
  const org = orgs[0]!;
  const m = await Membership.findOne({ organization: org._id, role: 'owner' }).lean();
  if (!m) fail(`Organization "${org.slug}" has no owner.`);
  const user = await User.findById(m!.user).lean();
  return { orgId: org._id, userId: m!.user, userName: user?.name ?? 'owner' };
}

async function main() {
  const rotate = flag('rotate');
  const projectName = arg('project') ?? 'ShopSphere';
  const endpoint = arg('endpoint') ?? `http://127.0.0.1:${env.port}`;
  const environment = arg('environment') ?? 'development';

  if (!existsSync(SHOP_ENV)) {
    copyFileSync(SHOP_ENV_EXAMPLE, SHOP_ENV);
    console.log('• Created shopsphere/.env from shopsphere/.env.example');
  }
  const current = readEnvFile(SHOP_ENV);

  await mongoose.connect(env.mongodbUri, { serverSelectionTimeoutMS: 5000 }).catch((err: Error) =>
    fail(`Cannot reach Sentinel's MongoDB (${err.message}). Start it with: npm run db:up`),
  );

  // Existing configuration: keep it if it is still valid.
  if (current.SENTINEL_API_KEY && !rotate) {
    const prefix = /^snt_([a-f0-9]{12})_/.exec(current.SENTINEL_API_KEY)?.[1];
    const doc = prefix ? await IngestionKey.findOne({ prefix }).lean() : null;
    const valid = !!doc && !doc.revokedAt && doc.hash === sha256(current.SENTINEL_API_KEY);
    if (valid && doc!.project.toString() === current.SENTINEL_PROJECT_ID) {
      const written = fillEnvFile(SHOP_ENV, { SENTINEL_ENABLED: 'true', SENTINEL_ENDPOINT: endpoint, SENTINEL_ENVIRONMENT: environment });
      console.log(`✔ shopsphere/.env already holds a valid key (${maskKey(doc!.prefix, doc!.last4)}) for project ${doc!.project.toString()}.`);
      if (written.length) console.log(`  Filled empty values: ${written.join(', ')}`);
      if (current.SENTINEL_ENABLED === 'false') console.log('  Note: SENTINEL_ENABLED=false in shopsphere/.env. Set it to true to send telemetry.');
      await mongoose.disconnect();
      return;
    }
    await mongoose.disconnect();
    fail('shopsphere/.env has a SENTINEL_API_KEY that is not valid for this Sentinel database (revoked, unknown or another project).\n  It was left untouched. Re-run with --rotate to replace it.');
  }

  const { orgId, userId, userName } = await chooseOrganization();
  let project = await Project.findOne({ organization: orgId, name: projectName });
  if (!project) {
    project = await Project.create({
      organization: orgId,
      name: projectName,
      slug: (await Project.exists({ organization: orgId, slug: slugify(projectName) })) ? `${slugify(projectName)}-live` : slugify(projectName),
      description: 'Local ShopSphere demo connected through the Sentinel SDK (live monitoring).',
      environment: 'development',
      createdBy: userId,
    });
    console.log(`• Created project "${projectName}" (${project.id})`);
  } else {
    console.log(`• Using project "${projectName}" (${project.id})`);
  }

  const keys = new IngestionKeyService();
  const { apiKey, key } = await keys.create(orgId.toString(), project.id, { id: userId.toString(), name: `${userName} (monitor:setup)` }, 'ShopSphere local');
  const force = rotate ? ['SENTINEL_API_KEY', 'SENTINEL_PROJECT_ID'] : [];
  const written = fillEnvFile(
    SHOP_ENV,
    { SENTINEL_ENABLED: 'true', SENTINEL_ENDPOINT: endpoint, SENTINEL_PROJECT_ID: project.id, SENTINEL_API_KEY: apiKey, SENTINEL_ENVIRONMENT: environment },
    force,
  );
  if (current.SENTINEL_ENABLED === 'false' && !written.includes('SENTINEL_ENABLED')) {
    fillEnvFile(SHOP_ENV, { SENTINEL_ENABLED: 'true' }, ['SENTINEL_ENABLED']);
    written.push('SENTINEL_ENABLED');
  }
  if (rotate && current.SENTINEL_API_KEY) {
    const oldPrefix = /^snt_([a-f0-9]{12})_/.exec(current.SENTINEL_API_KEY)?.[1];
    if (oldPrefix) await IngestionKey.updateOne({ prefix: oldPrefix, revokedAt: null }, { $set: { revokedAt: new Date() } });
  }
  await mongoose.disconnect();

  console.log(`✔ Issued ingestion key ${key.masked} (stored as a hash; the full key is only in shopsphere/.env)`);
  console.log(`✔ Updated shopsphere/.env: ${written.join(', ') || 'nothing to change'}`);
  console.log('\nNext: restart ShopSphere (npm run shop:dev or npm run dev:all), then run npm run monitor:verify.\n');
}

main().catch((err) => fail((err as Error).message));

import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { renderConfig } from './config.mjs';
import { checkArtifacts } from './verify-build.mjs';

// Synthetic values only. These tests never open a database connection.
const base = {
  NODE_ENV: 'production',
  SENTINEL_RENDER_PILOT: 'true',
  RENDER_EXTERNAL_URL: 'https://example.onrender.com',
  PORT: '10000',
  SESSION_SECRET: 'x'.repeat(48),
  MONGODB_URI: 'mongodb+srv://test:fake%40value@cluster.example.mongodb.net/sentinel_test?retryWrites=true&w=majority',
};

test('pilot uses one secure origin and starts closed', () => {
  const cfg = renderConfig(base);
  assert.equal(cfg.CLIENT_ORIGIN, base.RENDER_EXTERNAL_URL);
  assert.equal(cfg.HOST, '0.0.0.0');
  assert.equal(cfg.COOKIE_SECURE, 'true');
  assert.equal(cfg.TRUST_PROXY, 'true');
  assert.equal(cfg.SERVE_FRONTEND, 'true');
  assert.equal(cfg.SENTINEL_REGISTRATION_OPEN, 'false');
  assert.equal(cfg.SENTINEL_RECOVERY_ENABLED, 'false');
  assert.equal(cfg.OBS_ENABLED, 'false');
  assert.equal(cfg.SENTINEL_COPILOT, 'false');
  assert.ok(!JSON.stringify(cfg).includes('fake%40value'));
});

test('explicit signup and custom HTTPS domain are supported', () => {
  const cfg = renderConfig({ ...base, CLIENT_ORIGIN: 'https://console.example.org/', SENTINEL_REGISTRATION_OPEN: 'true' });
  assert.equal(cfg.CLIENT_ORIGIN, base.RENDER_EXTERNAL_URL + ',https://console.example.org');
  assert.equal(cfg.SENTINEL_REGISTRATION_OPEN, 'true');
});

test('missing or unsafe settings fail with field names only', () => {
  for (const [key, invalid] of Object.entries({
    NODE_ENV: ['development'],
    SENTINEL_RENDER_PILOT: ['false'],
    RENDER_EXTERNAL_URL: [undefined, 'http://example.org', 'https://user:password@example.org'],
    CLIENT_ORIGIN: ['*', 'https://example.org/admin', 'https://one.example.org,https://two.example.org'],
    PORT: [undefined, '0', '99999', '1000-test'],
    SESSION_SECRET: [undefined, 'short', ' '.repeat(40)],
    MONGODB_URI: [
      undefined, 'invalid', 'mongodb://localhost:27018/sentinel',
      'mongodb+srv://test:private@cluster.example.mongodb.net/',
      'mongodb+srv://test:private@cluster.example.mongodb.net/admin',
      'mongodb+srv://test:private@cluster.example.org/db',
      base.MONGODB_URI + '&tls=false',
      base.MONGODB_URI + '&tlsAllowInvalidCertificates=true',
    ],
    SENTINEL_REGISTRATION_OPEN: ['maybe'],
    SENTINEL_RECOVERY_ENABLED: ['true'],
    SENTINEL_COPILOT: ['true'],
    OBS_ENABLED: ['true'],
  })) {
    for (const value of invalid) {
      assert.throws(() => renderConfig({ ...base, [key]: value }), { message: 'Invalid Render setting: ' + key });
    }
  }
});

test('release checks require the model and frontend bundle and reject public maps and env files', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'sentinel-render-'));
  const root = pathToFileURL(dir + sep);
  try {
    for (const folder of ['backend/dist', 'frontend/dist/assets', 'ml/models']) {
      await mkdir(new URL(folder, root), { recursive: true });
    }
    const write = (name, body) => writeFile(new URL(name, root), body);
    await write('backend/dist/server.js', '// test');
    await write('frontend/dist/index.html', '<script src="/assets/app.js"></script>');
    await assert.rejects(checkArtifacts(root), /model.json/);
    await write('ml/models/model.json', '{}');
    await assert.rejects(checkArtifacts(root), /compiled assets/);
    await write('frontend/dist/assets/app.js', '// test');
    await checkArtifacts(root);
    for (const name of ['frontend/dist/assets/app.js.map', 'frontend/dist/.env.production']) {
      await write(name, 'test');
      await assert.rejects(checkArtifacts(root), /source maps/);
      await rm(new URL(name, root));
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

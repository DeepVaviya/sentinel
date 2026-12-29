// Run against a fresh backend build. All state, accounts, port and process
// handles are generated here. Never use the developer's server or project.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { access } from 'node:fs/promises';
import { createServer } from 'node:net';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import mongoose from 'mongoose';
import request from 'supertest';

const entry = fileURLToPath(new URL('../backend/dist/server.js', import.meta.url));
await access(entry);
const dbName = 'sentinel_test_' + randomBytes(16).toString('hex');
const uri = 'mongodb://127.0.0.1:27018/' + dbName + '?directConnection=true';
const client = new mongoose.mongo.MongoClient(uri, { serverSelectionTimeoutMS: 3000, maxPoolSize: 2 });
const db = client.db(dbName);
const heads = db.collection('recovery_queue_v1');
const socket = createServer();
socket.listen(0, '127.0.0.1');
await once(socket, 'listening');
const port = socket.address().port;
await new Promise((resolve) => socket.close(resolve));
const url = 'http://127.0.0.1:' + port;
const api = request.agent(url);
const root = '/api/v1';
const secret = randomBytes(32).toString('hex');
let child, csrf;

async function halt() {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  const ended = once(child, 'exit', { signal: AbortSignal.timeout(5000) });
  assert.ok(child.kill('SIGKILL'), 'Could not interrupt the owned test backend');
  await ended;
}
async function boot(project = '') {
  await halt();
  child = spawn(process.execPath, [entry], {
    windowsHide: true,
    stdio: 'ignore',
    env: {
      ...Object.fromEntries(
        ['SystemRoot', 'PATH', 'TEMP', 'TMP', 'HOME', 'USERPROFILE'].flatMap((k) =>
          process.env[k] ? [[k, process.env[k]]] : [],
        ),
      ),
      NODE_ENV: 'test',
      HOST: '127.0.0.1',
      PORT: String(port),
      MONGODB_URI: uri,
      CLIENT_ORIGIN: url,
      SESSION_SECRET: secret,
      COOKIE_SECURE: 'false',
      BCRYPT_ROUNDS: '4',
      LOG_LEVEL: 'silent',
      SENTINEL_ANALYSIS_QUEUE: 'false',
      SENTINEL_CATALOG_MODEL: 'false',
      SENTINEL_COPILOT: 'false',
      OBS_ENABLED: 'false',
      SENTINEL_RECOVERY_PROJECT: project,
      SENTINEL_RECOVERY_ENABLED: project ? 'true' : 'false',
    },
  });
  await once(child, 'spawn');
  const deadline = Date.now() + 12000;
  while (Date.now() < deadline) {
    assert.equal(child.exitCode, null, 'Disposable backend exited before readiness');
    const res = await fetch(url + root + '/ready', {
      redirect: 'error',
      signal: AbortSignal.timeout(700),
    }).catch(() => null);
    if (res?.ok && (await res.json()).data?.status === 'ready') {
      console.log('Ready: disposable backend PID', child.pid);
      return;
    }
    await wait(150);
  }
  throw Error('Disposable backend readiness timeout');
}
function post(path, body, status = 200) {
  return api
    .post(root + path)
    .set('X-CSRF-Token', csrf)
    .send(body)
    .timeout(5000)
    .expect(status);
}
async function read(project) {
  const result = await api
    .get(root + '/recovery/' + project)
    .timeout(3500)
    .expect(200);
  assert.equal(result.body.data.enabled, true, 'Unexpected project pin');
  return result.body.data;
}
async function command(project, command, extra = {}) {
  const state = await read(project);
  const body = { project, command, revision: state.revision, run: state.runs[0]?.id, ...extra };
  await post('/recovery', body);
  return body;
}
async function until(project, match, timeout = 12000) {
  const end = Date.now() + timeout;
  let run;
  while (Date.now() < end) {
    run = (await heads.findOne({ _id: project }, { timeoutMS: 1200 }))?.run;
    if (run && match(run)) return run;
    if (run?.finished) break;
    await wait(75);
  }
  throw Error(
    'Unexpected state: ' + (run?.state ?? 'missing') + ' at ' + (run?.healthy ?? 0) + ' healthy readings',
  );
}
async function exercise(project, fault) {
  await boot(project);
  await command(project, 'start', { fault });
  for (const step of ['dry-run', 'request', 'approve']) await command(project, step);
  const queued = await command(project, 'execute');
  await post('/recovery', queued, 409);
  const first = await until(project, (r) => r.state === 'VERIFYING' && r.healthy === 1);
  assert.equal(first.id, queued.run);
  const revert = fault === 'http-errors';
  if (revert) {
    await command(project, 'stop');
    await until(project, (r) => r.state === 'ROLLING_BACK' && r.config.version === 3);
  }
  const oldPid = child.pid;
  await halt();
  const prior = (await heads.findOne({ _id: project })).run;
  assert.equal(prior.state, revert ? 'ROLLING_BACK' : 'VERIFYING');
  console.log(
    'Interrupted',
    fault,
    'at',
    prior.state,
    'revision',
    prior.config.version,
    'healthy',
    prior.healthy,
  );
  await boot(project);
  assert.notEqual(child.pid, oldPid);
  const done = await until(project, (r) => Boolean(r.finished));
  assert.equal(done.id, prior.id);
  assert.deepEqual(done.events.slice(0, prior.events.length), prior.events);
  assert.equal(done.events.filter((e) => e.state === 'EXECUTING').length, 1);
  assert.equal(done.events.filter((e) => e.message.startsWith('Applied ')).length, 1);
  assert.equal(done.approval, prior.approval);
  assert.equal(done.state, revert ? 'ROLLED_BACK' : 'SUCCEEDED');
  if (revert) {
    assert.deepEqual(done.config, { ...prior.snapshot, version: 3 });
    assert.equal(done.events.at(-1).sample.errorPct, 100);
    assert.equal(
      done.events.some((e) => e.state === 'SUCCEEDED'),
      false,
    );
    assert.equal((await read(project)).stopped, true);
  } else {
    assert.deepEqual(done.config.completed, [1, 2, 3]);
    assert.equal(done.healthy, 4);
    assert.equal(done.config.version, 2);
  }
  await post('/recovery', queued, 409);
  const after = await read(project);
  assert.equal(after.runs.length, 1);
  assert.equal(after.runs[0].events.length, done.events.length);
  assert.equal(after.stats.rollbacks, revert ? 1 : 0);
  console.log('PASS', fault, done.state, 'one application, audit preserved, duplicate refused');
}

let owned = false;
try {
  await client.connect();
  assert.equal((await db.listCollections().toArray()).length, 0);
  await db.createCollection('restart_test_marker');
  owned = true;
  await boot();
  csrf = (await api.get(root + '/auth/csrf').expect(200)).body.data.csrfToken;
  const registered = await post(
    '/auth/register',
    {
      name: 'Restart Test',
      organizationName: 'Recovery test',
      email: 'restart@example.test',
      password: randomBytes(24).toString('hex'),
    },
    201,
  );
  csrf = registered.body.data.csrfToken;
  for (const fault of ['backlog', 'http-errors']) {
    const created = await post('/projects', { name: 'Restart ' + fault, environment: 'development' }, 201);
    await exercise(created.body.data.id, fault);
  }
} finally {
  try {
    await halt();
    if (owned && /^sentinel_test_[a-f0-9]{32}$/.test(dbName) && db.databaseName === dbName) {
      await db.dropDatabase();
      console.log('Removed this run’s disposable test database.');
    }
  } finally {
    await client.close();
  }
}

import test from 'node:test';
import assert from 'node:assert/strict';
import { features } from '../src/index.js';
import { challengeSchema, expandedDesign, expandedSchema, schema, switches } from '../experiments/design.js';
import { evaluate } from '../experiments/report.js';
import { expandedData } from '../training/prepare-expanded.js';
import { pilotData } from '../training/prepare-colab.js';

function recorded() {
  const seed = 60626;
  return {
    source: 'shopsphere',
    schema: expandedSchema,
    seed,
    windowSeconds: 4,
    windowsPerRun: 3,
    features,
    runs: expandedDesign(seed).map((spec) => ({
      ...spec,
      windows: Array.from({ length: 3 }, () => ({
        elapsedMs: 4000,
        visits: spec.visitsPerSecond * 4,
        skipped: 0,
        p95VisitMs: 80,
        x: [2, 3, 0],
        note: 'never include this field',
      })),
    })),
  };
}

test('expanded schedule keeps mild challenge strengths entirely held out', () => {
  const data = recorded();
  const plan = expandedDesign(data.seed);
  assert.deepEqual(plan, expandedDesign(data.seed));
  assert.notDeepEqual(plan, expandedDesign(data.seed + 1));
  assert.equal(new Set(plan.map((s) => s.id)).size, 50);
  const report = evaluate(data);
  assert.equal(report.trainRuns, 28);
  assert.equal(report.testRuns, 22);
  assert.equal(report.fixed.total, 66);
  for (const rate of [2, 3, 5, 6]) {
    const batch = plan.filter((s) => s.visitsPerSecond === rate);
    const train = batch.filter((s) => s.split === 'train');
    const test = batch.filter((s) => s.split === 'test');
    assert.deepEqual(new Set(train.map((s) => s.label)), new Set([0, 1, 2, 3]));
    assert.deepEqual(new Set(test.map((s) => s.label)), new Set([0, 1, 2, 3]));
    assert.ok(test.some((s) => s.queryDelayMs === 45));
    assert.ok(test.some((s) => s.cpuPercent === 20));
    assert.ok(!train.some((s) => s.queryDelayMs === 45 || s.cpuPercent === 20));
  }
});

test('expanded switches obey the allow-list even if input values change and restore after failure', async () => {
  const control = switches(expandedSchema);
  assert.throws(() => switches('unknown'));
  for (const spec of expandedDesign(60626)) {
    await assert.rejects(
      control.during({ ...spec, queryDelayMs: 10000, ttlSeconds: 0 }, async () => {
        assert.equal(control.read().ttlSeconds, spec.ttlSeconds ?? 60);
        assert.equal(control.read().queryDelayMs, spec.queryDelayMs ?? 0);
        throw Error('abort measurement');
      }),
      /abort measurement/,
    );
    assert.equal(control.read().namespace, 'preflight');
  }
});

test('expanded notebook input includes only run groups, selected metrics and test conditions', () => {
  const data = recorded();
  const payload = expandedData(data);
  assert.ok(!JSON.stringify(payload).includes('never include'));
  assert.equal(payload.rows.length, 150);
  assert.equal(Object.keys(payload.testConditions).length, 22);
  for (const [group, split, label, ...x] of payload.rows) {
    assert.equal(group in payload.testConditions, split === 'test');
    assert.equal(label, data.runs[group].label);
    assert.deepEqual(x, [2, 3, 0]);
  }
  assert.throws(() => pilotData(data));
});

test('training rejects fixture, older matrices, skipped visits, relabeling and split leakage', () => {
  for (const mutate of [
    (d) => (d.source = 'fixture'),
    (d) => (d.schema = schema),
    (d) => (d.schema = challengeSchema),
    (d) => (d.runs.find((r) => r.split === 'test').split = 'train'),
    (d) => (d.runs.find((r) => r.queryDelayMs === 45).queryDelayMs = 30),
    (d) => (d.runs[0].label = 42),
    (d) => {
      const w = d.runs[0].windows[0];
      w.visits--;
      w.skipped++;
    },
  ]) {
    const data = recorded();
    mutate(data);
    assert.throws(() => expandedData(data));
  }
});

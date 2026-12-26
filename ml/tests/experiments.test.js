import test from 'node:test';
import assert from 'node:assert/strict';
import { features } from '../src/index.js';
import { challengeDesign, challengeSchema, schema, design, fixture, measure, switches } from '../experiments/design.js';
import { evaluate, threshold, validateDataset } from '../experiments/report.js';
import { notebook, pilotData } from '../training/prepare-colab.js';

test('Colab export keeps whole runs separate and omits unrelated fields', () => {
  const data = example();
  assert.throws(() => pilotData(data), /full ShopSphere/);
  data.source = 'shopsphere';
  data.runs[0].windows[0].privateNote = 'do-not-include';
  const { rows } = pilotData(data);
  assert.equal(rows.length, 84);
  assert.equal(rows.filter((r) => r[1] === 'train').length, 42);
  assert.equal(new Set(rows.map(([group, split]) => group + split)).size, 28);
  assert.ok(!JSON.stringify(notebook(data)).includes('do-not-include'));
  const w = data.runs[0].windows[0];
  w.skipped++;
  w.visits--;
  assert.throws(() => pilotData(data), /skipped/);
});

function example() {
  const vectors = [
    [2, 5, 0],
    [250, 10, 0],
    [5, 80, 0],
    [5, 10, 85],
  ];
  return {
    schema,
    id: 'unit',
    source: 'fixture',
    features,
    seed: 42,
    repeats: 2,
    windowSeconds: 4,
    windowsPerRun: 3,
    runs: design(42).map((r) => ({
      ...r,
      windows: Array.from({ length: 3 }, () => ({
        x: [...vectors[r.label]],
        visits: r.visitsPerSecond * 4,
        elapsedMs: 4000,
        skipped: 0,
        p95VisitMs: 100,
      })),
    })),
  };
}

test('seeded traffic has complete, disjoint and balanced run assignments per scenario', () => {
  const plan = design(123, 3);
  assert.deepEqual(plan, design(123, 3));
  assert.notDeepEqual(plan, design(124, 3));
  assert.equal(new Set(plan.map((r) => r.id)).size, 42);
  for (const r of plan) {
    const group = plan.filter(
      (s) => r.level === s.level && r.fault === s.fault && r.visitsPerSecond === s.visitsPerSecond,
    );
    assert.equal(group.filter((s) => s.split === 'test').length, 1);
    assert.equal(group.filter((s) => s.split === 'train').length, 2);
  }
  for (const n of [0, -1, 6, 1.5, Infinity]) assert.throws(() => design(123, n));
});
test('challenge runs are evaluation only with separate rates, bounded faults and full windows', async () => {
  const data = example();
  data.source = 'shopsphere';
  data.schema = challengeSchema;
  delete data.repeats;
  const plan = challengeDesign(data.seed);
  assert.deepEqual(challengeDesign(data.seed), plan);
  assert.notDeepEqual(challengeDesign(data.seed + 1), plan);
  assert.equal(new Set(plan.map((r) => r.id)).size, 18);
  assert.deepEqual(new Set(plan.map((r) => r.visitsPerSecond)), new Set([3, 5]));
  const control = switches(true);
  for (const r of plan) {
    assert.equal(r.split, 'test');
    assert.ok((r.cpuPercent ?? 0) <= 65);
    await control.during(r, async () => {
      assert.equal(control.read().queryDelayMs, r.queryDelayMs ?? 0);
      assert.equal(control.read().ttlSeconds, r.ttlSeconds ?? 60);
      await assert.rejects(measure(null, r.visitsPerSecond, 4, AbortSignal.abort()), { name: 'AbortError' });
    });
    assert.equal(control.read().namespace, 'preflight');
  }
  data.runs = plan.map((r) => ({
    ...r,
    windows: data.runs[0].windows.map((w) => ({ ...w, visits: 4 * r.visitsPerSecond })),
  }));
  const report = evaluate(data);
  assert.equal(report.trainRuns, 0);
  assert.equal(report.fixed.total, 54);
  assert.throws(() => pilotData(data), /full ShopSphere/);
  const slow = data.runs.find((r) => r.queryDelayMs === 45);
  slow.queryDelayMs = 120;
  assert.throws(() => validateDataset(data), /mislabeled/);
  slow.queryDelayMs = 45;
  slow.split = 'train';
  assert.throws(() => validateDataset(data), /leaking/);
});
test('faults cannot overlap and are always restored after failure', async () => {
  const control = switches();
  for (const run of design(1).slice(0, 28)) {
    await assert.rejects(
      control.during(run, async () => {
        assert.equal(control.read().ttlSeconds, run.ttlSeconds ?? 60);
        assert.equal(control.read().queryDelayMs, run.queryDelayMs ?? 0);
        await assert.rejects(
          control.during(run, async () => {}),
          /overlapping/,
        );
        throw Error('interrupted');
      }),
      /interrupted/,
    );
    assert.deepEqual(control.read(), { namespace: 'preflight', ttlSeconds: 60, queryDelayMs: 0 });
  }
});
test('isolates warmed keys and aborts traffic without publishing a partial window', async () => {
  const control = switches(),
    catalog = fixture(control.read);
  for (const r of design(10).filter((x) => x.label === 0)) {
    await control.during(r, async () => {
      assert.equal((await catalog.visit(1)).miss, true);
      assert.equal((await catalog.visit(1)).miss, false);
      await assert.rejects(measure(catalog.visit, 2, 2, AbortSignal.abort()), { name: 'AbortError' });
      await assert.rejects(measure(catalog.visit, 100, 2), /bounds/);
    });
  }
});
test('excludes training windows from both baselines and keeps the frozen classifier', () => {
  const data = example();
  const report = evaluate(data);
  assert.equal(report.testRuns, 14);
  assert.equal(report.trainRuns, 14);
  assert.equal(report.fixed.total, 42);
  assert.equal(report.fixed.correct, 42);
  assert.equal(report.logistic.total, 42);
  assert.match(report.logistic.version, /^lr-/);
  for (const r of data.runs) if (r.split === 'train') for (const w of r.windows) w.x = [1, 0, 0];
  assert.deepEqual(evaluate(data), report);
  assert.equal(threshold([100, 1, 2]), 1);
});
test('rejects leakage, incomplete recordings, bad features and edited labels', () => {
  for (const mutate of [
    (d) => d.runs.pop(),
    (d) => d.runs.push(d.runs[0]),
    (d) => d.runs[0].windows.pop(),
    (d) => {
      d.runs[0].split = d.runs[0].split === 'test' ? 'train' : 'test';
    },
    (d) => {
      d.runs[0].label = 99;
    },
    (d) => {
      d.runs[0].windows[0].x[0] = NaN;
    },
    (d) => {
      d.runs[0].windows[0].visits = 0;
    },
    (d) => {
      d.runs[0].windows[0].x[2] = 105;
    },
  ]) {
    const data = example();
    mutate(data);
    assert.throws(() => validateDataset(data));
  }
});

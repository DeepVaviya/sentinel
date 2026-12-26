import test from 'node:test';
import assert from 'node:assert/strict';
import { features } from '../src/index.js';
import { calibrationDesign, calibrationSchema, expandedSchema, switches } from '../experiments/design.js';
import { calibrationData } from '../training/prepare-calibration.js';
import { expandedData } from '../training/prepare-expanded.js';
import { pilotData } from '../training/prepare-colab.js';

function example() {
  return {
    schema: calibrationSchema,
    seed: 60627,
    source: 'shopsphere',
    features,
    windowSeconds: 4,
    windowsPerRun: 3,
    runs: calibrationDesign(60627).map((run) => ({
      ...run,
      windows: Array.from({ length: 3 }, () => ({
        x: [4, 5, 0],
        elapsedMs: 4010,
        visits: run.visitsPerSecond * 4,
        skipped: 0,
        p95VisitMs: 40,
        privateNote: 'omit from export',
      })),
    })),
  };
}

test('calibration adds only healthy training groups and reserves 39 independent test trials', async () => {
  const data = example();
  const control = switches(calibrationSchema);
  const train = data.runs.filter((r) => r.split === 'train');
  assert.equal(new Set(data.runs.map((r) => r.id)).size, 49);
  assert.equal(train.length, 10);
  assert.ok(train.every((r) => r.label === 0));
  assert.deepEqual(new Set(train.map((r) => r.visitsPerSecond)), new Set([2, 3, 4, 5, 6]));
  const payload = calibrationData(data);
  assert.equal(payload.testRuns.length, 39);
  assert.equal(payload.fixed.total, 117);
  assert.equal(payload.testRuns.filter((r) => data.runs[r.group].label === 0).length, 15);
  assert.ok(!JSON.stringify(payload).includes('omit from export'));
  for (const r of data.runs) {
    await control.during(r, async () => {
      assert.equal(control.read().ttlSeconds, r.ttlSeconds ?? 60);
      assert.equal(control.read().queryDelayMs, r.queryDelayMs ?? 0);
    });
    assert.equal(control.read().namespace, 'preflight');
  }
  assert.throws(() => expandedData(data));
  assert.throws(() => pilotData(data));
});

test('calibration rejects reassignment, replayed groups, incomplete windows and unrelated sources', () => {
  for (const change of [
    (d) => (d.runs.find((r) => r.label === 1).split = 'train'),
    (d) => (d.runs[1] = d.runs[0]),
    (d) => (d.schema = expandedSchema),
    (d) => (d.source = 'fixture'),
    (d) => {
      const w = d.runs[0].windows[0];
      w.visits--;
      w.skipped++;
    },
  ]) {
    const d = example();
    change(d);
    assert.throws(() => calibrationData(d));
  }
});

import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  InferenceService,
  InvalidModelInputError,
  ModelUnavailableError,
} from '../services/inference.service.js';
import { DEFAULT_MODEL_PATH } from '../config/paths.js';

describe('InferenceService', () => {
  it('loads the trained model once and classifies the four reference cases', async () => {
    const svc = new InferenceService(DEFAULT_MODEL_PATH);
    expect(await svc.load()).toBe(true);
    const cases: Array<[number[], number]> = [
      [[32, 28, 10], 0],
      [[290, 28, 10], 1],
      [[32, 75, 10], 2],
      [[100, 28, 70], 3],
    ];
    for (const [x, expected] of cases) {
      const p = svc.predict(x);
      expect(p.classIndex).toBe(expected);
      expect(p.probabilities.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 9);
      expect(p.confidence).toBe(Math.max(...p.probabilities));
      expect(p.modelVersion).toMatch(/^lr-[0-9a-f]{10}$/);
      expect(() => new Date(p.predictedAt).toISOString()).not.toThrow();
    }
    expect(svc.info()).toMatchObject({
      available: true,
      classes: ['Healthy', 'Database slowdown', 'Worker saturation', 'Cache misses'],
    });
  });

  it('rejects invalid inputs', async () => {
    const svc = new InferenceService(DEFAULT_MODEL_PATH);
    await svc.load();
    expect(() => svc.predict([1, 2])).toThrow(InvalidModelInputError);
    expect(() => svc.predict([1, 2, Number.NaN])).toThrow(InvalidModelInputError);
    expect(() => svc.predict([-5, 20, 10])).toThrow(InvalidModelInputError);
    expect(() => svc.predict([50, 150, 10])).toThrow(InvalidModelInputError);
  });

  it('degrades gracefully when the model is missing or invalid', async () => {
    const missing = new InferenceService(join(tmpdir(), 'does-not-exist.json'));
    expect(await missing.load()).toBe(false);
    expect(missing.available).toBe(false);
    expect(() => missing.predict([32, 28, 10])).toThrow(ModelUnavailableError);
    expect(missing.info().error).toBeTruthy();

    const dir = mkdtempSync(join(tmpdir(), 'sentinel-model-'));
    const bad = join(dir, 'model.json');
    writeFileSync(bad, JSON.stringify({ mean: [1, 2, 3], scale: [1, 1, 1], weights: [[1]] }));
    const invalid = new InferenceService(bad);
    expect(await invalid.load()).toBe(false);
    expect(invalid.info().available).toBe(false);
  });
});

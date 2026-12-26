import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { features, names, modelVersion, predict, validateModel } from '../src/index.js';
import { challengeDesign, challengeSchema, design, schema } from './design.js';

export const root = fileURLToPath(new URL('../datasets/v1/', import.meta.url));
export const model = validateModel(
  JSON.parse(readFileSync(new URL('../models/model.json', import.meta.url), 'utf8')),
);
export const limits = [100, 50, 45];
export function threshold(x) {
  const ratios = x.map((v, i) => v / limits[i]);
  const highest = Math.max(...ratios);
  return highest < 1 ? 0 : ratios.indexOf(highest) + 1;
}
const logistic = (x) => {
  const scores = predict(x, model);
  return scores.indexOf(Math.max(...scores));
};

export function validateDataset(data) {
  const challenge = data.schema === challengeSchema;
  if (
    (challenge ? data.windowsPerRun !== 3 || data.repeats !== undefined : data.schema !== schema) ||
    !['fixture', 'shopsphere'].includes(data.source) ||
    JSON.stringify(data.features) !== JSON.stringify(features) ||
    ![1, 3].includes(data.windowsPerRun) ||
    data.windowSeconds !== (data.windowsPerRun === 1 ? 2 : 4)
  )
    throw Error('Invalid dataset metadata');
  const plan = challenge ? challengeDesign(data.seed) : design(data.seed, data.repeats);
  const expected = new Map(plan.map((r) => [r.id, r]));
  for (const run of data.runs) {
    const spec = expected.get(run.id);
    if (!spec || Object.entries(spec).some(([k, v]) => run[k] !== v))
      throw Error('Duplicate, mislabeled or leaking run');
    expected.delete(run.id);
    if (!Array.isArray(run.windows) || run.windows.length !== data.windowsPerRun)
      throw Error('Incomplete run');
    for (const w of run.windows) {
      if (
        !Array.isArray(w.x) ||
        w.x.length !== 3 ||
        w.x.some((v, i) => !Number.isFinite(v) || v < 0 || (i > 0 && v > 100)) ||
        !Number.isInteger(w.visits) ||
        w.visits <= 0 ||
        !Number.isInteger(w.skipped) ||
        w.skipped < 0 ||
        w.visits + w.skipped !== data.windowSeconds * run.visitsPerSecond ||
        !Number.isFinite(w.elapsedMs) ||
        w.elapsedMs <= 0 ||
        !Number.isFinite(w.p95VisitMs) ||
        w.p95VisitMs < 0
      )
        throw Error('Invalid measurement');
    }
  }
  if (expected.size) throw Error('Incomplete design');
}

export function evaluate(data) {
  validateDataset(data);
  const test = data.runs.filter((r) => r.split === 'test');
  function score(classify) {
    const matrix = names.map(() => names.map(() => 0));
    let correct = 0,
      total = 0;
    for (const run of test)
      for (const { x } of run.windows) {
        const predicted = classify(x);
        matrix[run.label][predicted]++;
        correct += Number(run.label === predicted);
        total++;
      }
    const recall = matrix.map((row, i) => row[i] / row.reduce((a, b) => a + b, 0));
    return {
      correct,
      total,
      accuracy: correct / total,
      balancedAccuracy: recall.reduce((a, b) => a + b, 0) / names.length,
      recall,
      matrix,
    };
  }
  return {
    dataset: data.id,
    source: data.source,
    classes: names,
    trainRuns: data.runs.length - test.length,
    testRuns: test.length,
    skippedVisits: data.runs.flatMap((r) => r.windows).reduce((n, w) => n + w.skipped, 0),
    fixed: { limits, ...score(threshold) },
    logistic: { version: modelVersion(model), ...score(logistic) },
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const id = process.argv[2];
  if (!/^(fixture|shopsphere)-[a-f0-9-]{36}$/.test(id ?? ''))
    throw Error('Pass the dataset ID printed by experiment:run');
  const data = JSON.parse(readFileSync(resolve(root, id, 'dataset.json'), 'utf8'));
  if (data.id !== id) throw Error('Dataset ID mismatch');
  console.log(JSON.stringify(evaluate(data), null, 2));
}

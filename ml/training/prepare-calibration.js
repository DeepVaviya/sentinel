import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { calibrationSchema } from '../experiments/design.js';
import { evaluate, root } from '../experiments/report.js';
import { pilotData } from './prepare-colab.js';
import { expandedData } from './prepare-expanded.js';

const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const trainingHash = '9fc11589bd166e76328e131a15377f4fe4dc9f0d8d7885018ac1b7f055bcc646';
const archiveHash = '475d8cc6e0ccfb6f396a3a64d9927bcd942a3ddb4410c1bd43ca7f3ed93d0086';

export function calibrationData(fresh) {
  if (fresh.source !== 'shopsphere' || fresh.schema !== calibrationSchema)
    throw Error('Expected a fresh ShopSphere calibration matrix');
  const { skippedVisits, fixed, logistic, classes } = evaluate(fresh);
  if (skippedVisits) throw Error('Incomplete traffic. Repeat the affected runs before training.');
  const rows = fresh.runs.flatMap((run, group) =>
    run.windows.map(({ x }) => [group, run.split, run.label, ...x]),
  );
  const testRuns = fresh.runs.flatMap((run, group) =>
    run.split === 'test'
      ? [{ group, durationMs: run.windows.map((w) => w.elapsedMs), level: run.level }]
      : [],
  );
  return { rows, testRuns, fixed, logistic, classes, features: fresh.features };
}

export function calibrationNotebook(fresh, expanded, original, archive) {
  const data = calibrationData(fresh);
  const prior = [expandedData(expanded), pilotData(original)].map(({ rows }) =>
    rows.filter((row) => row[1] === 'train'),
  );
  if (hash(JSON.stringify(prior)) !== trainingHash || hash(archive) !== archiveHash)
    throw Error('Expected the verified Phase 6C training inputs and archive');
  let next = fresh.runs.length;
  for (const rows of prior) {
    const ids = new Map();
    for (const [group, ...values] of rows) {
      if (!ids.has(group)) ids.set(group, next++);
      data.rows.push([ids.get(group), ...values]);
    }
  }
  const payload = JSON.stringify({ ...data, previous: archive.toString('base64'), archiveHash });
  const script = readFileSync(new URL('./phase6_calibration.py', import.meta.url), 'utf8');
  const code = (source) => ({ cell_type: 'code', metadata: {}, source, outputs: [], execution_count: null });
  return {
    nbformat: 4,
    nbformat_minor: 4,
    metadata: { kernelspec: { display_name: 'Python 3', language: 'python', name: 'python3' } },
    cells: [
      {
        cell_type: 'markdown',
        metadata: {},
        source: [
          '# Sentinel AI | Phase 6D · False alarms and confidence\n',
          'Choose **Runtime → Run all** in a fresh Colab CPU session. No other uploads are needed. ',
          'The final cell downloads **Sentinel-Phase6D.zip**.\n\n',
          'The training split includes extra healthy traffic. Four-fold validation keeps each run together. ',
          'Only fresh runs enter the final evaluation. CPU measures the experiment thread. ',
          'Unknown means the prediction needs review. These controlled trials cannot establish unseen fault detection or live alarm rates.',
        ],
      },
      code(
        `# @title Load measurements and the verified Phase 6C baseline\nimport json\ndata = json.loads(r'''${payload}''')`,
      ),
      ...script.split(/^# %%.*$/m).map((part) => code(part.trim())),
    ],
  };
}

function load(id) {
  if (!/^shopsphere-[a-f0-9-]{36}$/.test(id ?? '')) throw Error('Expected a ShopSphere dataset ID');
  const data = JSON.parse(readFileSync(join(root, id, 'dataset.json'), 'utf8'));
  if (data.id !== id) throw Error('Dataset ID mismatch');
  return data;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [fresh, expanded, original, zip] = process.argv.slice(2);
  const doc = calibrationNotebook(load(fresh), load(expanded), load(original), readFileSync(zip));
  const path = join(root, fresh, 'Sentinel-Phase6D.ipynb');
  writeFileSync(path, JSON.stringify(doc, null, 2) + '\n');
  console.log(path);
}

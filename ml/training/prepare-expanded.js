// Build a single CPU notebook without including ShopSphere records or environment data.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expandedSchema } from '../experiments/design.js';
import { evaluate, root } from '../experiments/report.js';
import { pilotData } from './prepare-colab.js';

const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');

// Pin the reviewed Phase 6 pilot pair. Never infer training eligibility from a folder name.
const pilotRowsHash = '4170287d3e7dd1d781262f93d0788767c26c151bd2a8d69a5494314e4354077e';
const pilotZipHash = '6f684122454b7310ac49afda344586a965ab360c46d3fb02696db9b9e633d682';

export function expandedData(data) {
  if (data.schema !== expandedSchema || data.source !== 'shopsphere')
    throw Error('Expected a fresh expanded ShopSphere matrix');
  const { fixed, logistic, skippedVisits, classes } = evaluate(data);
  if (skippedVisits) throw Error('Cannot train with skipped visits');
  const rows = data.runs.flatMap((run, index) =>
    run.windows.map(({ x }) => [index, run.split, run.label, ...x]),
  );
  // Only the post-selection evaluation uses these controlled condition names.
  const testConditions = {};
  data.runs.forEach((run, index) => {
    if (run.split !== 'test') return;
    const condition = [
      'Healthy',
      `Query delay ${run.queryDelayMs} ms`,
      `CPU duty ${run.cpuPercent}%`,
      `Cache TTL ${run.ttlSeconds} s`,
    ][run.label];
    testConditions[index] = condition;
  });
  return { rows, testConditions, fixed, logistic, classes, features: data.features };
}

export function expandedNotebook(data, original, archive) {
  const payload = expandedData(data);
  const training = pilotData(original).rows.filter((row) => row[1] === 'train');
  if (digest(JSON.stringify(training)) !== pilotRowsHash || digest(archive) !== pilotZipHash)
    throw Error('Pilot training rows or ZIP differ from the reviewed Phase 6 pilot');
  // IDs are local to a recording. Give the older groups their own range.
  for (const [group, ...row] of training) payload.rows.push([data.runs.length + group, ...row]);
  payload.pilot = archive.toString('base64');
  payload.pilotHash = pilotZipHash;
  const input = JSON.stringify(payload);
  const script = readFileSync(new URL('./phase6_expanded.py', import.meta.url), 'utf8');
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
          '# Sentinel AI | Phase 6C · Mild fault detection\n',
          'Choose **Runtime → Run all** on a fresh CPU runtime. All measurements and the frozen pilot are embedded. ',
          'No Drive mount, credentials or GPU are needed. The final cell downloads **Sentinel-Phase6C.zip**.\n\n',
          'Models compete using training runs only. Fresh test runs measure the selected model once, including ',
          '45 ms query delays and 20% CPU duty. The CPU feature measures the experiment thread. ',
          'These results cover controlled catalog traffic. Keep the deployed model unchanged.',
        ],
      },
      code(
        `# @title Load embedded measurements and frozen pilot\nimport json\ndata = json.loads(r'''${input}''')`,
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
  const [fresh, pilot, zip] = process.argv.slice(2);
  const result = expandedNotebook(load(fresh), load(pilot), readFileSync(zip));
  const path = join(root, fresh, 'Sentinel-Phase6C.ipynb');
  writeFileSync(path, JSON.stringify(result, null, 2) + '\n');
  console.log(path);
}

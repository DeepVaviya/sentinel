// Build a self-contained notebook next to an ignored Phase 5 dataset.
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { evaluate, root } from '../experiments/report.js';
import { features, names } from '../src/index.js';
import { schema } from '../experiments/design.js';

export function pilotData(data) {
  if (data.schema !== schema || data.source !== 'shopsphere' || data.windowsPerRun !== 3)
    throw Error('Use a full ShopSphere matrix.');
  const { fixed, logistic, skippedVisits } = evaluate(data);
  if (skippedVisits) throw Error('Use a complete matrix without skipped visits.');
  // Allow-list only numerical measurements, labels, split membership and local group numbers.
  const rows = data.runs.flatMap((r, group) =>
    r.windows.map(({ x }) => [group, r.split, r.label, ...x]),
  );
  return { features, classes: names, rows, fixed, logistic };
}

export function notebook(data) {
  const payload = pilotData(data);
  const code = (source) => ({ cell_type: 'code', metadata: {}, source, outputs: [], execution_count: null });
  const script = readFileSync(new URL('./phase6_pilot.py', import.meta.url), 'utf8');
  return {
    nbformat: 4,
    nbformat_minor: 4,
    metadata: { kernelspec: { display_name: 'Python 3', language: 'python', name: 'python3' } },
    cells: [
      {
        cell_type: 'markdown',
        metadata: {},
        source: [
          '# Sentinel AI | Phase 6 training pilot\n',
          'Use a fresh CPU runtime and choose **Runtime → Run all**. The measured catalog windows are included. ',
          'The notebook installs missing Python dependencies and downloads a ZIP with metrics and a candidate ONNX model. ',
          'Keep the existing Sentinel model in place.\n\n',
          'The experiment thread approximates worker CPU. Windows within a run are related. ',
          'These scores describe controlled catalog experiments only. Collect independent runs before deployment.',
        ],
      },
      code(`import json\ndata = json.loads(r'''${JSON.stringify(payload)}''')`),
      ...script.split(/^# %%.*$/m).map((s) => code(s.trim())),
    ],
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const id = process.argv[2] ?? '';
  if (!/^shopsphere-[a-f0-9-]{36}$/.test(id)) throw Error('Pass a ShopSphere dataset ID.');
  const dir = join(root, id);
  const data = JSON.parse(readFileSync(join(dir, 'dataset.json'), 'utf8'));
  if (data.id !== id) throw Error('Dataset ID mismatch.');
  const path = join(dir, 'Sentinel-Phase6.ipynb');
  writeFileSync(path, JSON.stringify(notebook(data), null, 2) + '\n');
  console.log(path);
}

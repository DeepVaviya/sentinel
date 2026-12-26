import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { features } from '../src/index.js';
import {
  calibrationSchema,
  challengeSchema,
  customDesigns,
  design,
  expandedSchema,
  fixture,
  measure,
  schema,
  switches,
} from './design.js';
import { evaluate, root } from './report.js';

async function run() {
  const { values: options } = parseArgs({
    options: {
      plan: { type: 'boolean' },
      quick: { type: 'boolean' },
      fixture: { type: 'boolean' },
      seed: { type: 'string', default: '42' },
      repeats: { type: 'string' },
      challenge: { type: 'boolean' },
      expanded: { type: 'boolean' },
      calibration: { type: 'boolean' },
    },
  });
  const selected = [
    options.challenge && challengeSchema,
    options.expanded && expandedSchema,
    options.calibration && calibrationSchema,
  ].filter(Boolean);
  if (selected.length > 1) throw Error('Invalid argument: select a single matrix');
  const matrix = selected[0] ?? schema;
  const custom = customDesigns.get(matrix);
  if (custom && (options.quick || options.repeats !== undefined))
    throw Error('Invalid argument: this matrix uses fixed full windows and repetition counts');
  const seed = Number(options.seed),
    repeats = Number(options.repeats ?? '2');
  const specs = custom ? custom(seed) : design(seed, repeats);
  const source = options.fixture ? 'fixture' : 'shopsphere';
  const windowsPerRun = options.quick ? 1 : 3,
    windowSeconds = options.quick ? 2 : 4;
  console.log(
    source,
    specs.length,
    'runs,',
    specs.length * windowsPerRun * windowSeconds,
    'seconds of sampling plus warm-ups.',
  );
  if (options.plan) {
    console.table(specs.map(({ id, split }) => ({ id, split })));
    return;
  }
  if (process.env.NODE_ENV === 'production') throw Error('Local experiments only');
  const control = switches(matrix);
  const stop = new AbortController();
  const abort = () => stop.abort();
  process.once('SIGINT', abort);
  process.once('SIGTERM', abort);
  const id = source + '-' + randomUUID();
  const data = {
    schema: matrix,
    id,
    source,
    features,
    seed,
    ...(custom ? {} : { repeats }),
    windowsPerRun,
    windowSeconds,
    startedAt: new Date().toISOString(),
    runs: [],
  };
  let catalog;
  try {
    if (options.fixture) catalog = fixture(control.read);
    else {
      // Use the workspace's in-process TypeScript runner. No dev server or child compiler.
      const { runnerImport } = await import('vite');
      const {
        module: { openCatalog },
      } = await runnerImport('./shopsphere/scripts/experiment.ts', {
        resolve: { noExternal: [/^@shopsphere\//] },
      });
      catalog = await openCatalog(control.read);
    }
    for (const spec of specs) {
      stop.signal.throwIfAborted();
      const windows = [];
      await control.during(spec, async () => {
        // A distinct cache namespace per run prevents state leaking across split boundaries.
        for (let page = 1; page <= 4; page++) {
          stop.signal.throwIfAborted();
          await catalog.visit(page);
        }
        if ((await catalog.visit(4)).miss) throw Error('Cache did not warm. Check Redis.');
        for (let i = 0; i < windowsPerRun; i++)
          windows.push(await measure(catalog.visit, spec.visitsPerSecond, windowSeconds, stop.signal));
      });
      data.runs.push({ ...spec, windows });
      console.log(data.runs.length + '/' + specs.length, spec.id, spec.split);
    }
  } finally {
    await catalog?.close();
    process.off('SIGINT', abort);
    process.off('SIGTERM', abort);
  }
  stop.signal.throwIfAborted();
  data.finishedAt = new Date().toISOString();
  const report = evaluate(data);
  const dir = join(root, id);
  await mkdir(root, { recursive: true });
  await mkdir(dir);
  await writeFile(join(dir, 'dataset.json'), JSON.stringify(data, null, 2) + '\n', { flag: 'wx' });
  await writeFile(join(dir, 'report.json'), JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
  console.log(
    'Dataset',
    id,
    '· held-out windows',
    report.fixed.total,
    '· skipped visits',
    report.skippedVisits,
  );
  console.log(
    'Fixed threshold accuracy',
    report.fixed.accuracy,
    '· Logistic accuracy',
    report.logistic.accuracy,
  );
  console.log('npm run experiment:report --', id);
}
run().catch((err) => {
  // Driver errors can embed a connection URI. Only expose expected, non-sensitive diagnostics.
  const safe =
    /^(Use an integer|Only local ShopSphere|Experiments are disabled|Local experiments|The local ShopSphere|Experiment startup failed|Cache did not warm|Catalog returned HTTP|Redis disconnected|Invalid measurement|No completed visits|Unknown option|Invalid argument)/;
  console.error(
    err.name === 'AbortError'
      ? 'Experiment cancelled.'
      : safe.test(err.message)
        ? err.message
        : 'Experiment failed. Check local dependencies, the SDK build and dataset directory. Error code ' +
          (err.code ?? err.name),
  );
  process.exitCode = 1;
});

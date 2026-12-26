import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { REPO_ROOT } from '../../config/paths.js';

// Only this reviewed Phase 6D export has the expected features, class order and policy.
export const modelHash = '157cad04172a1c31fc01085663f9c52bedac0f15b6a35235fc2ef84fd09329e1';
export type Inputs = [number, number, number];
export interface Classifier {
  engine: 'portable' | 'onnxruntime';
  score: (inputs: Inputs) => Promise<number[]>;
  close?: () => Promise<void>;
}

// Minimal reader for the pinned, unpacked TreeEnsembleClassifier attributes.
// No user-supplied model paths or graphs are accepted.
function fields(buffer: Buffer) {
  const values = new Map<number, Array<Buffer | number>>();
  let cursor = 0;
  function integer() {
    let n = 0;
    for (let shift = 0; shift < 63; shift += 7) {
      const byte = buffer.readUInt8(cursor++);
      n += (byte & 127) * 2 ** shift;
      if (byte < 128) return n;
    }
    throw Error('Unexpected model integer');
  }
  while (cursor < buffer.length) {
    const tag = integer(),
      id = tag >>> 3;
    let value: number | Buffer;
    switch (tag & 7) {
      case 0:
        value = integer();
        break;
      case 2: {
        const size = integer();
        value = buffer.subarray(cursor, cursor + size);
        cursor += size;
        break;
      }
      case 5:
        value = buffer.readFloatLE(cursor);
        cursor += 4;
        break;
      default:
        throw Error('Unexpected model field');
    }
    if (!values.has(id)) values.set(id, []);
    values.get(id)!.push(value);
  }
  return values;
}

function portable(bytes: Buffer): Classifier {
  const graph = fields(fields(bytes).get(7)![0] as Buffer);
  const op = fields(graph.get(1)![0] as Buffer);
  const attrs = new Map(
    op.get(5)!.map((a) => {
      const v = fields(a as Buffer);
      return [String(v.get(1)![0]), v] as const;
    }),
  );
  const nums = (key: string, field = 8) => attrs.get(key)!.get(field) as number[];
  const ids = nums('nodes_nodeids'),
    trees = nums('nodes_treeids');
  const features = nums('nodes_featureids'),
    limits = nums('nodes_values', 7);
  const yes = nums('nodes_truenodeids'),
    no = nums('nodes_falsenodeids');
  const leaf = attrs
    .get('nodes_modes')!
    .get(9)!
    .map((m) => String(m) === 'LEAF');
  const roots: number[] = [];
  ids.forEach((id, i) => {
    if (id === 0) roots.push(i);
    if (roots[trees[i]!]! + id !== i) throw Error('Unexpected tree layout');
  });
  const classes = nums('class_ids'),
    nodes = nums('class_nodeids'),
    tree = nums('class_treeids');
  const weights = new Float32Array(ids.length * 4);
  nums('class_weights', 7).forEach((weight, i) => {
    weights[(roots[tree[i]!]! + nodes[i]!) * 4 + classes[i]!] = weight;
  });
  return {
    engine: 'portable',
    async score(x) {
      const probabilities = [0, 0, 0, 0];
      for (const root of roots) {
        let i = root;
        while (!leaf[i]) {
          i = root + (Math.fround(x[features[i]!]!) <= limits[i]! ? yes[i]! : no[i]!);
        }
        for (let k = 0; k < 4; k++) probabilities[k]! += weights[4 * i + k]!;
      }
      return probabilities;
    },
  };
}

interface Runtime {
  Tensor: new (type: 'float32', data: Float32Array, dims: number[]) => unknown;
  InferenceSession: {
    create(
      data: Buffer,
      options: object,
    ): Promise<{
      inputNames: string[];
      outputNames: string[];
      run(feed: Record<string, unknown>): Promise<Record<string, { data: ArrayLike<number> }>>;
      release(): Promise<void>;
    }>;
  };
}

// An isolated optional install is also supported. Node then searches the backend and repo workspaces.
const runtime = (): Runtime =>
  createRequire(join(REPO_ROOT, 'backend/node_modules/.sentinel-ort/package.json'))('onnxruntime-node');
export async function loadCatalogModel(loadRuntime: () => Runtime = runtime): Promise<Classifier> {
  const bytes = await readFile(join(REPO_ROOT, 'ml/models/catalog-v1.onnx'));
  if (createHash('sha256').update(bytes).digest('hex') !== modelHash) throw Error('Invalid catalog model');
  try {
    const ort = loadRuntime();
    const session = await ort.InferenceSession.create(bytes, {
      executionProviders: ['cpu'],
      intraOpNumThreads: 1,
      interOpNumThreads: 1,
    });
    return {
      engine: 'onnxruntime',
      async score(x) {
        const input = new ort.Tensor('float32', Float32Array.from(x), [1, 3]);
        const output = await session.run({ [session.inputNames[0]!]: input });
        return Array.from(output[session.outputNames[1]!]!.data);
      },
      close: () => session.release(),
    };
  } catch {
    return portable(bytes);
  }
}

import { setTimeout as sleep } from 'node:timers/promises';
import { performance } from 'node:perf_hooks';

export const schema = 'shopsphere-catalog-v1';
export const profiles = [
  { fault: 'healthy', label: 0, level: 'none' },
  { fault: 'slow-query', label: 1, level: 'low', queryDelayMs: 120 },
  { fault: 'slow-query', label: 1, level: 'high', queryDelayMs: 280 },
  { fault: 'cpu-burn', label: 2, level: 'low', cpuPercent: 35 },
  { fault: 'cpu-burn', label: 2, level: 'high', cpuPercent: 65 },
  { fault: 'cache-ttl', label: 3, level: 'low', ttlSeconds: 2 },
  { fault: 'cache-ttl', label: 3, level: 'high', ttlSeconds: 1 },
];

// A separate evaluation-only matrix probes unseen traffic rates and fault strengths.
export const challengeSchema = 'shopsphere-catalog-challenge-v1';
const challengeProfiles = [
  { fault: 'healthy', label: 0, level: 'none' },
  { fault: 'slow-query', label: 1, level: 'low', queryDelayMs: 45 },
  { fault: 'slow-query', label: 1, level: 'high', queryDelayMs: 200 },
  { fault: 'cpu-burn', label: 2, level: 'low', cpuPercent: 20 },
  { fault: 'cpu-burn', label: 2, level: 'high', cpuPercent: 50 },
  { fault: 'cache-ttl', label: 3, level: 'low', ttlSeconds: 3 },
  { fault: 'cache-ttl', label: 3, level: 'high', ttlSeconds: 1 },
];

export const expandedSchema = 'shopsphere-catalog-expanded-v1';
const expandedProfiles = [
  ...challengeProfiles,
  { fault: 'slow-query', label: 1, level: 'mild', queryDelayMs: 30 },
  { fault: 'slow-query', label: 1, level: 'moderate', queryDelayMs: 65 },
  { fault: 'cpu-burn', label: 2, level: 'mild', cpuPercent: 15 },
  { fault: 'cpu-burn', label: 2, level: 'moderate', cpuPercent: 28 },
  { fault: 'cache-ttl', label: 3, level: 'moderate', ttlSeconds: 2 },
];

// Preassign entire runs. The 45 ms and 20% cases stay unseen during fitting.
export function expandedDesign(seed) {
  const random = seededRandom(seed);
  const runs = [];
  for (const visitsPerSecond of [2, 3, 5, 6]) {
    for (const profile of expandedProfiles) {
      if (profile.level === 'high' && ![3, 5].includes(visitsPerSecond)) continue;
      const healthy = profile.label === 0;
      for (let repeat = 1; repeat <= (healthy ? 3 : 1); repeat++) {
        const train = healthy ? repeat < 3 : ['mild', 'moderate'].includes(profile.level);
        runs.push({
          ...profile,
          visitsPerSecond,
          repeat,
          split: train ? 'train' : 'test',
          id: ['expanded', profile.fault, profile.level, visitsPerSecond, repeat].join('-'),
        });
      }
    }
  }
  return shuffle(runs, random);
}

function seededRandom(seed) {
  if (!Number.isSafeInteger(seed) || seed < 1 || seed >= 2147483647)
    throw Error('Use an integer seed from 1 to 2147483646');
  return () => (seed = (seed * 16807) % 2147483647) / 2147483647;
}

function shuffle(runs, random) {
  for (let i = runs.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [runs[i], runs[j]] = [runs[j], runs[i]];
  }
  return runs;
}

// Add normal traffic for training and reserve new healthy and fault runs for testing.
// The additional 4 visits/s rate covers the gap between the two original workloads.
export const calibrationSchema = 'shopsphere-catalog-calibration-v1';
export function calibrationDesign(seed) {
  const runs = [];
  for (const visitsPerSecond of [2, 3, 4, 5, 6]) {
    for (const profile of challengeProfiles) {
      const healthy = profile.label === 0;
      if (!healthy && visitsPerSecond === 4) continue;
      for (let repeat = 1; repeat <= (healthy ? 5 : 1); repeat++) {
        runs.push({
          ...profile,
          visitsPerSecond,
          repeat,
          split: healthy && repeat <= 2 ? 'train' : 'test',
          id: ['calibration', profile.fault, profile.level, visitsPerSecond, repeat].join('-'),
        });
      }
    }
  }
  return shuffle(runs, seededRandom(seed));
}

export const customDesigns = new Map([
  [challengeSchema, challengeDesign],
  [expandedSchema, expandedDesign],
  [calibrationSchema, calibrationDesign],
]);

export function challengeDesign(seed) {
  const random = seededRandom(seed);
  const runs = [];
  for (const visitsPerSecond of [3, 5])
    for (const profile of challengeProfiles)
      for (let repeat = 1; repeat <= (profile.label === 0 ? 3 : 1); repeat++)
        runs.push({
          ...profile,
          visitsPerSecond,
          repeat,
          split: 'test',
          id: ['challenge', profile.fault, profile.level, visitsPerSecond, repeat].join('-'),
        });
  return shuffle(runs, random);
}

export function design(seed, repeats = 2) {
  if (!Number.isInteger(repeats) || repeats < 2 || repeats > 5)
    throw Error('Use an integer seed from 1 to 2147483646 and 2 to 5 repetitions');
  const random = seededRandom(seed);
  const runs = [];
  for (const visitsPerSecond of [2, 6])
    for (const profile of profiles) {
      const heldOut = Math.floor(random() * repeats);
      for (let i = 0; i < repeats; i++)
        runs.push({
          ...profile,
          visitsPerSecond,
          repeat: i + 1,
          split: i === heldOut ? 'test' : 'train',
          id: [profile.fault, profile.level, visitsPerSecond, i + 1].join('-'),
        });
    }
  return shuffle(runs, random);
}

// CPU work is bounded to 13 ms per 20 ms tick in this standalone process.
// Timers, TTL and delay cannot survive a run or affect another service instance.
const normal = { namespace: 'preflight', ttlSeconds: 60, queryDelayMs: 0 };
export function switches(mode = schema) {
  // Preserve the original boolean challenge switch for existing experiment callers.
  if (typeof mode === 'boolean') mode = mode ? challengeSchema : schema;
  const allowed = new Map([
    [schema, profiles],
    [challengeSchema, challengeProfiles],
    [calibrationSchema, challengeProfiles],
    [expandedSchema, expandedProfiles],
  ]).get(mode);
  if (!allowed) throw Error('Invalid experiment schema');
  let current = normal;
  return {
    read: () => current,
    async during(run, task) {
      const profile = allowed.find((p) => p.fault === run.fault && p.level === run.level);
      if (!profile || current !== normal) throw Error('Invalid or overlapping experiment');
      current = {
        ...normal,
        namespace: run.id,
        ttlSeconds: profile.ttlSeconds ?? 60,
        queryDelayMs: profile.queryDelayMs ?? 0,
      };
      let timer;
      try {
        if (profile.cpuPercent) {
          timer = setInterval(() => {
            const until = performance.now() + profile.cpuPercent / 5;
            while (performance.now() < until) {
              /* controlled CPU work */
            }
          }, 20);
        }
        return await task();
      } finally {
        clearInterval(timer);
        current = normal;
      }
    },
  };
}

const round = (n) => Number(n.toFixed(3));
export async function measure(visit, rate, seconds, signal) {
  if (![2, 3, 4, 5, 6].includes(rate) || ![2, 4].includes(seconds)) throw Error('Invalid traffic bounds');
  const start = performance.now(),
    cpu = process.threadCpuUsage();
  const pending = new Set(),
    samples = [];
  let failure,
    skipped = 0;
  try {
    for (let i = 0; i < seconds * rate; i++) {
      const target = start + (i * 1000) / rate;
      await sleep(Math.max(0, target - performance.now()), undefined, { signal });
      if (failure) throw failure;
      if (pending.size >= 4 || performance.now() - target > 1000 / rate) {
        skipped++;
        continue;
      }
      const at = performance.now();
      const request = visit((i % 4) + 1)
        .then(({ dbMs, miss }) => {
          if (!Number.isFinite(dbMs) || dbMs < 0 || typeof miss !== 'boolean')
            throw Error('Missing telemetry');
          samples.push({ dbMs, miss, ms: performance.now() - at });
        })
        .catch((err) => {
          failure = err;
        })
        .finally(() => pending.delete(request));
      pending.add(request);
    }
    await sleep(Math.max(0, start + seconds * 1000 - performance.now()), undefined, { signal });
  } finally {
    await Promise.allSettled([...pending]);
  }
  signal?.throwIfAborted();
  if (failure) throw failure;
  const usage = process.threadCpuUsage(cpu);
  const elapsedMs = performance.now() - start;
  if (!samples.length) throw Error('No completed visits');
  const mean = (key) => samples.reduce((sum, s) => sum + Number(s[key]), 0) / samples.length;
  samples.sort((a, b) => a.ms - b.ms);
  return {
    elapsedMs: round(elapsedMs),
    visits: samples.length,
    skipped,
    p95VisitMs: round(samples[Math.ceil(samples.length * 0.95) - 1].ms),
    x: [
      round(mean('dbMs')),
      round(Math.min(100, (usage.user + usage.system) / (elapsedMs * 10))),
      round(100 * mean('miss')),
    ],
  };
}

// In-memory rehearsal only. Never presented as ShopSphere measurements.
export function fixture(read) {
  const expiry = new Map();
  return {
    async visit(page) {
      const { namespace, queryDelayMs, ttlSeconds } = read(),
        key = namespace + '-' + page;
      const miss = (expiry.get(key) ?? 0) <= performance.now();
      if (miss) expiry.set(key, performance.now() + ttlSeconds * 1000);
      const start = performance.now();
      await sleep(3 + queryDelayMs);
      return { dbMs: performance.now() - start, miss };
    },
    async close() {
      expiry.clear();
    },
  };
}

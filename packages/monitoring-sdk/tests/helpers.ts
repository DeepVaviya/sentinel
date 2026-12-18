import { gunzipSync } from 'node:zlib';
import { SentinelClient, type ClientDeps } from '../src/core/client.js';
import type { SentinelConfig } from '../src/types/index.js';

export const PROJECT = 'a'.repeat(24);
export const KEY = 'snt_testprefix_' + 'x'.repeat(32);

export function baseConfig(over: Partial<SentinelConfig> = {}): SentinelConfig {
  return {
    projectId: PROJECT,
    apiKey: KEY,
    endpoint: 'http://127.0.0.1:9',
    serviceName: 'test-service',
    environment: 'test',
    flushIntervalMs: 60_000,
    systemIntervalMs: 60_000,
    heartbeatIntervalMs: 60_000,
    ...over,
  };
}

export interface Captured {
  url: string;
  headers: Record<string, string>;
  body: any; // eslint-disable-line @typescript-eslint/no-explicit-any
}

/** fetch stub: records requests and answers with the given statuses in order (last one repeats). */
export function stubFetch(statuses: Array<number | 'network'> = [200]) {
  const calls: Captured[] = [];
  let i = 0;
  const fetchImpl = (async (url: string, init: RequestInit) => {
    const status = statuses[Math.min(i++, statuses.length - 1)]!;
    const headers = init.headers as Record<string, string>;
    const raw = init.body as string | Uint8Array;
    const text = typeof raw === 'string' ? raw : gunzipSync(raw).toString('utf8');
    calls.push({ url, headers, body: JSON.parse(text) });
    if (status === 'network') throw new TypeError('fetch failed');
    return new Response(JSON.stringify(status < 400 ? { data: { ok: true } } : { error: { message: 'nope' } }), { status });
  }) as unknown as typeof fetch;
  return { fetchImpl, calls };
}

export function makeClient(over: Partial<SentinelConfig> = {}, deps: ClientDeps = {}) {
  return new SentinelClient(baseConfig(over), { sleep: async () => {}, ...deps });
}

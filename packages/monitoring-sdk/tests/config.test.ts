import { describe, expect, it } from 'vitest';
import { SentinelConfigError, configFromEnv, resolveConfig } from '../src/config/index.js';
import { baseConfig } from './helpers.js';

describe('config', () => {
  it('applies defaults', () => {
    const c = resolveConfig(baseConfig({ flushIntervalMs: undefined, systemIntervalMs: undefined, heartbeatIntervalMs: undefined }));
    expect(c.systemIntervalMs).toBe(5000);
    expect(c.flushIntervalMs).toBe(10_000);
    expect(c.maxQueueSize).toBe(5000);
    expect(c.ignorePaths).toContain('/health');
  });

  it('lists every problem at once', () => {
    try {
      resolveConfig({ projectId: 'x', apiKey: 'bad', endpoint: 'ftp://x', serviceName: '', spanSampleRate: 2, maxBatchSize: 0 });
      expect.fail('should throw');
    } catch (err) {
      expect(err).toBeInstanceOf(SentinelConfigError);
      expect((err as SentinelConfigError).issues.length).toBeGreaterThanOrEqual(6);
    }
  });

  it('does not require credentials when disabled', () => {
    const c = resolveConfig({ enabled: false, serviceName: 'svc' } as never);
    expect(c.enabled).toBe(false);
  });

  it('reads SENTINEL_* variables', () => {
    const c = configFromEnv({ SENTINEL_ENABLED: 'false', SENTINEL_PROJECT_ID: 'abc', SENTINEL_FLUSH_INTERVAL_MS: '2000', SENTINEL_API_KEY: '' });
    expect(c).toMatchObject({ enabled: false, projectId: 'abc', flushIntervalMs: 2000, apiKey: undefined });
  });

  it('strips a trailing slash from the endpoint', () => {
    expect(resolveConfig(baseConfig({ endpoint: 'http://localhost:4000/' })).endpoint).toBe('http://localhost:4000');
  });
});

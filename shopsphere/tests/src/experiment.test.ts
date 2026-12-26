import { expect, it } from 'vitest';
import { localConfig } from '../../scripts/experiment.js';
import { createProductService } from '../../services/product-service/src/service.js';

it('isolates the local catalog experiment from normal monitoring and credentials', () => {
  const config = localConfig({
    SENTINEL_ENABLED: 'true',
    SHOP_REDIS_PREFIX: 'shop',
    SHOP_DB_PREFIX: 'sandbox',
  });
  expect(config.sentinel.enabled).toBe(false);
  expect(config.mongo).toMatchObject({ uri: 'mongodb://127.0.0.1:27019', dbPrefix: 'sandbox' });
  expect(config.redis.url).toBe('redis://127.0.0.1:6380');
  expect(config.redis.prefix).toMatch(/^experiment_/);
  expect(config.redis.prefix).not.toBe(localConfig({}).redis.prefix);
  expect(config.internalToken).not.toBe(localConfig({}).internalToken);
});
it('refuses production, alternate hosts, ports, discovery and driver overrides before connecting', () => {
  expect(() => localConfig({ NODE_ENV: 'production' })).toThrow();
  for (const uri of [
    'mongodb://127.0.0.1:27018',
    'mongodb://example.org:27019',
    'mongodb+srv://localhost',
    'mongodb://127.0.0.1:27019/?replicaSet=other',
  ])
    expect(() => localConfig({ SHOP_MONGO_URI: uri })).toThrow();
  for (const uri of [
    'redis://localhost:6379',
    'redis://example.org:6380',
    'redis://localhost:6380/?host=other',
  ])
    expect(() => localConfig({ SHOP_REDIS_URL: uri })).toThrow();
  const config = localConfig({});
  expect(() =>
    createProductService(
      { ...config, isProduction: true },
      { experiment: () => ({ namespace: 'x', ttlSeconds: 1, queryDelayMs: 10 }) },
    ),
  ).toThrow(/local only/);
});

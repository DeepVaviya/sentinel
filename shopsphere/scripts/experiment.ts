import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { parse } from 'dotenv';
import { databaseName, parseShopConfig } from '@shopsphere/shared/server';
import { createProductService, type CatalogExperiment } from '../services/product-service/src/service.js';

export function localConfig(env: NodeJS.ProcessEnv) {
  if (env.NODE_ENV === 'production') throw Error('Experiments are disabled in production');
  // Reject alternate hosts, discovery, driver options and multi-host URIs before creating any client.
  for (const [value, pattern] of [
    [env.SHOP_MONGO_URI, /^mongodb:\/\/(?:[^@/?#]+@)?(?:127\.0\.0\.1|localhost):27019\/?$/],
    [env.SHOP_REDIS_URL, /^redis:\/\/(?:[^@/?#]+@)?(?:127\.0\.0\.1|localhost):6380\/?$/],
  ] as const) {
    if (value && !pattern.test(value))
      throw Error('Only local ShopSphere MongoDB 27019 and Redis 6380 are supported');
  }
  return parseShopConfig({
    SHOP_DB_PREFIX: env.SHOP_DB_PREFIX,
    SHOP_MONGO_URI: env.SHOP_MONGO_URI?.replace('localhost:27019', '127.0.0.1:27019'),
    SHOP_REDIS_URL: env.SHOP_REDIS_URL?.replace('localhost:6380', '127.0.0.1:6380'),
    SHOP_REDIS_PREFIX: 'experiment_' + randomBytes(7).toString('hex'),
    SHOP_INTERNAL_TOKEN: randomBytes(32).toString('hex'),
    SHOP_LOG_LEVEL: 'silent',
    SENTINEL_ENABLED: 'false',
  });
}

export async function openCatalog(experiment: () => CatalogExperiment) {
  const file = new URL('../.env', import.meta.url);
  const env = existsSync(file) ? parse(readFileSync(file)) : {};
  if (env.NODE_ENV === 'production') throw Error('Experiments are disabled in production');
  const config = localConfig({ ...env, ...process.env });
  const service = createProductService(config, { experiment });
  // Only two GET shapes reach Express. Never expose private write routes or return review bodies to the driver.
  const server = createServer((req, res) => {
    if (
      req.method !== 'GET' ||
      !/^\/products(?:\?page=[1-4]&limit=4|\/[a-f0-9]{24}\/reviews)$/.test(req.url ?? '')
    ) {
      res.writeHead(404).end();
      return;
    }
    service.app(req, res);
  });
  const close = async () => {
    if (server.listening) {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    await service.stop();
  };
  try {
    // Normal ShopSphere startup creates indexes. Experiment connections must never do this.
    await service.mongo.conn.openUri(config.mongo.uri, {
      dbName: databaseName(config, 'products'),
      autoIndex: false,
      autoCreate: false,
      directConnection: true,
      serverSelectionTimeoutMS: 3000,
      socketTimeoutMS: 4000,
      maxPoolSize: 6,
    });
    if (service.redis.status !== 'ready')
      await once(service.redis, 'ready', { signal: AbortSignal.timeout(3000) });
    await service.redis.ping();
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') throw Error('No loopback listener');
    const get = async (path: string) => {
      const response = await fetch('http://127.0.0.1:' + address.port + path, {
        redirect: 'error',
        headers: { 'x-internal-token': service.internalToken },
        signal: AbortSignal.timeout(5000),
      });
      if (!response.ok) {
        await response.body?.cancel();
        throw Error('Catalog returned HTTP ' + response.status);
      }
      return response;
    };
    const list = (page: number) => get('/products?page=' + page + '&limit=4');
    const body = (await (await list(1)).json()) as { items?: { id: string }[] };
    const product = body.items?.[0]?.id;
    if (!product || !/^[a-f0-9]{24}$/.test(product))
      throw Error('The local ShopSphere catalog has no active products');
    return {
      close,
      async visit(page: number) {
        if (service.redis.status !== 'ready') throw Error('Redis disconnected');
        const catalog = await list(page);
        const cache = catalog.headers.get('x-cache');
        await catalog.arrayBuffer();
        const reviews = await get('/products/' + product + '/reviews');
        const dbMs = Number(reviews.headers.get('x-experiment-db-ms') ?? NaN);
        await reviews.arrayBuffer();
        if (
          !Number.isFinite(dbMs) ||
          !['HIT', 'MISS'].includes(cache ?? '') ||
          service.redis.status !== 'ready'
        )
          throw Error('Invalid measurement');
        return { dbMs, miss: cache === 'MISS' };
      },
    };
  } catch (err) {
    await close();
    if (err instanceof Error && err.message.startsWith('The local ShopSphere')) throw err;
    throw Error('Experiment startup failed. Check ShopSphere MongoDB on 27019 and Redis on 6380.', {
      cause: err,
    });
  }
}

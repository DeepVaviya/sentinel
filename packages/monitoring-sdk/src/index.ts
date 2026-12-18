import { SentinelConfigError, configFromEnv, resolveConfig } from './config/index.js';
import { SentinelClient, createClient, type ClientDeps } from './core/client.js';
import { getContext, injectHeaders, jobMetadata, runWithContext, setContextProvider } from './core/context.js';
import { expressErrorHandler, expressMiddleware, type ExpressMiddlewareOptions } from './middleware/express.js';
import type { LogLevel, SdkStatus, SentinelConfig } from './types/index.js';
import { SDK_VERSION } from './version.js';

let current: SentinelClient | null = null;

function requireClient(): SentinelClient {
  if (!current) throw new Error('Sentinel.init() has not been called');
  return current;
}

/**
 * Process-wide facade. `Sentinel.init()` creates and starts one client; the other methods use it.
 * Calling any recording method before init() is a silent no-op.
 */
export const Sentinel = {
  version: SDK_VERSION,

  /** Validates config (explicit options win over SENTINEL_* env), starts collection, returns the client. */
  init(options: Partial<SentinelConfig> = {}, deps?: ClientDeps): SentinelClient {
    if (current) return current;
    current = createClient(options, deps).start();
    return current;
  },

  get client(): SentinelClient | null {
    return current;
  },

  isEnabled(): boolean {
    return current?.enabled ?? false;
  },

  status(): SdkStatus | null {
    return current?.status() ?? null;
  },

  middleware(opts?: ExpressMiddlewareOptions) {
    return expressMiddleware(requireClient(), opts);
  },

  errorHandler() {
    return expressErrorHandler(requireClient());
  },

  captureError(err: unknown) {
    current?.captureError(err);
  },

  log(level: LogLevel, message: string, fields?: Record<string, unknown>) {
    current?.log(level, message, fields);
  },

  flush(): Promise<void> {
    return current?.flush() ?? Promise.resolve();
  },

  async shutdown(): Promise<void> {
    const c = current;
    current = null;
    await c?.shutdown();
  },
};

export default Sentinel;

export { SentinelClient, createClient, SentinelConfigError, resolveConfig, configFromEnv };
export type { ClientDeps };
export { getContext, injectHeaders, jobMetadata, runWithContext, setContextProvider };
export { CORRELATION_HEADER, PARENT_REQUEST_HEADER, REQUEST_ID_HEADER } from './core/context.js';
export { expressMiddleware, expressErrorHandler, markErrorCaptured, type ExpressMiddlewareOptions } from './middleware/express.js';
export { instrumentMongoose, mongoosePlugin, trackMongooseConnection } from './integrations/mongoose.js';
export { instrumentIoredis, trackRedisConnection } from './integrations/redis.js';
export { monitorQueues, instrumentWorker } from './integrations/bullmq.js';
export { SystemCollector } from './collectors/system.js';
export { LatencyRecorder, HISTOGRAM_BOUNDS, HISTOGRAM_BASE_MS, HISTOGRAM_GROWTH, HISTOGRAM_BUCKETS, bucketIndex, percentileFromHistogram } from './metrics/histogram.js';
export { HttpTransport, TransportError, withRetry } from './transport/http-transport.js';
export { sanitizeMessage, normalizePath, backoffMs } from './utils/index.js';
export { SDK_NAME, SDK_VERSION } from './version.js';
export type * from './types/index.js';

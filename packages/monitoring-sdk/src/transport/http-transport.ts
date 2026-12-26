import { promisify } from 'node:util';
import { constants as zlibConstants, gzip as gzipCb } from 'node:zlib';
import { backoffMs } from '../utils/index.js';

const gzip = promisify(gzipCb);
const COMPRESS_OVER_BYTES = 8 * 1024;

export class TransportError extends Error {
  constructor(
    message: string,
    public readonly status: number | null,
    /** Retrying cannot help (bad key, invalid payload, project mismatch). */
    public readonly permanent: boolean,
  ) {
    super(message);
    this.name = 'TransportError';
  }
}

export interface TransportOptions {
  endpoint: string;
  apiKey: string;
  projectId: string;
  timeoutMs: number;
  compression: boolean;
  userAgent: string;
  fetchImpl?: typeof fetch;
}

/** Thin HTTP client for the Sentinel ingestion API: JSON (optionally gzip), bearer key, timeout. */
export class HttpTransport {
  private readonly fetchImpl: typeof fetch;
  constructor(private readonly opts: TransportOptions) {
    this.fetchImpl = opts.fetchImpl ?? fetch;
  }

  async prepare(body: unknown) {
    const json = JSON.stringify(body);
    const headers: Record<string, string> = {
      'content-type': 'application/json',
      authorization: `Bearer ${this.opts.apiKey}`,
      'x-sentinel-project': this.opts.projectId,
      'user-agent': this.opts.userAgent,
    };
    let payload: string | Uint8Array = json;
    if (this.opts.compression && json.length > COMPRESS_OVER_BYTES) {
      payload = await gzip(json, { level: zlibConstants.Z_BEST_SPEED });
      headers['content-encoding'] = 'gzip';
    }
    return { payload, headers };
  }
  async post<T = unknown>(path: string, body: unknown): Promise<T> {
    return this.deliver(path, await this.prepare(body));
  }
  async deliver<T>(
    path: string,
    { payload, headers }: Awaited<ReturnType<HttpTransport['prepare']>>,
  ): Promise<T> {
    let res: Response;
    try {
      res = await this.fetchImpl(`${this.opts.endpoint}/api/v1/telemetry${path}`, {
        method: 'POST',
        headers,
        body: payload,
        signal: AbortSignal.timeout(this.opts.timeoutMs),
      });
    } catch (err) {
      const e = err as Error;
      throw new TransportError(
        e.name === 'TimeoutError' ? 'Request timed out' : `Network error: ${e.message}`,
        null,
        false,
      );
    }
    const text = await res.text().catch(() => '');
    if (!res.ok) {
      let message = `HTTP ${res.status}`;
      try {
        const parsed = JSON.parse(text) as { error?: { message?: string } };
        if (parsed.error?.message) message = `${message}: ${parsed.error.message}`;
      } catch {
        /* non-JSON error body */
      }
      const permanent =
        res.status === 400 ||
        res.status === 401 ||
        res.status === 403 ||
        res.status === 404 ||
        res.status === 413 ||
        res.status === 422;
      throw new TransportError(message, res.status, permanent);
    }
    try {
      return (text ? JSON.parse(text) : {}) as T;
    } catch {
      return {} as T;
    }
  }
}

/** Runs fn with exponential backoff + jitter until success, a permanent error, or maxRetries. */
export async function withRetry<T>(
  fn: () => Promise<T>,
  opts: {
    maxRetries: number;
    onRetry?: (attempt: number, err: TransportError) => void;
    isStopped?: () => boolean;
    sleep?: (ms: number) => Promise<void>;
    baseMs?: number;
  },
): Promise<T> {
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms).unref?.()));
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn();
    } catch (err) {
      const e = err instanceof TransportError ? err : new TransportError((err as Error).message, null, false);
      if (e.permanent || attempt >= opts.maxRetries || opts.isStopped?.()) throw e;
      opts.onRetry?.(attempt + 1, e);
      await sleep(backoffMs(attempt, opts.baseMs ?? 1000));
      if (opts.isStopped?.()) throw e;
    }
  }
}

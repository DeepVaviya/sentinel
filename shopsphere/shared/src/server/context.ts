import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';

/** Per-request (or per-job) measurements gathered while the work runs. */
export interface RequestContext {
  requestId: string;
  correlationId: string;
  parentRequestId?: string;
  db: { ops: number; ms: number };
  cache: { hits: number; misses: number };
  deps: { calls: number; ms: number };
}

export const requestStore = new AsyncLocalStorage<RequestContext>();

export function currentContext(): RequestContext | undefined {
  return requestStore.getStore();
}

export const ID_PATTERN = /^[\w.-]{8,64}$/;

export function newContext(partial: Partial<Pick<RequestContext, 'correlationId' | 'parentRequestId'>> = {}) {
  const requestId = randomUUID();
  const ctx: RequestContext = {
    requestId,
    correlationId: partial.correlationId ?? requestId,
    parentRequestId: partial.parentRequestId,
    db: { ops: 0, ms: 0 },
    cache: { hits: 0, misses: 0 },
    deps: { calls: 0, ms: 0 },
  };
  return ctx;
}

export function runWithContext<T>(ctx: RequestContext, fn: () => T): T {
  return requestStore.run(ctx, fn);
}

export const round1 = (n: number) => Math.round(n * 10) / 10;

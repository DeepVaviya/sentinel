import { AsyncLocalStorage } from 'node:async_hooks';
import type { TelemetryContext } from '../types/index.js';

/** Correlation headers propagated between services (same names ShopSphere already uses). */
export const CORRELATION_HEADER = 'x-correlation-id';
export const REQUEST_ID_HEADER = 'x-request-id';
export const PARENT_REQUEST_HEADER = 'x-parent-request-id';

const SAFE_ID = /^[A-Za-z0-9._:-]{1,100}$/;

/** Accepts an incoming id only if it looks like an opaque identifier (prevents header-injected junk). */
export function safeId(value: unknown): string | undefined {
  const v = Array.isArray(value) ? value[0] : value;
  return typeof v === 'string' && SAFE_ID.test(v) ? v : undefined;
}

const storage = new AsyncLocalStorage<TelemetryContext>();
let externalProvider: (() => TelemetryContext | undefined) | undefined;

/** Runs fn with a correlation context; nested async work (HTTP calls, DB, jobs) sees it. */
export function runWithContext<T>(ctx: TelemetryContext, fn: () => T): T {
  return storage.run(ctx, fn);
}

/**
 * Lets an app that already keeps its own AsyncLocalStorage (e.g. ShopSphere's request store)
 * expose it to the SDK instead of running a second store. The SDK's own store still wins when set.
 */
export function setContextProvider(provider: (() => TelemetryContext | undefined) | undefined) {
  externalProvider = provider;
}

export function getContext(): TelemetryContext | undefined {
  const own = storage.getStore();
  if (own) return own;
  try {
    return externalProvider?.();
  } catch {
    return undefined;
  }
}

/** Adds correlation headers for an outgoing HTTP call made inside the current context. */
export function injectHeaders(headers: Record<string, string> = {}): Record<string, string> {
  const ctx = getContext();
  if (ctx?.correlationId && !headers[CORRELATION_HEADER]) headers[CORRELATION_HEADER] = ctx.correlationId;
  if (ctx?.requestId && !headers[PARENT_REQUEST_HEADER]) headers[PARENT_REQUEST_HEADER] = ctx.requestId;
  return headers;
}

/** Metadata to store on a background job so the worker can continue the same journey. Ids only, never payload. */
export function jobMetadata(): { correlationId?: string; parentRequestId?: string } {
  const ctx = getContext();
  return ctx ? { correlationId: ctx.correlationId, parentRequestId: ctx.requestId } : {};
}

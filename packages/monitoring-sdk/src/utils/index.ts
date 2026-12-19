import { randomUUID } from 'node:crypto';

export const newId = () => randomUUID();
// Many spans finish in the same millisecond. Reuse only identical timestamps.
let lastMs = NaN,
  lastIso = '';
export function nowIso(ms = Date.now()) {
  if (lastMs !== ms) {
    lastIso = new Date(ms).toISOString();
    lastMs = ms;
  }
  return lastIso;
}

const SECRET_PATTERNS: Array<[RegExp, string]> = [
  [/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[email]'],
  [/\b(?:bearer|basic)\s+[A-Za-z0-9._~+/=-]+/gi, '[credentials]'],
  [/\bsnt_[A-Za-z0-9_-]+/g, '[api-key]'],
  [/\b(?:eyJ[A-Za-z0-9_-]+\.){2}[A-Za-z0-9_-]+/g, '[jwt]'],
  [
    /(password|passwd|secret|token|api[_-]?key|authorization|cookie)(["'\s:=]+)[^\s"',;]+/gi,
    '$1$2[redacted]',
  ],
  [/\b\d{12,19}\b/g, '[number]'],
  [/\?[^\s]*/g, '?[query]'],
  [/mongodb(\+srv)?:\/\/[^\s]+/gi, 'mongodb://[redacted]'],
  [/redis:\/\/[^\s]+/gi, 'redis://[redacted]'],
];

/** Removes emails, credentials, tokens, long numbers, query strings and connection strings; caps length. */
export function sanitizeMessage(input: unknown, max = 300): string {
  let s = typeof input === 'string' ? input : input instanceof Error ? input.message : String(input ?? '');
  for (const [re, rep] of SECRET_PATTERNS) s = s.replace(re, rep);
  s = s.replace(/\s+/g, ' ').trim();
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

const ID_SEGMENT = [
  /^[0-9a-f]{24}$/i, // ObjectId
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, // UUID
  /^\d+$/, // numeric
  /^[0-9a-f]{16,}$/i, // long hex
  /^[A-Za-z0-9_-]{20,}$/, // opaque tokens
];

/** Collapses dynamic path segments (ids, uuids, numbers, tokens) to :id and drops the query string. */
export function normalizePath(path: string): string {
  const clean = (path.split('?')[0] ?? '/').replace(/\/+$/, '') || '/';
  return clean
    .split('/')
    .map((seg) => (seg && ID_SEGMENT.some((re) => re.test(seg)) ? ':id' : seg))
    .join('/');
}

export function matchesPath(path: string, patterns: readonly string[]): boolean {
  return patterns.some((p) => (p.endsWith('*') ? path.startsWith(p.slice(0, -1)) : path === p));
}

/** Exponential backoff with full jitter. */
export function backoffMs(attempt: number, baseMs = 1000, capMs = 30_000, random = Math.random): number {
  const ceiling = Math.min(capMs, baseMs * 2 ** attempt);
  return Math.round(ceiling / 2 + random() * (ceiling / 2));
}

export function safe<T>(fn: () => T, onError?: (err: unknown) => void): T | undefined {
  try {
    return fn();
  } catch (err) {
    onError?.(err);
    return undefined;
  }
}

/** Appends to a time-ordered buffer, dropping duplicates (same key) and keeping at most `max` items. */
export function appendBounded<T>(buffer: readonly T[], item: T, max: number, key: (t: T) => string): T[] {
  const k = key(item);
  if (buffer.length && key(buffer[buffer.length - 1]!) === k) return buffer as T[];
  if (buffer.some((b) => key(b) === k)) return buffer as T[];
  const next = buffer.length >= max ? buffer.slice(buffer.length - max + 1) : buffer.slice();
  next.push(item);
  return next;
}

/** Merges a snapshot with items received meanwhile, sorted by key and bounded. */
export function mergeBounded<T>(a: readonly T[], b: readonly T[], max: number, key: (t: T) => string): T[] {
  const map = new Map<string, T>();
  for (const item of [...a, ...b]) map.set(key(item), item);
  return [...map.entries()]
    .sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0))
    .slice(-max)
    .map(([, v]) => v);
}

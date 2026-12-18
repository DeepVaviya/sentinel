import { existsSync, readFileSync, writeFileSync } from 'node:fs';

/** Minimal .env reader/writer that keeps comments, order and every existing value. */
export function readEnvFile(path: string): Record<string, string> {
  if (!existsSync(path)) return {};
  const out: Record<string, string> = {};
  for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (m) out[m[1]!] = m[2]!.replace(/^["']|["']$/g, '');
  }
  return out;
}

/**
 * Sets values only where the variable is missing or empty (unless `force` lists it).
 * Returns the names that were written.
 */
export function fillEnvFile(path: string, values: Record<string, string>, force: string[] = []): string[] {
  const text = existsSync(path) ? readFileSync(path, 'utf8') : '';
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const lines = text.length ? text.split(/\r?\n/) : [];
  const written: string[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < lines.length; i++) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(lines[i]!);
    if (!m || !(m[1]! in values)) continue;
    const name = m[1]!;
    seen.add(name);
    const current = m[2]!.replace(/^["']|["']$/g, '');
    if (current === '' || force.includes(name)) {
      if (current !== values[name]) {
        lines[i] = `${name}=${values[name]}`;
        written.push(name);
      }
    }
  }
  const missing = Object.keys(values).filter((k) => !seen.has(k));
  if (missing.length) {
    if (lines.length && lines[lines.length - 1] !== '') lines.push('');
    for (const k of missing) {
      lines.push(`${k}=${values[k]}`);
      written.push(k);
    }
  }
  if (written.length) writeFileSync(path, lines.join(eol).replace(/(\r?\n)*$/, eol), 'utf8');
  return written;
}

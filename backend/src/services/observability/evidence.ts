import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { REPO_ROOT } from '../../config/paths.js';
import { LiveIncident, TelemetryError } from '../../models/live.model.js';
import { search } from './client.js';
import { safeLabel, servicePattern } from './traces.js';
import type { LogEntry } from '@sentinel/shared';
export function binding() {
  if (process.env.NODE_ENV === 'test' || process.env.OBS_ENABLED === 'false') return '';
  try {
    return readFileSync(join(REPO_ROOT, 'infrastructure/observability/.env.project'), 'utf8').trim();
  } catch {
    return '';
  }
}
export function logEntry(row: {
  ts: Date;
  service: string;
  environment: string;
  level?: string | null;
  message?: string | null;
  traceId?: string | null;
  spanId?: string | null;
  correlationId?: string | null;
  errorClass?: string | null;
}): LogEntry {
  const text = row.message ?? '';
  return {
    ts: row.ts.toISOString(),
    service: row.service,
    environment: row.environment,
    level: row.level ?? 'error',
    message: /authorization|cookie|bearer|token|password|secret|card|@|\d{12,}|mongodb:\/\//i.test(text)
      ? '[redacted]'
      : text.slice(0, 300),
    traceId: row.traceId ?? undefined,
    spanId: row.spanId ?? undefined,
    correlationId: row.correlationId ?? undefined,
    errorClass: row.errorClass ? safeLabel(row.errorClass) : undefined,
  };
}
export async function capture(
  id: string,
  project: string,
  service: string,
  version: string,
  environment: string,
  now: number,
) {
  if (project !== binding() || !servicePattern.test(service)) return;
  const since = now - 120000;
  const [traces, logs] = await Promise.all([
    search({ service, since, until: now }).catch(() => []),
    TelemetryError.find({ project, service, environment, ts: { $gte: new Date(since), $lte: new Date(now) } })
      .sort({ ts: -1 })
      .limit(4)
      .lean(),
  ]);
  const snapshot = {
    at: new Date(now).toISOString(),
    environment,
    version,
    logs: logs.map(logEntry),
    traces: traces
      .filter((t) =>
        t.spans.some(
          (s) => s.service === service && s.attributes['deployment.environment.name'] === environment,
        ),
      )
      .sort((a, b) => b.errors - a.errors || b.ms - a.ms)
      .slice(0, 3)
      .map((t) => ({
        id: t.id,
        name: t.name,
        ms: t.ms,
        errors: t.errors,
        database: t.spans
          .filter((s) => s.attributes['db.system.name'])
          .slice(0, 4)
          .map((s) => s.name + ' ' + s.ms.toFixed(1) + ' ms'),
      })),
  };
  await LiveIncident.updateOne(
    { _id: id, project, contextSnapshot: { $exists: false } },
    { $set: { contextSnapshot: snapshot } },
  );
}

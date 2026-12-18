import type { LiveSeriesPoint, ServiceStatus } from '@sentinel/shared';
import type { BadgeTone } from '@/components/ui/badge';

export const STATUS_TONE: Record<ServiceStatus, BadgeTone> = {
  HEALTHY: 'accent',
  DEGRADED: 'warning',
  OFFLINE: 'critical',
  UNKNOWN: 'neutral',
};

/** Chart data: [ms, value] pairs; null points stay null (gaps mean "no data", never zero). */
export const toPoints = (s: LiveSeriesPoint[] | undefined): Array<[number, number]> =>
  (s ?? []).map((p) => [Date.parse(p.ts), p.value as number]);

export const ms = (v: number | null | undefined) =>
  v == null ? '—' : v >= 1000 ? `${(v / 1000).toFixed(2)} s` : `${Math.round(v * 10) / 10} ms`;

export const mb = (bytes: number | null | undefined) => (bytes == null ? '—' : `${Math.round(bytes / 1024 / 1024)} MB`);

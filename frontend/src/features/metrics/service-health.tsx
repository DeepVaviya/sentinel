import { Cpu, Database, Layers, Server } from 'lucide-react';
import type { DashboardOverviewDTO, ServiceHealth } from '@sentinel/shared';
import { StatusDot } from '@/components/ui/badge';
import { formatNumber } from '@/utils/format';
import { cn } from '@/utils/cn';

const ICON: Record<string, typeof Server> = {
  'checkout-api': Server,
  'orders-db': Database,
  'order-worker': Cpu,
  'session-cache': Layers,
};
const TONE: Record<ServiceHealth, 'accent' | 'warning' | 'critical' | 'neutral'> = {
  healthy: 'accent',
  degraded: 'warning',
  critical: 'critical',
  unknown: 'neutral',
};
const LABEL: Record<ServiceHealth, string> = {
  healthy: 'Healthy',
  degraded: 'Degraded',
  critical: 'Critical',
  unknown: 'No data',
};

export function ServiceHealthList({ services }: { services: DashboardOverviewDTO['services'] }) {
  return (
    <ul className="divide-y divide-border/70">
      {services.map((s) => {
        const Icon = ICON[s.key] ?? Server;
        return (
          <li key={s.key} className="flex items-center gap-3 py-2.5 first:pt-0 last:pb-0">
            <span className="grid size-8 shrink-0 place-items-center rounded-lg border border-border bg-bg-2 text-muted">
              <Icon className="size-4" aria-hidden />
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-[13px] font-medium">{s.label}</p>
              <p className="font-mono text-[11px] text-subtle">{s.key}</p>
            </div>
            <span className="font-mono text-[12px] text-muted tabular">
              {formatNumber(s.value, s.unit === '%' ? 1 : 0)} {s.unit}
            </span>
            <span
              className={cn(
                'flex w-[84px] items-center justify-end gap-1.5 text-[12px]',
                s.health === 'healthy'
                  ? 'text-accent'
                  : s.health === 'unknown'
                    ? 'text-subtle'
                    : s.health === 'degraded'
                      ? 'text-warning'
                      : 'text-critical',
              )}
            >
              <StatusDot tone={TONE[s.health]} pulse={s.health === 'critical'} />
              {LABEL[s.health]}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

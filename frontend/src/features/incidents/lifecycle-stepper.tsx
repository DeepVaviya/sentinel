import { Check } from 'lucide-react';
import { MONITOR_PHASES, PHASE_LABELS, type MonitorPhase } from '@sentinel/shared';
import { cn } from '@/utils/cn';

const ALERT_PHASES: MonitorPhase[] = ['anomaly_detected', 'incident_open'];

/** Horizontal lifecycle: MONITORING -> ANOMALY -> OPEN -> INVESTIGATING -> APPROVED -> VERIFYING -> RESOLVED */
export function LifecycleStepper({ phase, className }: { phase: MonitorPhase; className?: string }) {
  const current = MONITOR_PHASES.indexOf(phase);
  return (
    <ol className={cn('grid grid-cols-7 gap-1', className)} aria-label="Incident lifecycle">
      {MONITOR_PHASES.map((p, i) => {
        const done = phase !== 'monitoring' && i < current;
        const active = i === current;
        const alert = active && ALERT_PHASES.includes(p);
        return (
          <li key={p} className="min-w-0" aria-current={active ? 'step' : undefined}>
            <div
              className={cn(
                'h-1 rounded-full transition-colors duration-500',
                done ? 'bg-accent/60' : active ? (alert ? 'bg-critical' : 'bg-accent') : 'bg-border',
              )}
            />
            <div className="mt-2 flex items-center gap-1">
              {done && <Check className="size-3 shrink-0 text-accent" aria-hidden />}
              <span
                className={cn(
                  'truncate text-[10.5px] font-medium tracking-wide uppercase sm:text-[11px]',
                  active ? (alert ? 'text-critical' : 'text-fg') : done ? 'text-muted' : 'text-subtle',
                )}
                title={PHASE_LABELS[p]}
              >
                {PHASE_LABELS[p]}
              </span>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

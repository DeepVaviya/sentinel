import {
  CircleCheck,
  CircleDot,
  Eye,
  Pause,
  Play,
  RotateCcw,
  ShieldCheck,
  Siren,
  TriangleAlert,
  Waypoints,
} from 'lucide-react';
import type { IncidentEventDTO } from '@sentinel/shared';
import { formatDateTime } from '@/utils/format';
import { cn } from '@/utils/cn';

const ICONS: Record<IncidentEventDTO['type'], { icon: typeof Siren; tone: string }> = {
  detected: { icon: TriangleAlert, tone: 'text-critical border-critical/40 bg-critical/10' },
  opened: { icon: Siren, tone: 'text-critical border-critical/40 bg-critical/10' },
  acknowledged: { icon: Eye, tone: 'text-warning border-warning/40 bg-warning/10' },
  prediction_changed: { icon: Waypoints, tone: 'text-warning border-warning/40 bg-warning/10' },
  recovery_approved: { icon: ShieldCheck, tone: 'text-accent-2 border-accent-2/40 bg-accent-2/10' },
  verification_started: { icon: RotateCcw, tone: 'text-accent-2 border-accent-2/40 bg-accent-2/10' },
  verification_sample: { icon: CircleDot, tone: 'text-accent border-accent/30 bg-accent/5' },
  verification_reset: { icon: TriangleAlert, tone: 'text-warning border-warning/40 bg-warning/10' },
  monitoring_paused: { icon: Pause, tone: 'text-muted border-border bg-elevated' },
  monitoring_resumed: { icon: Play, tone: 'text-muted border-border bg-elevated' },
  resolved: { icon: CircleCheck, tone: 'text-accent border-accent/40 bg-accent/10' },
};

export function IncidentTimeline({ events }: { events: IncidentEventDTO[] }) {
  return (
    <ol className="relative space-y-0">
      {events.map((e, i) => {
        const { icon: Icon, tone } = ICONS[e.type];
        const last = i === events.length - 1;
        return (
          <li key={e.id} className="relative flex gap-3 pb-5 last:pb-0">
            {!last && <span className="absolute top-8 bottom-0 left-[13px] w-px bg-border" aria-hidden />}
            <span
              className={cn(
                'relative z-10 grid size-7 shrink-0 place-items-center rounded-full border',
                tone,
              )}
            >
              <Icon className="size-3.5" aria-hidden />
            </span>
            <div className="min-w-0 flex-1 pt-0.5">
              <p className="text-[13px] leading-snug text-fg/95">{e.message}</p>
              <p className="mt-1 flex flex-wrap items-center gap-x-2 font-mono text-[11px] text-subtle">
                <time dateTime={e.at}>{formatDateTime(e.at)}</time>
                {e.actor && <span>· {e.actor.name}</span>}
                {e.toStatus && <span>· status → {e.toStatus.replace('_', ' ')}</span>}
              </p>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

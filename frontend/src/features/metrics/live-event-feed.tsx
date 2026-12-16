import { Link } from 'react-router';
import { AnimatePresence, motion } from 'motion/react';
import { Radar } from 'lucide-react';
import { EmptyState } from '@/components/ui/feedback';
import type { LiveEvent } from '@/hooks/use-project-stream';
import { formatTime } from '@/utils/format';
import { cn } from '@/utils/cn';

const dot = { neutral: 'bg-muted', accent: 'bg-accent', warning: 'bg-warning', critical: 'bg-critical' };

export function LiveEventFeed({
  events,
  emptyHint,
  max = 12,
}: {
  events: LiveEvent[];
  emptyHint?: string;
  max?: number;
}) {
  if (!events.length) {
    return (
      <EmptyState
        className="py-8"
        icon={<Radar />}
        title="Listening for events"
        description={emptyHint ?? 'Incident and simulation events appear here in real time.'}
      />
    );
  }
  return (
    <ol className="space-y-1" aria-live="polite">
      <AnimatePresence initial={false}>
        {events.slice(0, max).map((e) => (
          <motion.li
            key={e.id}
            layout
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            className="flex items-start gap-3 rounded-lg px-2 py-1.5 hover:bg-elevated/60"
          >
            <time className="w-[58px] shrink-0 pt-px font-mono text-[11px] text-subtle tabular">
              {formatTime(e.at)}
            </time>
            <span className={cn('mt-1.5 size-1.5 shrink-0 rounded-full', dot[e.tone])} aria-hidden />
            {e.incidentId ? (
              <Link
                to={`/incidents/${e.incidentId}`}
                className="min-w-0 text-[12.5px] leading-snug text-fg/90 hover:text-accent"
              >
                {e.message}
              </Link>
            ) : (
              <span className="min-w-0 text-[12.5px] leading-snug text-fg/90">{e.message}</span>
            )}
          </motion.li>
        ))}
      </AnimatePresence>
    </ol>
  );
}

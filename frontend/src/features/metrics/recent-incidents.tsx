import { Link } from 'react-router';
import { CircleCheck } from 'lucide-react';
import type { IncidentDTO } from '@sentinel/shared';
import { EmptyState } from '@/components/ui/feedback';
import { SeverityBadge, StatusBadge } from '@/features/incidents/incident-badges';
import { formatDuration, formatRelative } from '@/utils/format';

export function RecentIncidents({
  incidents,
  showProject = true,
}: {
  incidents: IncidentDTO[];
  showProject?: boolean;
}) {
  if (!incidents.length) {
    return (
      <EmptyState
        className="py-8"
        icon={<CircleCheck />}
        title="No incidents yet"
        description="Inject a fault in the Simulation Lab to see detection, investigation and recovery end to end."
      />
    );
  }
  return (
    <ul className="divide-y divide-border/70">
      {incidents.map((i) => (
        <li key={i.id}>
          <Link
            to={`/incidents/${i.id}`}
            className="-mx-2 flex items-center gap-3 rounded-lg px-2 py-2.5 transition-colors hover:bg-elevated/60"
          >
            <span className="w-[68px] shrink-0 font-mono text-[11.5px] text-muted">{i.key}</span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[13px] font-medium">{i.title}</span>
              <span className="block truncate text-[11.5px] text-subtle">
                {showProject && `${i.projectName} · `}
                {formatRelative(i.detectedAt)} · {formatDuration(i.durationMs)}
              </span>
            </span>
            <span className="hidden sm:block">
              <SeverityBadge severity={i.severity} />
            </span>
            <StatusBadge status={i.status} />
          </Link>
        </li>
      ))}
    </ul>
  );
}

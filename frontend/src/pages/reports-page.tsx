import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { Download, RefreshCw } from 'lucide-react';
import { INCIDENT_STATUSES, SEVERITIES, STATUS_LABELS } from '@sentinel/shared';
import { SimulatedBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState, ErrorState, Skeleton } from '@/components/ui/feedback';
import { PageHeader } from '@/components/ui/page-header';
import { simulationReport } from '@/features/incidents/simulation-report';
import { useProjects } from '@/hooks/use-projects';
import { useSession } from '@/hooks/use-session';
import { endpoints } from '@/services/endpoints';
import { useUiStore } from '@/stores/ui-store';

type Report = Awaited<ReturnType<typeof simulationReport>>;

function download(report: Report, scope: string) {
  const json = JSON.stringify({ scope, ...report }, null, 2);
  const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `sentinel-simulation-${report.to.slice(0, 10)}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function Breakdown({ title, rows, total }: { title: string; rows: [string, number][]; total: number }) {
  return (
    <Card className="min-w-0 p-5">
      <h2 className="mb-4 text-sm font-semibold">{title}</h2>
      <dl className="space-y-4">
        {rows.map(([label, count]) => (
          <div key={label}>
            <div className="mb-1.5 flex items-center justify-between gap-3 text-[13px]">
              <dt className="text-muted capitalize">{label}</dt>
              <dd className="font-mono tabular-nums">{count}</dd>
            </div>
            <div className="h-1.5 overflow-hidden rounded-full bg-elevated" aria-hidden>
              <div className="h-full rounded-full bg-accent" style={{ width: `${(100 * count) / total}%` }} />
            </div>
          </div>
        ))}
      </dl>
    </Card>
  );
}

export default function ReportsPage() {
  const [hours, setHours] = useState(24);
  const session = useSession();
  const projects = useProjects();
  const selected = useUiStore((s) => s.selectedProjectId);
  const project = projects.data?.find((p) => p.id === selected);
  const org = session.data?.activeOrganizationId;
  const scope = project?.name ?? 'All projects';
  const enabled = !!org && projects.isSuccess && (!selected || !!project);
  const report = useQuery({
    queryKey: ['simulation-report', org, selected, hours],
    enabled,
    queryFn: ({ signal }) =>
      simulationReport(
        hours,
        (filters) => endpoints.incidents({ ...filters, projectId: selected ?? undefined }),
        signal,
      ),
    refetchOnWindowFocus: false,
    retry: false,
  });
  const data = report.data;
  const ready = enabled && data && !report.error && !report.isFetching;
  return (
    <>
      <PageHeader
        eyebrow={<SimulatedBadge />}
        title="Reports"
        description="Incidents detected by the simulator during the selected period, grouped by current status and severity."
        actions={
          <div className="flex flex-wrap gap-2">
            <Button loading={report.isFetching} disabled={!enabled} onClick={() => void report.refetch()}>
              <RefreshCw className="size-4" /> Refresh
            </Button>
            <Button variant="primary" disabled={!ready} onClick={() => data && download(data, scope)}>
              <Download className="size-4" /> Export JSON
            </Button>
          </div>
        }
      />
      <Card className="mb-4 flex flex-wrap items-center justify-between gap-4 p-4">
        <div className="min-w-0">
          <h2 className="break-words text-sm font-semibold">{selected && !project ? 'Loading project…' : scope}</h2>
          <p className="mt-1 text-xs text-muted">Use the project selector to change scope.</p>
        </div>
        <div role="group" aria-label="Reporting period" className="flex flex-wrap gap-2">
          {[24, 168, 720].map((h) => (
            <Button
              key={h}
              size="sm"
              aria-pressed={hours === h}
              variant={hours === h ? 'primary' : 'secondary'}
              onClick={() => setHours(h)}
            >
              {h === 24 ? '24 hours' : `${h / 24} days`}
            </Button>
          ))}
        </div>
      </Card>
      {projects.error ? (
        <ErrorState error={projects.error} onRetry={() => void projects.refetch()} />
      ) : report.error ? (
        <ErrorState error={report.error} onRetry={() => void report.refetch()} />
      ) : !data || (selected && !project) ? (
        <Skeleton className="h-52 rounded-xl" />
      ) : (
        <>
          <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
            <div>
              <p className="text-2xl font-semibold tabular-nums">
                {data.included} {data.included === 1 ? 'incident' : 'incidents'} included
              </p>
              <p className="mt-1 text-xs text-muted">
                {new Date(data.from).toLocaleString()} – {new Date(data.to).toLocaleString()} · Local time
              </p>
            </div>
            <Link
              className="text-sm text-accent hover:underline"
              to={selected ? `/incidents?project=${selected}` : '/incidents'}
            >
              Browse all dates →
            </Link>
          </div>
          {data.partial && (
            <p role="status" className="mb-4 text-sm text-warning">
              Partial report. The first query matched {data.total} incidents. Results are limited to 150 records
              and may change during collection. Counts and export cover only the unique records included.
            </p>
          )}
          {data.included ? (
            <div className="grid gap-4 md:grid-cols-2">
              <Breakdown
                title="By status"
                total={data.included}
                rows={INCIDENT_STATUSES.map((s) => [STATUS_LABELS[s], data.statuses[s] ?? 0])}
              />
              <Breakdown
                title="By severity"
                total={data.included}
                rows={SEVERITIES.map((s) => [s, data.severities[s] ?? 0])}
              />
            </div>
          ) : (
            <EmptyState
              title={data.partial ? 'No records returned' : 'No simulated incidents in this period'}
              description="Try a different time range or project. These counts do not measure live service health."
            />
          )}
        </>
      )}
    </>
  );
}

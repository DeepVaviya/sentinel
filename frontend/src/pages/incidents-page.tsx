import { useMemo } from 'react';
import { Link, useSearchParams } from 'react-router';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, ListFilter, Siren, X } from 'lucide-react';
import {
  INCIDENT_STATUSES,
  MODEL_CLASSES,
  SEVERITIES,
  STATUS_LABELS,
  type IncidentStatus,
} from '@sentinel/shared';
import { SimulatedBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState, ErrorState, Skeleton } from '@/components/ui/feedback';
import { Input, Select } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { SeverityBadge, StatusBadge } from '@/features/incidents/incident-badges';
import { useProjects } from '@/hooks/use-projects';
import { endpoints, queryKeys, type IncidentFilters } from '@/services/endpoints';
import { cn } from '@/utils/cn';
import { formatDateTime, formatDuration } from '@/utils/format';

const PAGE_SIZE = 15;

export default function IncidentsPage() {
  const [params, setParams] = useSearchParams();
  const projects = useProjects();

  const filters: IncidentFilters = useMemo(
    () => ({
      page: Number(params.get('page') ?? 1) || 1,
      pageSize: PAGE_SIZE,
      status: params.get('status')?.split(',').filter(Boolean) ?? [],
      severity: params.get('severity') ? [params.get('severity')!] : [],
      projectId: params.get('project') ?? undefined,
      category: params.get('category') ? Number(params.get('category')) : undefined,
      from: params.get('from') ? new Date(params.get('from')!).toISOString() : undefined,
      to: params.get('to') ? new Date(`${params.get('to')}T23:59:59`).toISOString() : undefined,
    }),
    [params],
  );

  const incidents = useQuery({
    queryKey: queryKeys.incidents(filters),
    queryFn: () => endpoints.incidents(filters),
    placeholderData: keepPreviousData,
  });

  const update = (key: string, value: string | null) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    if (key !== 'page') next.delete('page');
    setParams(next, { replace: true });
  };
  const toggleStatus = (s: IncidentStatus) => {
    const current = new Set(filters.status);
    if (current.has(s)) current.delete(s);
    else current.add(s);
    update('status', [...current].join(',') || null);
  };
  const activeFilters = ['status', 'severity', 'project', 'category', 'from', 'to'].filter((k) =>
    params.get(k),
  ).length;
  const data = incidents.data;

  return (
    <>
      <PageHeader
        eyebrow={<SimulatedBadge />}
        title="Incidents"
        description="Every incident opened by the detection pipeline, with its lifecycle and evidence."
      />

      <Card className="mb-4 p-4">
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Filter by status">
          <ListFilter className="mr-1 size-4 text-subtle" aria-hidden />
          {INCIDENT_STATUSES.map((s) => {
            const on = filters.status?.includes(s);
            return (
              <button
                key={s}
                type="button"
                aria-pressed={on}
                onClick={() => toggleStatus(s)}
                className={cn(
                  'h-7 rounded-full border px-3 text-[12px] font-medium transition-colors',
                  on
                    ? 'border-accent/50 bg-accent/10 text-accent'
                    : 'border-border text-muted hover:border-border-strong hover:text-fg',
                )}
              >
                {STATUS_LABELS[s]}
              </button>
            );
          })}
          {activeFilters > 0 && (
            <Button
              variant="ghost"
              size="sm"
              className="ml-auto"
              onClick={() => setParams({}, { replace: true })}
            >
              <X className="size-3.5" /> Clear filters
            </Button>
          )}
        </div>
        <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-5">
          <Select
            aria-label="Severity"
            value={params.get('severity') ?? ''}
            onChange={(e) => update('severity', e.target.value || null)}
          >
            <option value="">All severities</option>
            {SEVERITIES.map((s) => (
              <option key={s} value={s}>
                {s[0]!.toUpperCase() + s.slice(1)}
              </option>
            ))}
          </Select>
          <Select
            aria-label="Project"
            value={params.get('project') ?? ''}
            onChange={(e) => update('project', e.target.value || null)}
          >
            <option value="">All projects</option>
            {projects.data?.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </Select>
          <Select
            aria-label="Category"
            value={params.get('category') ?? ''}
            onChange={(e) => update('category', e.target.value || null)}
          >
            <option value="">All categories</option>
            {MODEL_CLASSES.slice(1).map((c, i) => (
              <option key={c} value={i + 1}>
                {c}
              </option>
            ))}
          </Select>
          <Input
            type="date"
            aria-label="Detected from"
            className="h-9"
            value={params.get('from') ?? ''}
            onChange={(e) => update('from', e.target.value || null)}
          />
          <Input
            type="date"
            aria-label="Detected to"
            className="h-9"
            value={params.get('to') ?? ''}
            onChange={(e) => update('to', e.target.value || null)}
          />
        </div>
      </Card>

      <Card className="overflow-hidden">
        {incidents.isPending ? (
          <div className="space-y-2 p-4">
            {Array.from({ length: 6 }, (_, i) => (
              <Skeleton key={i} className="h-12" />
            ))}
          </div>
        ) : incidents.error ? (
          <ErrorState error={incidents.error} onRetry={() => void incidents.refetch()} />
        ) : !data?.items.length ? (
          <EmptyState
            icon={<Siren />}
            title={activeFilters ? 'No incidents match these filters' : 'No incidents yet'}
            description={
              activeFilters
                ? 'Try removing a filter or widening the date range.'
                : 'Incidents appear when the model sees three consecutive matching abnormal predictions.'
            }
            action={
              activeFilters ? (
                <Button size="sm" onClick={() => setParams({}, { replace: true })}>
                  Clear filters
                </Button>
              ) : undefined
            }
          />
        ) : (
          <>
            <div className="overflow-x-auto">
              <table
                className={cn(
                  'w-full min-w-[760px] text-left text-[13px]',
                  incidents.isPlaceholderData && 'opacity-60',
                )}
              >
                <thead className="border-b border-border bg-bg-2/60 font-mono text-[10.5px] tracking-wider text-subtle uppercase">
                  <tr>
                    <th scope="col" className="px-4 py-2.5 font-medium">
                      Incident
                    </th>
                    <th scope="col" className="px-4 py-2.5 font-medium">
                      Status
                    </th>
                    <th scope="col" className="px-4 py-2.5 font-medium">
                      Severity
                    </th>
                    <th scope="col" className="px-4 py-2.5 font-medium">
                      Project
                    </th>
                    <th scope="col" className="px-4 py-2.5 font-medium">
                      Detected
                    </th>
                    <th scope="col" className="px-4 py-2.5 text-right font-medium">
                      Duration
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/70">
                  {data.items.map((i) => (
                    <tr key={i.id} className="group transition-colors hover:bg-elevated/50">
                      <td className="max-w-[320px] px-4 py-3">
                        <Link to={`/incidents/${i.id}`} className="block focus-visible:outline-offset-4">
                          <span className="font-mono text-[11.5px] text-muted group-hover:text-accent">
                            {i.key}
                          </span>
                          <span className="block truncate font-medium">{i.title}</span>
                        </Link>
                      </td>
                      <td className="px-4 py-3">
                        <StatusBadge status={i.status} />
                      </td>
                      <td className="px-4 py-3">
                        <SeverityBadge severity={i.severity} />
                      </td>
                      <td className="px-4 py-3 text-muted">{i.projectName}</td>
                      <td className="px-4 py-3 font-mono text-[12px] text-muted">
                        {formatDateTime(i.detectedAt)}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-[12px] tabular">
                        {formatDuration(i.durationMs)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <nav
              className="flex items-center justify-between border-t border-border px-4 py-3"
              aria-label="Pagination"
            >
              <span className="text-[12px] text-muted">
                {(data.page - 1) * data.pageSize + 1}–{Math.min(data.page * data.pageSize, data.total)} of{' '}
                {data.total}
              </span>
              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={data.page <= 1}
                  onClick={() => update('page', String(data.page - 1))}
                  aria-label="Previous page"
                >
                  <ChevronLeft className="size-4" />
                </Button>
                <span className="font-mono text-[12px] text-muted">
                  {data.page} / {data.totalPages}
                </span>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={data.page >= data.totalPages}
                  onClick={() => update('page', String(data.page + 1))}
                  aria-label="Next page"
                >
                  <ChevronRight className="size-4" />
                </Button>
              </div>
            </nav>
          </>
        )}
      </Card>
    </>
  );
}

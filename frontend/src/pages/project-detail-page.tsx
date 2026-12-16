import { useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FlaskConical, Gauge, Pencil, Trash } from 'lucide-react';
import { toast } from 'sonner';
import { PHASE_LABELS } from '@sentinel/shared';
import { EChart } from '@/components/charts/echart';
import { chartColors, timeSeriesOption } from '@/components/charts/theme';
import { Badge, SimulatedBadge, StatusDot } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { ErrorState, Skeleton } from '@/components/ui/feedback';
import { LinkButton } from '@/components/ui/link-button';
import { PageHeader } from '@/components/ui/page-header';
import { LifecycleStepper } from '@/features/incidents/lifecycle-stepper';
import { MetricCard } from '@/features/metrics/metric-card';
import { RecentIncidents } from '@/features/metrics/recent-incidents';
import { ServiceHealthList } from '@/features/metrics/service-health';
import { ProjectFormDialog } from '@/features/projects/project-form-dialog';
import { useCan } from '@/hooks/use-session';
import { errorMessage } from '@/services/api';
import { endpoints, queryKeys } from '@/services/endpoints';
import { useUiStore } from '@/stores/ui-store';
import { formatDateTime, formatNumber, formatPercent } from '@/utils/format';

export default function ProjectDetailPage() {
  const { projectId = '' } = useParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const range = useUiStore((s) => s.timeRange);
  const setSelected = useUiStore((s) => s.setSelectedProject);
  const canEdit = useCan('project:update');
  const canDelete = useCan('project:delete');
  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const project = useQuery({
    queryKey: queryKeys.project(projectId),
    queryFn: () => endpoints.project(projectId),
    refetchInterval: 15_000,
  });
  const overview = useQuery({
    queryKey: queryKeys.overview(projectId, range),
    queryFn: () => endpoints.overview(projectId, range),
    refetchInterval: 10_000,
    placeholderData: (prev) => prev,
    enabled: project.isSuccess,
  });

  const remove = useMutation({
    mutationFn: () => endpoints.deleteProject(projectId),
    onSuccess: () => {
      toast.success('Project deleted');
      qc.removeQueries({ queryKey: queryKeys.project(projectId) });
      void qc.invalidateQueries({ queryKey: queryKeys.projects });
      navigate('/projects', { replace: true });
    },
    onError: (err) => toast.error(errorMessage(err)),
  });

  const d = overview.data;
  const chart = useMemo(
    () =>
      d &&
      timeSeriesOption({
        series: [
          {
            name: 'Response',
            color: chartColors.accent,
            data: d.series.map((p) => [Date.parse(p.t), p.responseMs]),
            area: true,
          },
          {
            name: 'Database',
            color: chartColors.accent2,
            data: d.series.map((p) => [Date.parse(p.t), p.dbMs]),
          },
        ],
        unit: 'ms',
      }),
    [d],
  );

  if (project.isPending) return <Skeleton className="h-96 rounded-[14px]" />;
  if (project.error)
    return (
      <Card>
        <ErrorState error={project.error} onRetry={() => void project.refetch()} />
      </Card>
    );
  const p = project.data;
  const sim = p.simulation;

  return (
    <>
      <PageHeader
        eyebrow={
          <>
            <Badge mono>{p.environment}</Badge>
            <SimulatedBadge />
          </>
        }
        title={p.name}
        description={p.description || 'No description.'}
        actions={
          <>
            <LinkButton to="/metrics" variant="secondary" className="max-sm:flex-1">
              <Gauge className="size-4" /> Live metrics
            </LinkButton>
            <Button
              variant="primary"
              className="max-sm:flex-1"
              onClick={() => {
                setSelected(p.id);
                navigate('/simulation');
              }}
            >
              <FlaskConical className="size-4" /> Simulate
            </Button>
            {canEdit && (
              <Button
                variant="secondary"
                size="icon"
                onClick={() => setEditing(true)}
                aria-label="Edit project"
              >
                <Pencil className="size-4" />
              </Button>
            )}
            {canDelete && (
              <Button
                variant="danger"
                size="icon"
                onClick={() => setConfirmDelete(true)}
                aria-label="Delete project"
              >
                <Trash className="size-4" />
              </Button>
            )}
          </>
        }
      />

      <div className="space-y-4">
        <Card className="p-5">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <StatusDot tone={sim?.running ? 'accent' : 'neutral'} pulse={sim?.running} />
              <span className="text-[13.5px] font-medium">
                {sim?.running ? 'Simulator running' : 'Simulator idle'}
              </span>
              {sim?.running && (
                <span className="text-[12px] text-subtle">
                  since {formatDateTime(sim.startedAt)} by {sim.startedBy}
                </span>
              )}
            </div>
            <Badge tone={sim && sim.phase !== 'monitoring' ? 'warning' : 'neutral'}>
              {PHASE_LABELS[sim?.phase ?? 'monitoring']}
            </Badge>
          </div>
          <LifecycleStepper phase={sim?.phase ?? 'monitoring'} />
        </Card>

        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          <MetricCard
            label="Avg latency"
            loading={!d}
            value={formatNumber(d?.summary.avgResponseMs)}
            unit="ms"
          />
          <MetricCard label="Error rate" loading={!d} value={formatPercent(d?.summary.avgErrorRatePct, 2)} />
          <MetricCard
            label="Active incidents"
            loading={!d}
            value={p.activeIncidentCount ?? 0}
            tone={(p.activeIncidentCount ?? 0) > 0 ? 'critical' : 'neutral'}
          />
          <MetricCard label="Samples in range" loading={!d} value={formatNumber(d?.summary.samples)} />
        </div>

        <div className="grid gap-4 xl:grid-cols-3">
          <Card className="xl:col-span-2">
            <CardHeader title="Latency" description="Checkout response time and database time" />
            <CardContent className="pb-3">
              {chart ? (
                <EChart option={chart} className="h-64" ariaLabel="Project latency" />
              ) : (
                <Skeleton className="h-64" />
              )}
            </CardContent>
          </Card>
          <Card>
            <CardHeader title="Service health" description="Latest samples vs. thresholds" />
            <CardContent>
              {d ? <ServiceHealthList services={d.services} /> : <Skeleton className="h-40" />}
            </CardContent>
          </Card>
        </div>

        <Card>
          <CardHeader title="Incidents" description="Most recent incidents for this project" />
          <CardContent>
            {d ? (
              <RecentIncidents incidents={d.recentIncidents} showProject={false} />
            ) : (
              <Skeleton className="h-32" />
            )}
          </CardContent>
        </Card>
      </div>

      <ProjectFormDialog
        open={editing}
        onOpenChange={setEditing}
        project={p}
        onSaved={() => void project.refetch()}
      />
      <Dialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={`Delete ${p.name}?`}
        description="This permanently deletes the project with its samples, incidents and simulation history. This cannot be undone."
      >
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setConfirmDelete(false)}>
            Cancel
          </Button>
          <Button variant="danger" loading={remove.isPending} onClick={() => remove.mutate()}>
            Delete project
          </Button>
        </div>
      </Dialog>
    </>
  );
}

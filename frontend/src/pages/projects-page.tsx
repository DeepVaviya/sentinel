import { useState } from 'react';
import { Link } from 'react-router';
import { motion } from 'motion/react';
import { ArrowUpRight, FolderKanban, Plus, Siren } from 'lucide-react';
import { PHASE_LABELS, type ProjectDTO } from '@sentinel/shared';
import { Badge, StatusDot } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState, ErrorState, Skeleton } from '@/components/ui/feedback';
import { PageHeader } from '@/components/ui/page-header';
import { ProjectFormDialog } from '@/features/projects/project-form-dialog';
import { useProjects } from '@/hooks/use-projects';
import { useCan } from '@/hooks/use-session';
import { formatRelative } from '@/utils/format';

const envTone = { production: 'critical', staging: 'warning', development: 'info' } as const;

function ProjectCard({ project, index }: { project: ProjectDTO; index: number }) {
  const running = project.simulation?.running;
  const incidents = project.activeIncidentCount ?? 0;
  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: Math.min(index, 8) * 0.04, duration: 0.25 }}
    >
      <Link to={`/projects/${project.id}`} className="group block h-full">
        <Card className="flex h-full flex-col p-5 transition-[border-color,transform] duration-200 group-hover:-translate-y-0.5 group-hover:border-border-strong">
          <div className="flex items-start justify-between gap-3">
            <div className="flex min-w-0 items-center gap-3">
              <span className="grid size-9 shrink-0 place-items-center rounded-lg border border-border bg-bg-2 font-mono text-[12px] font-semibold text-accent">
                {project.name.slice(0, 2).toUpperCase()}
              </span>
              <div className="min-w-0">
                <h3 className="truncate text-[14px] font-semibold">{project.name}</h3>
                <p className="truncate font-mono text-[11px] text-subtle">{project.slug}</p>
              </div>
            </div>
            <ArrowUpRight
              className="size-4 shrink-0 text-subtle transition-colors group-hover:text-accent"
              aria-hidden
            />
          </div>
          <p className="mt-3 line-clamp-2 min-h-[2.6em] text-[12.5px] leading-relaxed text-muted">
            {project.description || 'No description.'}
          </p>
          <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-border/70 pt-4">
            <Badge tone={envTone[project.environment]} mono>
              {project.environment}
            </Badge>
            <Badge tone={running ? 'accent' : 'neutral'}>
              <StatusDot tone={running ? 'accent' : 'neutral'} pulse={running} />
              {running ? PHASE_LABELS[project.simulation!.phase] : 'Simulator idle'}
            </Badge>
            {incidents > 0 && (
              <Badge tone="critical">
                <Siren className="size-3" aria-hidden /> {incidents} active
              </Badge>
            )}
            <span className="ml-auto text-[11.5px] text-subtle">
              Created {formatRelative(project.createdAt)}
            </span>
          </div>
        </Card>
      </Link>
    </motion.div>
  );
}

export default function ProjectsPage() {
  const projects = useProjects();
  const canCreate = useCan('project:create');
  const [creating, setCreating] = useState(false);

  return (
    <>
      <PageHeader
        title="Projects"
        description="Each project is an isolated application with its own telemetry, incidents and simulator."
        actions={
          canCreate && (
            <Button variant="primary" onClick={() => setCreating(true)}>
              <Plus className="size-4" /> New project
            </Button>
          )
        }
      />
      {projects.isPending ? (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {Array.from({ length: 3 }, (_, i) => (
            <Skeleton key={i} className="h-48 rounded-[14px]" />
          ))}
        </div>
      ) : projects.error ? (
        <Card>
          <ErrorState error={projects.error} onRetry={() => void projects.refetch()} />
        </Card>
      ) : !projects.data.length ? (
        <Card>
          <EmptyState
            icon={<FolderKanban />}
            title="No projects yet"
            description={
              canCreate
                ? 'Create a project to start monitoring simulated telemetry.'
                : 'An owner or admin can create the first project.'
            }
            action={
              canCreate && (
                <Button variant="primary" onClick={() => setCreating(true)}>
                  <Plus className="size-4" /> New project
                </Button>
              )
            }
          />
        </Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {projects.data.map((p, i) => (
            <ProjectCard key={p.id} project={p} index={i} />
          ))}
        </div>
      )}
      <ProjectFormDialog open={creating} onOpenChange={setCreating} />
    </>
  );
}

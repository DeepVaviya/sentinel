import { Fragment } from 'react';
import { Link, useLocation, useMatch, useNavigate } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { ChevronRight, LogOut, Menu as MenuIcon, Settings } from 'lucide-react';
import {
  TIME_RANGES,
  type IncidentDetailDTO,
  type ProjectDTO,
  type SessionDTO,
  type TimeRange,
} from '@sentinel/shared';
import { Select } from '@/components/ui/input';
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from '@/components/ui/menu';
import { useProjects } from '@/hooks/use-projects';
import { useLogout } from '@/hooks/use-session';
import { useConnectionStore, type ConnectionStatus } from '@/stores/connection-store';
import { useUiStore } from '@/stores/ui-store';
import { cn } from '@/utils/cn';
import { initials } from '@/utils/format';

const SECTION_LABELS: Record<string, string> = {
  '': 'Overview',
  projects: 'Projects',
  metrics: 'Live Metrics',
  incidents: 'Incidents',
  simulation: 'Simulation Lab',
  settings: 'Settings',
};

const RANGE_LABELS: Record<TimeRange, string> = {
  '15m': 'Last 15 minutes',
  '1h': 'Last hour',
  '6h': 'Last 6 hours',
  '24h': 'Last 24 hours',
};

function Breadcrumbs() {
  const { pathname } = useLocation();
  const qc = useQueryClient();
  const [section = '', id] = pathname.split('/').filter(Boolean);
  const crumbs: Array<{ label: string; to?: string }> = [
    { label: SECTION_LABELS[section] ?? 'Not found', to: id ? `/${section}` : undefined },
  ];
  if (id) {
    let label = id.slice(-6);
    if (section === 'projects') label = qc.getQueryData<ProjectDTO>(['projects', id])?.name ?? 'Project';
    if (section === 'incidents')
      label = qc.getQueryData<IncidentDetailDTO>(['incident', id])?.key ?? 'Incident';
    crumbs.push({ label });
  }
  return (
    <nav aria-label="Breadcrumb" className="min-w-0">
      <ol className="flex min-w-0 items-center gap-1.5 text-[13px]">
        <li className="hidden text-subtle sm:block">Sentinel</li>
        {crumbs.map((c, i) => (
          <Fragment key={i}>
            <ChevronRight className="hidden size-3.5 shrink-0 text-subtle sm:block" aria-hidden />
            <li className={cn('truncate', i === crumbs.length - 1 ? 'font-medium text-fg' : 'text-muted')}>
              {c.to ? (
                <Link to={c.to} className="hover:text-fg">
                  {c.label}
                </Link>
              ) : (
                <span aria-current="page">{c.label}</span>
              )}
            </li>
          </Fragment>
        ))}
      </ol>
    </nav>
  );
}

const STATUS: Record<ConnectionStatus, { label: string; dot: string; text: string }> = {
  idle: { label: 'Offline', dot: 'bg-subtle', text: 'text-subtle' },
  connecting: { label: 'Connecting', dot: 'bg-warning animate-pulse-soft', text: 'text-warning' },
  connected: { label: 'Live', dot: 'bg-accent', text: 'text-accent' },
  reconnecting: { label: 'Reconnecting', dot: 'bg-warning animate-pulse-soft', text: 'text-warning' },
  offline: { label: 'Disconnected', dot: 'bg-critical', text: 'text-critical' },
  unauthorized: { label: 'Signed out', dot: 'bg-critical', text: 'text-critical' },
};

export function ConnectionIndicator() {
  const status = useConnectionStore((s) => s.status);
  const s = STATUS[status];
  return (
    <span
      className={cn(
        'inline-flex h-8 items-center gap-2 rounded-lg border border-border bg-bg-2 px-2.5 text-[12px] font-medium',
        s.text,
      )}
      role="status"
      aria-live="polite"
      title={
        status === 'connected' ? 'Real-time connection active' : 'Real-time updates paused; data may be stale'
      }
    >
      <span className="relative flex size-2">
        {status === 'connected' && (
          <span className="absolute inset-0 animate-ping rounded-full bg-accent opacity-50" />
        )}
        <span className={cn('relative size-2 rounded-full', s.dot)} />
      </span>
      <span className="hidden sm:inline">{s.label}</span>
    </span>
  );
}

function AccountMenu({ session }: { session: SessionDTO }) {
  const logout = useLogout();
  const navigate = useNavigate();
  return (
    <Menu>
      <MenuTrigger
        className="grid size-8 place-items-center rounded-full bg-elevated font-mono text-[11px] font-semibold ring-1 ring-border-strong transition hover:ring-accent/50"
        aria-label="Account menu"
      >
        {initials(session.user.name)}
      </MenuTrigger>
      <MenuContent>
        <div className="px-2.5 py-2">
          <p className="truncate text-[13px] font-medium">{session.user.name}</p>
          <p className="truncate text-[11.5px] text-muted">{session.user.email}</p>
        </div>
        <MenuSeparator />
        <MenuItem onSelect={() => navigate('/settings')}>
          <Settings /> Settings
        </MenuItem>
        <MenuItem onSelect={() => logout.mutate()}>
          <LogOut /> Sign out
        </MenuItem>
      </MenuContent>
    </Menu>
  );
}

export function Topbar({ session, onOpenMobileNav }: { session: SessionDTO; onOpenMobileNav: () => void }) {
  const projects = useProjects();
  const selected = useUiStore((s) => s.selectedProjectId);
  const setSelected = useUiStore((s) => s.setSelectedProject);
  const range = useUiStore((s) => s.timeRange);
  const setRange = useUiStore((s) => s.setTimeRange);
  const onOverview = useMatch({ path: '/', end: true });
  const onProject = useMatch('/projects/:projectId');
  const showRange = !!(onOverview || onProject);

  return (
    <header className="sticky top-0 z-30 flex h-14 items-center gap-3 border-b border-border/80 bg-bg/80 px-4 backdrop-blur-md sm:px-6">
      <button
        type="button"
        onClick={onOpenMobileNav}
        className="grid size-9 shrink-0 place-items-center rounded-lg text-muted hover:bg-elevated hover:text-fg lg:hidden"
        aria-label="Open navigation"
      >
        <MenuIcon className="size-5" />
      </button>
      <div className="min-w-0 flex-1">
        <Breadcrumbs />
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <label className="sr-only" htmlFor="project-select">
          Project
        </label>
        <Select
          id="project-select"
          className="hidden w-44 md:block"
          value={selected ?? ''}
          onChange={(e) => setSelected(e.target.value || null)}
          disabled={!projects.data?.length}
        >
          <option value="">All projects</option>
          {projects.data?.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </Select>
        {showRange && (
          <>
            <label className="sr-only" htmlFor="range-select">
              Time range
            </label>
            <Select
              id="range-select"
              className="hidden w-40 sm:block"
              value={range}
              onChange={(e) => setRange(e.target.value as TimeRange)}
            >
              {TIME_RANGES.map((r) => (
                <option key={r} value={r}>
                  {RANGE_LABELS[r]}
                </option>
              ))}
            </Select>
          </>
        )}
        <ConnectionIndicator />
        <AccountMenu session={session} />
      </div>
    </header>
  );
}

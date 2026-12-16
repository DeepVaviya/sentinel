import {
  Bot,
  BrainCircuit,
  Building,
  FileChartColumn,
  FlaskConical,
  FolderKanban,
  Gauge,
  LayoutDashboard,
  Network,
  Plug,
  ScrollText,
  Settings,
  Siren,
  Waypoints,
  type LucideIcon,
} from 'lucide-react';

export interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  end?: boolean;
}

export const PRIMARY_NAV: NavItem[] = [
  { to: '/', label: 'Overview', icon: LayoutDashboard, end: true },
  { to: '/projects', label: 'Projects', icon: FolderKanban },
  { to: '/metrics', label: 'Live Metrics', icon: Gauge },
  { to: '/incidents', label: 'Incidents', icon: Siren },
  { to: '/simulation', label: 'Simulation Lab', icon: FlaskConical },
];

export const SECONDARY_NAV: NavItem[] = [{ to: '/settings', label: 'Settings', icon: Settings }];

/** Shown greyed out with a "Planned" tag. They are not links: these features do not exist yet. */
export const PLANNED_NAV: Array<{ label: string; icon: LucideIcon; phase: string }> = [
  { label: 'Infrastructure Map', icon: Network, phase: 'Phase 10' },
  { label: 'Log Explorer', icon: ScrollText, phase: 'Phase 4' },
  { label: 'Traces', icon: Waypoints, phase: 'Phase 4' },
  { label: 'AI Copilot', icon: Bot, phase: 'Phase 8' },
  { label: 'Model Performance', icon: BrainCircuit, phase: 'Phase 6' },
  { label: 'Integrations', icon: Plug, phase: 'Phase 3' },
  { label: 'Reports', icon: FileChartColumn, phase: 'Phase 12' },
  { label: 'Organization', icon: Building, phase: 'Phase 3' },
];

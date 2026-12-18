import { NavLink } from 'react-router';
import { Check, ChevronsUpDown, Lock, PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import type { SessionDTO } from '@sentinel/shared';
import { Logo } from '@/components/brand/logo';
import { Menu, MenuContent, MenuItem, MenuLabel, MenuSeparator, MenuTrigger } from '@/components/ui/menu';
import { useSwitchOrganization } from '@/hooks/use-session';
import { useUiStore } from '@/stores/ui-store';
import { cn } from '@/utils/cn';
import { initials } from '@/utils/format';
import { LIVE_NAV, PLANNED_NAV, SECONDARY_NAV, SIMULATION_NAV, WORKSPACE_NAV, type NavItem } from './nav';

function NavEntry({
  item,
  collapsed,
  onNavigate,
}: {
  item: NavItem;
  collapsed: boolean;
  onNavigate?: () => void;
}) {
  const Icon = item.icon;
  return (
    <NavLink
      to={item.to}
      end={item.end}
      onClick={onNavigate}
      title={collapsed ? item.label : undefined}
      className={({ isActive }) =>
        cn(
          'group relative flex h-9 items-center gap-3 rounded-lg px-2.5 text-[13.5px] font-medium transition-colors',
          collapsed && 'justify-center px-0',
          isActive ? 'bg-elevated text-fg' : 'text-muted hover:bg-elevated/60 hover:text-fg',
        )
      }
    >
      {({ isActive }) => (
        <>
          {isActive && (
            <span className="absolute top-2 bottom-2 left-0 w-[2px] rounded-full bg-accent" aria-hidden />
          )}
          <Icon
            className={cn(
              'size-[17px] shrink-0',
              isActive ? 'text-accent' : 'text-subtle group-hover:text-muted',
            )}
            aria-hidden
          />
          {!collapsed && <span className="truncate">{item.label}</span>}
        </>
      )}
    </NavLink>
  );
}

function OrgSwitcher({ session, collapsed }: { session: SessionDTO; collapsed: boolean }) {
  const switchOrg = useSwitchOrganization();
  const active = session.memberships.find((m) => m.organizationId === session.activeOrganizationId);
  return (
    <Menu>
      <MenuTrigger
        className={cn(
          'flex w-full items-center gap-2.5 rounded-lg border border-border bg-bg-2 p-1.5 text-left transition-colors hover:border-border-strong',
          collapsed && 'justify-center border-transparent bg-transparent',
        )}
        aria-label="Switch organization"
      >
        <span className="grid size-7 shrink-0 place-items-center rounded-md bg-accent-2/15 font-mono text-[11px] font-semibold text-accent-2">
          {initials(active?.organizationName ?? '?')}
        </span>
        {!collapsed && (
          <>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[13px] font-medium">
                {active?.organizationName ?? 'No organization'}
              </span>
              <span className="block font-mono text-[10.5px] tracking-wide text-subtle uppercase">
                {session.role ?? '—'}
              </span>
            </span>
            <ChevronsUpDown className="size-4 shrink-0 text-subtle" aria-hidden />
          </>
        )}
      </MenuTrigger>
      <MenuContent align="start" className="w-60">
        <MenuLabel>Organizations</MenuLabel>
        {session.memberships.map((m) => (
          <MenuItem
            key={m.organizationId}
            onSelect={() =>
              m.organizationId !== session.activeOrganizationId && switchOrg.mutate(m.organizationId)
            }
          >
            <span className="min-w-0 flex-1 truncate">{m.organizationName}</span>
            <span className="font-mono text-[10px] text-subtle uppercase">{m.role}</span>
            {m.organizationId === session.activeOrganizationId && <Check className="!text-accent" />}
          </MenuItem>
        ))}
        <MenuSeparator />
        <MenuItem disabled>
          <Lock /> Invitations &amp; members (planned)
        </MenuItem>
      </MenuContent>
    </Menu>
  );
}

function ProfileLink({
  session,
  collapsed,
  onNavigate,
}: {
  session: SessionDTO;
  collapsed: boolean;
  onNavigate?: () => void;
}) {
  return (
    <NavLink
      to="/settings"
      onClick={onNavigate}
      title="Profile and settings"
      className={cn(
        'flex w-full items-center gap-2.5 rounded-lg p-1.5 text-left transition-colors hover:bg-elevated/70',
        collapsed && 'justify-center',
      )}
    >
      <span className="grid size-7 shrink-0 place-items-center rounded-full bg-elevated font-mono text-[11px] font-semibold text-fg ring-1 ring-border-strong">
        {initials(session.user.name)}
      </span>
      {!collapsed && (
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px] font-medium">{session.user.name}</span>
          <span className="block truncate text-[11.5px] text-subtle">{session.user.email}</span>
        </span>
      )}
    </NavLink>
  );
}

export function SidebarContent({
  session,
  collapsed,
  onNavigate,
}: {
  session: SessionDTO;
  collapsed: boolean;
  onNavigate?: () => void;
}) {
  const toggle = useUiStore((s) => s.toggleSidebar);
  return (
    <div className="flex h-full flex-col">
      <div className={cn('flex h-14 items-center px-3', collapsed ? 'justify-center' : 'justify-between')}>
        <NavLink to="/" onClick={onNavigate} aria-label="Sentinel AI home" className="rounded-lg">
          <Logo collapsed={collapsed} />
        </NavLink>
        {!collapsed && !onNavigate && (
          <button
            type="button"
            onClick={toggle}
            className="grid size-7 place-items-center rounded-md text-subtle transition-colors hover:bg-elevated hover:text-fg"
            aria-label="Collapse sidebar"
          >
            <PanelLeftClose className="size-4" />
          </button>
        )}
      </div>
      <div className="px-3 pb-3">
        <OrgSwitcher session={session} collapsed={collapsed} />
      </div>

      <nav aria-label="Main" className="flex-1 space-y-6 overflow-y-auto px-3 py-2">
        {(
          [
            { title: 'Workspace', items: WORKSPACE_NAV, hint: undefined },
            { title: 'Live monitoring', items: LIVE_NAV, hint: 'Real telemetry from the Sentinel SDK' },
            { title: 'Simulation', items: SIMULATION_NAV, hint: 'Generated by the Sentinel simulator' },
          ] as const
        ).map((section) => (
          <div key={section.title} className="space-y-0.5">
            {!collapsed && (
              <p
                className="mb-1.5 px-2.5 font-mono text-[10px] tracking-[0.14em] text-subtle uppercase"
                title={section.hint}
              >
                {section.title}
              </p>
            )}
            {section.items.map((item) => (
              <NavEntry key={item.to} item={item} collapsed={collapsed} onNavigate={onNavigate} />
            ))}
          </div>
        ))}
        <div className="space-y-0.5">
          {!collapsed && (
            <p className="mb-1.5 px-2.5 font-mono text-[10px] tracking-[0.14em] text-subtle uppercase">
              Account
            </p>
          )}
          {SECONDARY_NAV.map((item) => (
            <NavEntry key={item.to} item={item} collapsed={collapsed} onNavigate={onNavigate} />
          ))}
        </div>
        {!collapsed && (
          <div>
            <p className="mb-1.5 px-2.5 font-mono text-[10px] tracking-[0.14em] text-subtle uppercase">
              Planned
            </p>
            <ul className="space-y-0.5" aria-label="Planned features (not yet available)">
              {PLANNED_NAV.map(({ label, icon: Icon, phase }) => (
                <li
                  key={label}
                  aria-disabled="true"
                  title={`Not available yet. Planned for ${phase} (see ROADMAP.md).`}
                  className="flex h-8 cursor-default items-center gap-3 rounded-lg px-2.5 text-[13px] text-subtle/80"
                >
                  <Icon className="size-4 shrink-0 opacity-60" aria-hidden />
                  <span className="flex-1 truncate">{label}</span>
                  <span className="rounded border border-border px-1 font-mono text-[9.5px] tracking-wide uppercase">
                    Planned
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </nav>

      <div className="border-t border-border p-3">
        {collapsed && !onNavigate && (
          <button
            type="button"
            onClick={toggle}
            className="mb-2 grid h-8 w-full place-items-center rounded-md text-subtle transition-colors hover:bg-elevated hover:text-fg"
            aria-label="Expand sidebar"
          >
            <PanelLeftOpen className="size-4" />
          </button>
        )}
        <ProfileLink session={session} collapsed={collapsed} onNavigate={onNavigate} />
      </div>
    </div>
  );
}

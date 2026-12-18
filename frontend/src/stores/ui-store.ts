import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { LiveEnvironment, LiveRange, TimeRange } from '@sentinel/shared';

interface UiState {
  sidebarCollapsed: boolean;
  mobileNavOpen: boolean;
  /** null = all projects (organization-wide views only). */
  selectedProjectId: string | null;
  timeRange: TimeRange;
  /** Live monitoring filters (kept separate from the simulation time range). */
  liveRange: LiveRange;
  /** null = all environments reported by the project's services. */
  liveEnvironment: LiveEnvironment | null;
  setLiveRange: (range: LiveRange) => void;
  setLiveEnvironment: (env: LiveEnvironment | null) => void;
  toggleSidebar: () => void;
  setMobileNav: (open: boolean) => void;
  setSelectedProject: (id: string | null) => void;
  setTimeRange: (range: TimeRange) => void;
}

/** UI preferences only. Authentication state never lives in localStorage. */
export const useUiStore = create<UiState>()(
  persist(
    (set) => ({
      sidebarCollapsed: false,
      mobileNavOpen: false,
      selectedProjectId: null,
      timeRange: '1h',
      liveRange: '15m',
      liveEnvironment: null,
      setLiveRange: (liveRange) => set({ liveRange }),
      setLiveEnvironment: (liveEnvironment) => set({ liveEnvironment }),
      toggleSidebar: () => set((s) => ({ sidebarCollapsed: !s.sidebarCollapsed })),
      setMobileNav: (open) => set({ mobileNavOpen: open }),
      setSelectedProject: (id) => set({ selectedProjectId: id }),
      setTimeRange: (range) => set({ timeRange: range }),
    }),
    {
      name: 'sentinel-ui',
      partialize: (s) => ({
        sidebarCollapsed: s.sidebarCollapsed,
        selectedProjectId: s.selectedProjectId,
        timeRange: s.timeRange,
        liveRange: s.liveRange,
        liveEnvironment: s.liveEnvironment,
      }),
    },
  ),
);

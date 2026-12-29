import { useEffect, useRef } from 'react';
import { keepPreviousData, useQuery, useQueryClient, type QueryKey } from '@tanstack/react-query';
import { liveEndpoints, type LiveFilters } from '@/services/endpoints';
import { socketManager } from '@/services/socket';
import { useConnectionStore } from '@/stores/connection-store';
import { useUiStore } from '@/stores/ui-store';
import { useActiveProject } from './use-projects';

const INVALIDATE_EVERY_MS = 3000;

/**
 * Subscribes to the project's room and refreshes LIVE queries when Sentinel receives telemetry for it.
 * Refreshes are throttled; while the socket is down queries fall back to polling (see useLiveQuery).
 */
export function useLiveStream(projectId: string | null | undefined) {
  const qc = useQueryClient();
  const last = useRef(0);
  const pending = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!projectId) return undefined;
    const refresh = () => {
      const wait = INVALIDATE_EVERY_MS - (Date.now() - last.current);
      if (pending.current) return;
      pending.current = setTimeout(
        () => {
          pending.current = null;
          last.current = Date.now();
          void qc.invalidateQueries({ queryKey: ['live', projectId] });
        },
        Math.max(0, wait),
      );
    };
    const offs = [
      socketManager.on('live:telemetry', (n) => n.projectId === projectId && refresh()),
      socketManager.on('live:service', (n) => n.projectId === projectId && refresh()),
      socketManager.on('recovery:changed', (n) => {
        if (n.projectId === projectId)
          void qc.invalidateQueries({ queryKey: ['incident-review', projectId] });
      }),
      socketManager.on('live:incident', (i) => i.projectId === projectId && refresh()),
    ];
    const unwatch = socketManager.watchProject(
      projectId,
      () => undefined,
      () => undefined,
    );
    return () => {
      offs.forEach((off) => off());
      unwatch();
      if (pending.current) clearTimeout(pending.current);
      pending.current = null;
    };
  }, [projectId, qc]);
}

/** Current LIVE filters: active project, environment and range from the top bar. */
export function useLiveFilters() {
  const { project, isPending, data: projects, error, refetch } = useActiveProject();
  const range = useUiStore((s) => s.liveRange);
  const environment = useUiStore((s) => s.liveEnvironment);
  const filters: LiveFilters | null = project ? { projectId: project.id, range, environment } : null;
  return {
    project,
    projects,
    projectsPending: isPending,
    projectsError: error,
    refetchProjects: refetch,
    filters,
  };
}

/** A LIVE query keyed under ['live', projectId, ...]. Polls every 15 s only while the socket is down. */
export function useLiveQuery<T>(
  key: readonly unknown[],
  filters: LiveFilters | null,
  fetcher: (f: LiveFilters) => Promise<T>,
  opts: { enabled?: boolean } = {},
) {
  const connected = useConnectionStore((s) => s.status === 'connected');
  const queryKey: QueryKey = [
    'live',
    filters?.projectId,
    ...key,
    filters?.range,
    filters?.environment ?? 'all',
  ];
  return useQuery({
    queryKey,
    queryFn: () => fetcher(filters!),
    enabled: !!filters && (opts.enabled ?? true),
    placeholderData: keepPreviousData,
    staleTime: 2000,
    refetchInterval: connected ? 60_000 : 15_000,
  });
}

export function useLiveEnvironments(projectId: string | null | undefined) {
  return useQuery({
    queryKey: ['live', projectId, 'environments'],
    queryFn: () => liveEndpoints.environments(projectId!),
    enabled: !!projectId,
    staleTime: 30_000,
  });
}

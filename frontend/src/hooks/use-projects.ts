import { useEffect, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { endpoints, queryKeys } from '@/services/endpoints';
import { useUiStore } from '@/stores/ui-store';

export function useProjects() {
  return useQuery({ queryKey: queryKeys.projects, queryFn: endpoints.projects, staleTime: 15_000 });
}

/**
 * The project used by single-project pages (live metrics, simulation lab): the project chosen in the
 * top bar, or the first project when "All projects" is selected.
 */
export function useActiveProject() {
  const projects = useProjects();
  const selected = useUiStore((s) => s.selectedProjectId);
  const setSelected = useUiStore((s) => s.setSelectedProject);

  // Forget a selection that no longer exists (deleted project or switched organization).
  useEffect(() => {
    if (selected && projects.data && !projects.data.some((p) => p.id === selected)) setSelected(null);
  }, [selected, projects.data, setSelected]);

  const project = useMemo(
    () => projects.data?.find((p) => p.id === selected) ?? projects.data?.[0] ?? null,
    [projects.data, selected],
  );
  return { ...projects, project, isAllSelected: !selected };
}

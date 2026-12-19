import { useQuery } from '@tanstack/react-query';
import type { Category } from '@shopsphere/shared';
import { api } from '@/lib/api';
import { keys } from '@/lib/query';

export function useCategories() {
  return useQuery({
    queryKey: keys.categories,
    queryFn: () => api<{ items: Category[] }>('/categories'),
    staleTime: 30_000,
    refetchOnWindowFocus: true,
  });
}

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router';
import { toast } from 'sonner';
import { can, type Permission } from '@sentinel/shared';
import { endpoints, queryKeys } from '@/services/endpoints';
import { errorMessage } from '@/services/api';
import { socketManager } from '@/services/socket';

export function useSession() {
  return useQuery({ queryKey: queryKeys.session, queryFn: endpoints.me, staleTime: 60_000, retry: 1 });
}

/** UI hint only. Every permission is enforced again on the server. */
export function useCan(permission: Permission): boolean {
  const { data } = useSession();
  return can(data?.role, permission);
}

export function useLogout() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  return useMutation({
    mutationFn: endpoints.logout,
    onSettled: () => {
      socketManager.disconnect();
      qc.clear();
      qc.setQueryData(queryKeys.session, null);
      navigate('/login', { replace: true });
    },
  });
}

export function useSwitchOrganization() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: endpoints.switchOrganization,
    onSuccess: (session) => {
      qc.removeQueries({ predicate: (q) => q.queryKey[0] !== 'session' });
      qc.setQueryData(queryKeys.session, session);
      socketManager.restart();
      const org = session.memberships.find((m) => m.organizationId === session.activeOrganizationId);
      toast.success(`Switched to ${org?.organizationName ?? 'organization'}`);
    },
    onError: (err) => toast.error(errorMessage(err)),
  });
}

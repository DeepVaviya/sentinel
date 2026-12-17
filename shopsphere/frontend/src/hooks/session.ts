import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { LoginInput, PublicUser, RegisterInput, Role } from '@shopsphere/shared';
import { api } from '@/lib/api';
import { keys } from '@/lib/query';

export interface SessionUser {
  id: string;
  name: string;
  email: string;
  role: Role;
}

export function useSession() {
  const q = useQuery({
    queryKey: keys.session,
    queryFn: () => api<{ user: SessionUser | null }>('/auth/session'),
    staleTime: 5 * 60_000,
  });
  return {
    user: q.data?.user ?? null,
    isLoading: q.isLoading,
    isError: q.isError,
    error: q.error,
    refetch: q.refetch,
  };
}

/** Clears every per-user cache when the identity changes. */
function useResetUserData() {
  const qc = useQueryClient();
  return (user: SessionUser | null) => {
    qc.setQueryData(keys.session, { user });
    qc.removeQueries({
      predicate: (q) =>
        q.queryKey[0] !== 'session' && !['products', 'product', 'categories'].includes(String(q.queryKey[0])),
    });
  };
}

export function useLogin() {
  const reset = useResetUserData();
  return useMutation({
    mutationFn: (input: LoginInput) =>
      api<{ user: PublicUser }>('/auth/login', { method: 'POST', body: input }),
    onSuccess: ({ user }) => reset({ id: user.id, name: user.name, email: user.email, role: user.role }),
  });
}

export function useRegister() {
  const reset = useResetUserData();
  return useMutation({
    mutationFn: (input: RegisterInput) =>
      api<{ user: PublicUser }>('/auth/register', { method: 'POST', body: input }),
    onSuccess: ({ user }) => reset({ id: user.id, name: user.name, email: user.email, role: user.role }),
  });
}

export function useLogout() {
  const reset = useResetUserData();
  return useMutation({
    mutationFn: () => api<void>('/auth/logout', { method: 'POST' }),
    onSettled: () => reset(null),
  });
}

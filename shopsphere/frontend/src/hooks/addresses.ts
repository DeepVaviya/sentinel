import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import type { Address, AddressInput } from '@shopsphere/shared';
import { api, errorMessage } from '@/lib/api';
import { keys } from '@/lib/query';

export function useAddresses() {
  return useQuery({ queryKey: keys.addresses, queryFn: () => api<{ items: Address[] }>('/addresses') });
}

export function useAddressMutations() {
  const qc = useQueryClient();
  const refresh = () => qc.invalidateQueries({ queryKey: keys.addresses });
  const onError = (err: unknown) => toast.error(errorMessage(err, 'Could not save the address'));
  return {
    create: useMutation({
      mutationFn: (input: AddressInput) => api<Address>('/addresses', { method: 'POST', body: input }),
      onSuccess: () => void refresh(),
    }),
    update: useMutation({
      mutationFn: ({ id, input }: { id: string; input: AddressInput }) =>
        api<Address>(`/addresses/${id}`, { method: 'PATCH', body: input }),
      onSuccess: () => void refresh(),
    }),
    makeDefault: useMutation({
      mutationFn: (id: string) => api<Address>(`/addresses/${id}/default`, { method: 'POST' }),
      onSuccess: () => void refresh(),
      onError,
    }),
    remove: useMutation({
      mutationFn: (id: string) => api<void>(`/addresses/${id}`, { method: 'DELETE' }),
      onSuccess: () => {
        void refresh();
        toast('Address removed');
      },
      onError,
    }),
  };
}

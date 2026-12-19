import { useEffect } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import type { CheckoutResponse, Order, OrderStatus, Payment } from '@shopsphere/shared';
import { api, errorMessage } from '@/lib/api';
import { keys } from '@/lib/query';
import type { PaymentChoiceValue } from '@/components/payment-choice';

/** Statuses that will change without customer action, so the page keeps polling. */
const MOVING: readonly OrderStatus[] = ['PENDING', 'PAYMENT_PROCESSING', 'CONFIRMED', 'SHIPPED'];

export function useOrder(id: string) {
  const qc = useQueryClient();
  const result = useQuery({
    queryKey: keys.order(id),
    queryFn: () => api<Order>(`/orders/${id}`),
    refetchInterval: (q) =>
      q.state.data && (q.state.data.cartCleanupPending || MOVING.includes(q.state.data.status))
        ? 10_000
        : false,
  });
  const pending = result.data?.cartCleanupPending;
  const status = result.data?.status;
  useEffect(() => {
    if (status && ['CONFIRMED', 'SHIPPED', 'DELIVERED'].includes(status))
      void qc.invalidateQueries({ queryKey: keys.cart });
  }, [status, pending, qc]);
  return result;
}
export function useOrderPayments(id: string, status?: OrderStatus) {
  return useQuery({
    queryKey: [...keys.orderPayments(id), status],
    queryFn: () => api<{ items: Payment[] }>(`/payments/order/${id}`),
  });
}

export function useOrderActions(id: string) {
  const qc = useQueryClient();
  const refresh = (order: Order) => {
    qc.setQueryData(keys.order(id), order);
    void qc.invalidateQueries({ queryKey: ['orders'] });
    void qc.invalidateQueries({ queryKey: keys.orderPayments(id) });
  };
  return {
    cancel: useMutation({
      mutationFn: () => api<Order>(`/orders/${id}/cancel`, { method: 'POST' }),
      onSuccess: (order) => {
        refresh(order);
        toast.success('Order cancelled', { description: 'Any payment taken is refunded (simulated).' });
      },
      onError: (err) => toast.error(errorMessage(err, 'The order could not be cancelled')),
    }),
    retry: useMutation({
      mutationFn: (choice: PaymentChoiceValue & { quote: string }) =>
        api<CheckoutResponse>(`/orders/${id}/retry-payment`, { method: 'POST', body: choice }),
      onSuccess: async ({ order }) => {
        await qc.cancelQueries({ queryKey: keys.cart });
        await qc.invalidateQueries({ queryKey: keys.cart, refetchType: 'all' });
        refresh(order);
        if (order.status === 'CONFIRMED') toast.success('Payment successful (simulated)');
        else toast.error(order.payment.lastFailureReason ?? 'The payment did not go through');
      },
      onError: (err) => toast.error(errorMessage(err, 'The payment could not be retried')),
    }),
  };
}

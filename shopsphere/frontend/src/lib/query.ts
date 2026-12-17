import { QueryClient } from '@tanstack/react-query';
import { ApiError } from './api';

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      refetchOnWindowFocus: false,
      retry: (count, err) => {
        if (err instanceof ApiError && err.status >= 400 && err.status < 500) return false;
        return count < 2;
      },
    },
    mutations: { retry: false },
  },
});

export const keys = {
  session: ['session'] as const,
  me: ['me'] as const,
  cart: ['cart'] as const,
  wishlist: ['wishlist'] as const,
  categories: ['categories'] as const,
  products: (params: unknown) => ['products', params] as const,
  product: (slug: string) => ['product', slug] as const,
  recommendations: (slug: string) => ['product', slug, 'recommendations'] as const,
  addresses: ['addresses'] as const,
  orders: (params: unknown) => ['orders', params] as const,
  order: (id: string) => ['order', id] as const,
  orderPayments: (id: string) => ['order', id, 'payments'] as const,
  notifications: ['notifications'] as const,
  admin: (...parts: unknown[]) => ['admin', ...parts] as const,
};

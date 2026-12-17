import type { ServiceKey } from '@shopsphere/shared';

export type Target = Exclude<ServiceKey, 'gateway'>;
export type Access = 'public' | 'user' | 'admin';

export interface RouteRule {
  prefix: string;
  target: Target;
  access: Access;
  /** Limits the methods allowed (public catalogue is read-only). */
  methods?: string[];
}

/** Gateway routing table. First match wins, so specific prefixes come first. */
export const ROUTES: RouteRule[] = [
  { prefix: '/api/admin/customers/summary', target: 'order', access: 'admin' },
  { prefix: '/api/admin/customers', target: 'auth', access: 'admin' },
  { prefix: '/api/admin/products', target: 'product', access: 'admin' },
  { prefix: '/api/admin/inventory', target: 'product', access: 'admin' },
  { prefix: '/api/admin/orders', target: 'order', access: 'admin' },
  { prefix: '/api/admin/payments', target: 'payment', access: 'admin' },
  { prefix: '/api/admin/queues', target: 'workers', access: 'admin' },
  { prefix: '/api/auth/me', target: 'auth', access: 'user', methods: ['GET'] },
  { prefix: '/api/auth/profile', target: 'auth', access: 'user', methods: ['PATCH'] },
  { prefix: '/api/auth/password', target: 'auth', access: 'user', methods: ['POST'] },
  { prefix: '/api/products', target: 'product', access: 'public', methods: ['GET'] },
  { prefix: '/api/categories', target: 'product', access: 'public', methods: ['GET'] },
  { prefix: '/api/cart', target: 'cart', access: 'user' },
  { prefix: '/api/wishlist', target: 'cart', access: 'user' },
  { prefix: '/api/orders', target: 'order', access: 'user' },
  { prefix: '/api/addresses', target: 'order', access: 'user' },
  { prefix: '/api/payments', target: 'payment', access: 'user', methods: ['GET'] },
  { prefix: '/api/notifications', target: 'workers', access: 'user' },
];

export function matchRoute(path: string): RouteRule | undefined {
  return ROUTES.find((r) => path === r.prefix || path.startsWith(`${r.prefix}/`));
}

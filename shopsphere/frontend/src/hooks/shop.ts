import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useLocation } from 'react-router';
import { toast } from 'sonner';
import type { CartView, ProductSummary } from '@shopsphere/shared';
import { api, errorMessage } from '@/lib/api';
import { keys } from '@/lib/query';
import { useSession } from './session';

export function useCart() {
  const { user } = useSession();
  return useQuery({
    queryKey: keys.cart,
    queryFn: () => api<CartView>('/cart'),
    enabled: user?.role === 'customer',
  });
}

export function useWishlist() {
  const { user } = useSession();
  return useQuery({
    queryKey: keys.wishlist,
    queryFn: () => api<{ items: ProductSummary[] }>('/wishlist'),
    enabled: user?.role === 'customer',
  });
}

/** Sends signed-out shoppers to login and back to where they were. */
export function useRequireLogin() {
  const { user } = useSession();
  const navigate = useNavigate();
  const location = useLocation();
  return () => {
    if (user) return user.role === 'customer';
    navigate(`/login?next=${encodeURIComponent(location.pathname + location.search)}`);
    toast('Sign in to continue', { description: 'Your cart and wishlist are saved to your account.' });
    return false;
  };
}

export function useCartMutations() {
  const qc = useQueryClient();
  const set = (view: CartView) => qc.setQueryData(keys.cart, view);
  const onError = (err: unknown) => toast.error(errorMessage(err, 'Could not update your cart'));

  const add = useMutation({
    mutationFn: (v: { productId: string; quantity?: number }) =>
      api<CartView>('/cart/items', {
        method: 'POST',
        body: { productId: v.productId, quantity: v.quantity ?? 1 },
      }),
    onSuccess: (view) => {
      set(view);
      toast.success('Added to cart');
    },
    onError,
  });
  const update = useMutation({
    mutationFn: (v: { productId: string; quantity: number }) =>
      api<CartView>(`/cart/items/${v.productId}`, { method: 'PATCH', body: { quantity: v.quantity } }),
    onSuccess: set,
    onError,
  });
  const remove = useMutation({
    mutationFn: (productId: string) => api<CartView>(`/cart/items/${productId}`, { method: 'DELETE' }),
    onSuccess: set,
    onError,
  });
  const clear = useMutation({
    mutationFn: () => api<CartView>('/cart', { method: 'DELETE' }),
    onSuccess: set,
    onError,
  });
  return { add, update, remove, clear };
}

export function useWishlistMutations() {
  const qc = useQueryClient();
  const onError = (err: unknown) => toast.error(errorMessage(err, 'Could not update your wishlist'));
  const refresh = () => qc.invalidateQueries({ queryKey: keys.wishlist });

  const save = useMutation({
    mutationFn: (productId: string) => api('/wishlist', { method: 'POST', body: { productId } }),
    onSuccess: () => {
      void refresh();
      toast.success('Saved to wishlist');
    },
    onError,
  });
  const unsave = useMutation({
    mutationFn: (productId: string) => api(`/wishlist/${productId}`, { method: 'DELETE' }),
    onSuccess: () => void refresh(),
    onError,
  });
  const moveToCart = useMutation({
    mutationFn: (productId: string) =>
      api<CartView>(`/wishlist/${productId}/move-to-cart`, { method: 'POST' }),
    onSuccess: (view) => {
      qc.setQueryData(keys.cart, view);
      void refresh();
      toast.success('Moved to cart');
    },
    onError,
  });
  return { save, unsave, moveToCart };
}

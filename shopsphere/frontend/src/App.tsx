import { lazy, Suspense, type ReactNode } from 'react';
import { createBrowserRouter, RouterProvider } from 'react-router';
import { FullPageSpinner, RequireAuth, StoreLayout } from '@/components/layout';

const HomePage = lazy(() => import('@/pages/home'));
const CatalogPage = lazy(() => import('@/pages/catalog'));
const CategoriesPage = lazy(() => import('@/pages/categories'));
const ProductPage = lazy(() => import('@/pages/product'));
const CartPage = lazy(() => import('@/pages/cart'));
const WishlistPage = lazy(() => import('@/pages/wishlist'));
const CheckoutPage = lazy(() => import('@/pages/checkout'));
const ConfirmationPage = lazy(() => import('@/pages/confirmation'));
const OrdersPage = lazy(() => import('@/pages/orders'));
const OrderPage = lazy(() => import('@/pages/order'));
const LoginPage = lazy(() => import('@/pages/login'));
const RegisterPage = lazy(() => import('@/pages/register'));
const AccountPage = lazy(() => import('@/pages/account'));
const NotFoundPage = lazy(() => import('@/pages/not-found'));
const AdminLayout = lazy(() => import('@/pages/admin/layout'));
const AdminOverview = lazy(() => import('@/pages/admin/overview'));
const AdminCategories = lazy(() => import('@/pages/admin/categories'));
const AdminProducts = lazy(() => import('@/pages/admin/products'));
const AdminInventory = lazy(() => import('@/pages/admin/inventory'));
const AdminOrders = lazy(() => import('@/pages/admin/orders'));
const AdminOrder = lazy(() => import('@/pages/admin/order'));
const AdminCustomers = lazy(() => import('@/pages/admin/customers'));
const AdminPayments = lazy(() => import('@/pages/admin/payments'));
const AdminQueues = lazy(() => import('@/pages/admin/queues'));

const page = (el: ReactNode) => <Suspense fallback={<FullPageSpinner />}>{el}</Suspense>;
const auth = (el: ReactNode) => <RequireAuth>{page(el)}</RequireAuth>;

const router = createBrowserRouter([
  {
    element: <StoreLayout />,
    children: [
      { index: true, element: page(<HomePage />) },
      { path: 'products', element: page(<CatalogPage mode="all" />) },
      { path: 'search', element: page(<CatalogPage mode="search" />) },
      { path: 'categories', element: page(<CategoriesPage />) },
      { path: 'categories/:category', element: page(<CatalogPage mode="category" />) },
      { path: 'products/:slug', element: page(<ProductPage />) },
      { path: 'cart', element: auth(<CartPage />) },
      { path: 'wishlist', element: auth(<WishlistPage />) },
      { path: 'checkout', element: auth(<CheckoutPage />) },
      { path: 'orders', element: auth(<OrdersPage />) },
      { path: 'orders/:id', element: auth(<OrderPage />) },
      { path: 'orders/:id/confirmation', element: auth(<ConfirmationPage />) },
      { path: 'account', element: auth(<AccountPage />) },
      { path: 'login', element: page(<LoginPage />) },
      { path: 'register', element: page(<RegisterPage />) },
      {
        path: 'admin',
        element: <RequireAuth admin>{page(<AdminLayout />)}</RequireAuth>,
        children: [
          { index: true, element: page(<AdminOverview />) },
          { path: 'categories', element: page(<AdminCategories />) },
          { path: 'products', element: page(<AdminProducts />) },
          { path: 'inventory', element: page(<AdminInventory />) },
          { path: 'orders', element: page(<AdminOrders />) },
          { path: 'orders/:id', element: page(<AdminOrder />) },
          { path: 'customers', element: page(<AdminCustomers />) },
          { path: 'payments', element: page(<AdminPayments />) },
          { path: 'queues', element: page(<AdminQueues />) },
        ],
      },
      { path: '*', element: page(<NotFoundPage />) },
    ],
  },
]);

export function App() {
  return <RouterProvider router={router} />;
}

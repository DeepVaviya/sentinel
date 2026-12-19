import { Tags } from 'lucide-react';
import { NavLink, Outlet } from 'react-router';
import { Boxes, CreditCard, LayoutDashboard, ListChecks, Package, ShoppingCart, Users } from 'lucide-react';
import { cn } from '@/lib/cn';

const NAV = [
  { to: '/admin', label: 'Overview', icon: LayoutDashboard, end: true },
  { to: '/admin/orders', label: 'Orders', icon: ShoppingCart },
  { to: '/admin/products', label: 'Products', icon: Package },
  { to: '/admin/categories', label: 'Categories', icon: Tags },
  { to: '/admin/inventory', label: 'Inventory', icon: Boxes },
  { to: '/admin/customers', label: 'Customers', icon: Users },
  { to: '/admin/payments', label: 'Payments', icon: CreditCard },
  { to: '/admin/queues', label: 'Background jobs', icon: ListChecks },
];

export default function AdminLayout() {
  return (
    <div className="grid gap-8 lg:grid-cols-[210px_1fr]">
      <aside>
        <p className="mb-3 hidden px-3 text-xs font-medium tracking-[0.14em] text-accent uppercase lg:block">
          Admin
        </p>
        <nav
          aria-label="Admin"
          className="-mx-4 flex gap-1 overflow-x-auto px-4 pb-1 lg:sticky lg:top-24 lg:mx-0 lg:flex-col lg:px-0"
        >
          {NAV.map(({ to, label, icon: Icon, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              className={({ isActive }) =>
                cn(
                  'flex items-center gap-2.5 rounded-xl px-3 py-2 text-sm whitespace-nowrap transition',
                  isActive ? 'bg-surface font-medium text-ink shadow-card' : 'text-ink-2 hover:bg-sand',
                )
              }
            >
              <Icon className="size-4" /> {label}
            </NavLink>
          ))}
        </nav>
      </aside>
      <div className="min-w-0">
        <Outlet />
      </div>
    </div>
  );
}

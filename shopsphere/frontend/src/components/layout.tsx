import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link, NavLink, Navigate, Outlet, useLocation, useNavigate, useSearchParams } from 'react-router';
import { AnimatePresence, motion } from 'motion/react';
import { Heart, LayoutDashboard, LogOut, Menu, Package, Search, ShoppingBag, User, X } from 'lucide-react';
import { toast } from 'sonner';
import { cn } from '@/lib/cn';
import { useCategories } from '@/hooks/catalog';
import { useLogout, useSession } from '@/hooks/session';
import { useCart } from '@/hooks/shop';
import { Spinner } from './ui';

function Logo() {
  return (
    <Link to="/" className="flex items-center gap-2 text-ink" aria-label="ShopSphere home">
      <span className="grid size-8 place-items-center rounded-[10px] bg-ink">
        <span className="size-3.5 rounded-full border-[2.5px] border-paper" />
      </span>
      <span className="font-display text-[26px] leading-none tracking-tight">ShopSphere</span>
    </Link>
  );
}

function SearchBox({ className, onDone }: { className?: string; onDone?: () => void }) {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const location = useLocation();
  // The header remounts this box on navigation (keyed by path), so it starts from the URL each time.
  const [q, setQ] = useState(location.pathname === '/search' ? (params.get('q') ?? '') : '');

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const term = q.trim();
    if (!term) return;
    navigate(`/search?q=${encodeURIComponent(term)}`);
    onDone?.();
  };

  return (
    <form role="search" onSubmit={submit} className={cn('relative', className)}>
      <Search
        className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-subtle"
        aria-hidden
      />
      <input
        type="search"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="Search products, brands, categories"
        aria-label="Search products"
        maxLength={100}
        className="h-10 w-full rounded-full border border-line bg-sand/70 pr-4 pl-10 text-sm text-ink placeholder:text-subtle focus:border-ink/30 focus:bg-surface focus:outline-none focus:ring-4 focus:ring-ink/5"
      />
    </form>
  );
}

function AccountMenu() {
  const { user, isError } = useSession();
  const logout = useLogout();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);

  if (isError && !user)
    return <span className="hidden text-sm text-muted sm:inline">Account unavailable</span>;
  if (!user) {
    return (
      <Link
        to="/login"
        className="hidden h-9 items-center rounded-full px-4 text-sm font-medium text-ink hover:bg-sand sm:inline-flex"
      >
        Sign in
      </Link>
    );
  }

  const item =
    'flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-sm text-ink-2 hover:bg-sand hover:text-ink';
  return (
    <div ref={ref} className="relative hidden sm:block">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-haspopup="menu"
        className="grid size-9 place-items-center rounded-full bg-ink text-[13px] font-semibold text-paper"
        aria-label="Account menu"
      >
        {user.name.slice(0, 1).toUpperCase()}
      </button>
      <AnimatePresence>
        {open ? (
          <motion.div
            role="menu"
            initial={{ opacity: 0, y: -6, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -6, scale: 0.98 }}
            transition={{ duration: 0.15 }}
            className="absolute right-0 mt-2 w-60 rounded-2xl border border-line bg-surface p-1.5 shadow-lift"
            onClick={() => setOpen(false)}
          >
            <div className="px-3 pt-2 pb-2.5">
              <p className="truncate text-sm font-medium text-ink">{user.name}</p>
              <p className="truncate text-xs text-subtle">{user.email}</p>
            </div>
            <div className="my-1 h-px bg-line" />
            {user.role === 'customer' && (
              <>
                <Link role="menuitem" to="/account" className={item}>
                  <User className="size-4" /> Profile & addresses
                </Link>
                <Link role="menuitem" to="/orders" className={item}>
                  <Package className="size-4" /> Orders
                </Link>
              </>
            )}
            {user.role === 'admin' ? (
              <Link role="menuitem" to="/admin" className={item}>
                <LayoutDashboard className="size-4" /> Admin dashboard
              </Link>
            ) : null}
            <div className="my-1 h-px bg-line" />
            <button
              role="menuitem"
              type="button"
              className={item}
              onClick={() =>
                logout.mutate(undefined, {
                  onSuccess: () => {
                    toast('Signed out');
                    navigate('/');
                  },
                })
              }
            >
              <LogOut className="size-4" /> Sign out
            </button>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>
  );
}

function MobileNav({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { user, isError } = useSession();
  const categories = useCategories();
  const logout = useLogout();
  const link = 'block rounded-xl px-3 py-2.5 text-[15px] text-ink hover:bg-sand';
  return (
    <AnimatePresence>
      {open ? (
        <div className="fixed inset-0 z-50 lg:hidden">
          <motion.div
            className="absolute inset-0 bg-ink/30"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
          />
          <motion.nav
            aria-label="Mobile"
            initial={{ x: '-100%' }}
            animate={{ x: 0 }}
            exit={{ x: '-100%' }}
            transition={{ type: 'spring', stiffness: 360, damping: 36 }}
            className="absolute inset-y-0 left-0 flex w-[86%] max-w-sm flex-col overflow-y-auto bg-paper p-5"
          >
            <div className="mb-5 flex items-center justify-between">
              <Logo />
              <button
                type="button"
                onClick={onClose}
                aria-label="Close menu"
                className="rounded-lg p-1.5 hover:bg-sand"
              >
                <X className="size-5" />
              </button>
            </div>
            <SearchBox className="mb-5" onDone={onClose} />
            <div onClick={onClose} className="space-y-0.5">
              <Link to="/products" className={link}>
                Shop all
              </Link>
              <Link to="/categories" className={link}>
                Categories
              </Link>
              <p className="px-3 pt-4 pb-1 text-xs font-medium tracking-wide text-subtle uppercase">Browse</p>
              {(categories.data?.items ?? []).map((c) => (
                <Link
                  key={c.slug}
                  to={`/categories/${c.slug}`}
                  className={cn(link, 'py-2 text-sm text-ink-2')}
                >
                  {c.name}
                </Link>
              ))}
              <p className="px-3 pt-4 pb-1 text-xs font-medium tracking-wide text-subtle uppercase">
                Account
              </p>
              {isError && !user ? (
                <span className={link}>Account unavailable</span>
              ) : user ? (
                <>
                  {user.role === 'customer' && (
                    <>
                      <Link to="/account" className={link}>
                        Profile & addresses
                      </Link>
                      <Link to="/orders" className={link}>
                        Orders
                      </Link>
                      <Link to="/wishlist" className={link}>
                        Wishlist
                      </Link>
                    </>
                  )}
                  {user.role === 'admin' ? (
                    <Link to="/admin" className={link}>
                      Admin dashboard
                    </Link>
                  ) : null}
                  <button
                    type="button"
                    className={cn(link, 'w-full text-left')}
                    onClick={() => logout.mutate()}
                  >
                    Sign out
                  </button>
                </>
              ) : (
                <>
                  <Link to="/login" className={link}>
                    Sign in
                  </Link>
                  <Link to="/register" className={link}>
                    Create account
                  </Link>
                </>
              )}
            </div>
          </motion.nav>
        </div>
      ) : null}
    </AnimatePresence>
  );
}

function Header() {
  const { user } = useSession();
  const cart = useCart();
  const [menu, setMenu] = useState(false);
  const location = useLocation();
  const count = cart.data?.totals.itemCount ?? 0;

  const nav = ({ isActive }: { isActive: boolean }) =>
    cn(
      'rounded-full px-3.5 py-1.5 text-sm transition-colors',
      isActive ? 'bg-sand font-medium text-ink' : 'text-ink-2 hover:text-ink',
    );

  return (
    <header className="sticky top-0 z-40 border-b border-line/80 bg-paper/85 backdrop-blur-xl">
      <div className="mx-auto flex h-16 max-w-7xl items-center gap-3 px-4 sm:px-6 lg:gap-6 lg:px-8">
        <button
          type="button"
          className="-ml-1 rounded-lg p-2 hover:bg-sand lg:hidden"
          onClick={() => setMenu(true)}
          aria-label="Open menu"
        >
          <Menu className="size-5" />
        </button>
        <Logo />
        <nav aria-label="Main" className="hidden items-center gap-1 lg:flex">
          <NavLink to="/products" className={nav}>
            Shop
          </NavLink>
          <NavLink to="/categories" className={nav}>
            Categories
          </NavLink>
          {user?.role === 'customer' ? (
            <NavLink to="/orders" className={nav}>
              Orders
            </NavLink>
          ) : null}
        </nav>
        <SearchBox key={location.pathname} className="ml-auto hidden w-full max-w-sm md:block" />
        <div className="ml-auto flex items-center gap-1 md:ml-0">
          <Link to="/search" className="rounded-full p-2 hover:bg-sand md:hidden" aria-label="Search">
            <Search className="size-5" />
          </Link>
          {user?.role === 'customer' ? (
            <Link
              to="/wishlist"
              className="hidden rounded-full p-2 hover:bg-sand sm:block"
              aria-label="Wishlist"
            >
              <Heart className="size-5" />
            </Link>
          ) : null}
          {user?.role !== 'admin' && (
            <Link
              to="/cart"
              className="relative rounded-full p-2 hover:bg-sand"
              aria-label={`Cart, ${count} items`}
            >
              <ShoppingBag className="size-5" />
              <AnimatePresence>
                {count > 0 ? (
                  <motion.span
                    key={count}
                    initial={{ scale: 0.4, opacity: 0 }}
                    animate={{ scale: 1, opacity: 1 }}
                    exit={{ scale: 0.4, opacity: 0 }}
                    className="tabular absolute -top-0.5 -right-0.5 grid h-[18px] min-w-[18px] place-items-center rounded-full bg-accent px-1 text-[10.5px] font-semibold text-white"
                  >
                    {count > 99 ? '99+' : count}
                  </motion.span>
                ) : null}
              </AnimatePresence>
            </Link>
          )}
          <AccountMenu />
        </div>
      </div>
      <MobileNav open={menu} onClose={() => setMenu(false)} />
    </header>
  );
}

function Footer() {
  const categories = useCategories();
  return (
    <footer className="mt-24 border-t border-line bg-surface">
      <div className="mx-auto grid max-w-7xl gap-10 px-4 py-14 sm:px-6 md:grid-cols-[1.4fr_1fr_1fr] lg:px-8">
        <div>
          <Logo />
          <p className="mt-4 max-w-sm text-sm text-muted">
            A demonstration storefront built as a realistic system to monitor. Products and brands are
            fictional; every payment is simulated and no real money moves.
          </p>
        </div>
        <div>
          <p className="mb-3 text-sm font-medium text-ink">Shop</p>
          <ul className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm text-muted md:grid-cols-1">
            {(categories.data?.items ?? []).slice(0, 6).map((c) => (
              <li key={c.slug}>
                <Link to={`/categories/${c.slug}`} className="hover:text-ink">
                  {c.name}
                </Link>
              </li>
            ))}
          </ul>
        </div>
        <div>
          <p className="mb-3 text-sm font-medium text-ink">Help</p>
          <ul className="space-y-2 text-sm text-muted">
            <li>Free shipping on orders of ₹999 or more</li>
            <li>Cancel confirmed orders before they ship</li>
            <li>Product photos from Unsplash contributors</li>
          </ul>
        </div>
      </div>
      <div className="border-t border-line py-5 text-center text-xs text-subtle">
        ShopSphere demo · Payments are simulated · No real card or UPI details are ever collected
      </div>
    </footer>
  );
}

/** Fades each page in on navigation. */
export function PageTransition({ children }: { children: ReactNode }) {
  const location = useLocation();
  return (
    <motion.div
      key={location.pathname}
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
    >
      {children}
    </motion.div>
  );
}

export function StoreLayout() {
  const location = useLocation();
  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [location.pathname]);
  return (
    <div className="flex min-h-dvh flex-col">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-lg focus:bg-ink focus:px-3 focus:py-2 focus:text-paper"
      >
        Skip to content
      </a>
      <Header />
      <main id="main" className="mx-auto w-full max-w-7xl flex-1 px-4 pt-8 sm:px-6 lg:px-8">
        <PageTransition>
          <Outlet />
        </PageTransition>
      </main>
      <Footer />
    </div>
  );
}

export function FullPageSpinner() {
  return (
    <div className="grid min-h-[50vh] place-items-center">
      <Spinner />
    </div>
  );
}

export function RequireAuth({ children, admin }: { children: ReactNode; admin?: boolean }) {
  const { user, isLoading, isError, unavailable, refetch } = useSession();
  const location = useLocation();
  if (isLoading) return <FullPageSpinner />;
  if (isError)
    return (
      <section className="mx-auto max-w-lg px-6 py-20 text-center" role="alert">
        <h1 className="text-xl font-semibold text-ink">Unable to verify your session</h1>
        <p className="my-4 text-sm text-muted">
          {unavailable
            ? 'Account services are temporarily unavailable. We’ll reconnect automatically.'
            : 'Please try again to continue.'}
        </p>
        <button
          type="button"
          className="rounded-full bg-ink px-5 py-2 text-white"
          onClick={() => void refetch()}
        >
          Try again
        </button>
      </section>
    );
  if (!user)
    return <Navigate to={`/login?next=${encodeURIComponent(location.pathname + location.search)}`} replace />;
  if (!admin && user.role === 'admin') return <Navigate to="/admin" replace />;
  if (admin && user.role !== 'admin') return <Navigate to="/" replace />;
  return <>{children}</>;
}

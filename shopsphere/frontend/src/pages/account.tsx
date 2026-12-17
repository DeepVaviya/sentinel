import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router';
import { Inbox, KeyRound, MapPin, Pencil, Plus, Star, Trash2, User } from 'lucide-react';
import { toast } from 'sonner';
import {
  changePasswordSchema,
  updateProfileSchema,
  type Address,
  type Notification,
  type PublicUser,
} from '@shopsphere/shared';
import { api, ApiError, errorMessage } from '@/lib/api';
import { cn } from '@/lib/cn';
import { formatDate, relativeTime } from '@/lib/format';
import { keys } from '@/lib/query';
import { useAddresses, useAddressMutations } from '@/hooks/addresses';
import { AddressForm, AddressText } from '@/components/address-form';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  Field,
  Input,
  PageHeader,
  Skeleton,
} from '@/components/ui';

const TABS = [
  { id: 'profile', label: 'Profile', icon: User },
  { id: 'addresses', label: 'Addresses', icon: MapPin },
  { id: 'inbox', label: 'Inbox', icon: Inbox },
  { id: 'security', label: 'Password', icon: KeyRound },
] as const;
type Tab = (typeof TABS)[number]['id'];

function issuesToErrors(issues: { path: PropertyKey[]; message: string }[]) {
  const out: Record<string, string> = {};
  for (const i of issues) out[i.path.join('.')] ??= i.message;
  return out;
}

function ProfileTab() {
  const me = useQuery({ queryKey: keys.me, queryFn: () => api<{ user: PublicUser }>('/auth/me') });
  if (me.isError) return <ErrorState error={me.error} onRetry={() => void me.refetch()} />;
  if (!me.data) return <Skeleton className="h-64" />;
  return <ProfileForm user={me.data.user} />;
}

function ProfileForm({ user: u }: { user: PublicUser }) {
  const qc = useQueryClient();
  const [name, setName] = useState(u.name);
  const [phone, setPhone] = useState(u.phone);
  const [errors, setErrors] = useState<Record<string, string>>({});

  const save = useMutation({
    mutationFn: (input: { name?: string; phone?: string }) =>
      api<{ user: PublicUser }>('/auth/profile', { method: 'PATCH', body: input }),
    onSuccess: ({ user }) => {
      qc.setQueryData(keys.me, { user });
      void qc.invalidateQueries({ queryKey: keys.session });
      toast.success('Profile saved');
    },
    onError: (err) => {
      if (err instanceof ApiError && err.status === 400) setErrors(err.fieldErrors());
      else toast.error(errorMessage(err));
    },
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const parsed = updateProfileSchema.safeParse({ name, phone });
    if (!parsed.success) return setErrors(issuesToErrors(parsed.error.issues));
    setErrors({});
    save.mutate(parsed.data);
  };

  return (
    <Card className="p-6">
      <form onSubmit={submit} noValidate className="grid max-w-xl gap-4">
        <Field label="Email" hint="Your sign-in email cannot be changed in this demo.">
          {(p) => <Input {...p} value={u.email} disabled />}
        </Field>
        <Field label="Full name" error={errors.name}>
          {(p) => <Input {...p} autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} />}
        </Field>
        <Field label="Mobile number" error={errors.phone} hint="Optional · 10-digit Indian mobile">
          {(p) => (
            <Input
              {...p}
              inputMode="numeric"
              maxLength={10}
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
            />
          )}
        </Field>
        <div className="flex items-center gap-4">
          <Button type="submit" loading={save.isPending}>
            Save changes
          </Button>
          <span className="text-xs text-subtle">Member since {formatDate(u.createdAt)}</span>
        </div>
      </form>
    </Card>
  );
}

function AddressesTab() {
  const addresses = useAddresses();
  const { create, update, makeDefault, remove } = useAddressMutations();
  const [editing, setEditing] = useState<Address | 'new' | null>(null);

  if (addresses.isError)
    return <ErrorState error={addresses.error} onRetry={() => void addresses.refetch()} />;
  if (!addresses.data) return <Skeleton className="h-48" />;

  if (editing) {
    const mutation = editing === 'new' ? create : update;
    return (
      <Card className="p-6">
        <h2 className="mb-5 font-semibold text-ink">{editing === 'new' ? 'New address' : 'Edit address'}</h2>
        <AddressForm
          initial={editing === 'new' ? undefined : editing}
          submitting={mutation.isPending}
          serverErrors={mutation.error instanceof ApiError ? mutation.error.fieldErrors() : undefined}
          onCancel={() => setEditing(null)}
          onSubmit={(input) => {
            const done = {
              onSuccess: () => {
                setEditing(null);
                toast.success('Address saved');
              },
              onError: (err: unknown) => toast.error(errorMessage(err)),
            };
            if (editing === 'new') create.mutate(input, done);
            else update.mutate({ id: editing.id, input }, done);
          }}
        />
      </Card>
    );
  }

  return (
    <div>
      {addresses.data.items.length ? (
        <div className="grid gap-4 sm:grid-cols-2">
          {addresses.data.items.map((a) => (
            <Card key={a.id} className="flex flex-col p-5">
              <div className="mb-3 flex items-center gap-2">
                <span className="text-xs font-medium tracking-wide text-subtle uppercase">{a.label}</span>
                {a.isDefault ? (
                  <Badge tone="accent" icon={Star}>
                    Default
                  </Badge>
                ) : null}
              </div>
              <AddressText address={a} />
              <div className="mt-4 flex flex-wrap gap-1 border-t border-line pt-3">
                <Button variant="ghost" size="sm" icon={Pencil} onClick={() => setEditing(a)}>
                  Edit
                </Button>
                {!a.isDefault ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    icon={Star}
                    disabled={makeDefault.isPending}
                    onClick={() => makeDefault.mutate(a.id)}
                  >
                    Make default
                  </Button>
                ) : null}
                <Button
                  variant="ghost"
                  size="sm"
                  icon={Trash2}
                  className="text-bad"
                  disabled={remove.isPending}
                  onClick={() => remove.mutate(a.id)}
                >
                  Remove
                </Button>
              </div>
            </Card>
          ))}
        </div>
      ) : (
        <EmptyState icon={MapPin} title="No saved addresses" description="Add one now or during checkout." />
      )}
      <Button variant="secondary" icon={Plus} className="mt-5" onClick={() => setEditing('new')}>
        Add address
      </Button>
    </div>
  );
}

function InboxTab() {
  const qc = useQueryClient();
  const inbox = useQuery({
    queryKey: keys.notifications,
    queryFn: () => api<{ items: Notification[]; unread: number }>('/notifications'),
    refetchInterval: 15_000,
  });
  const [open, setOpen] = useState<string | null>(null);
  const markRead = useMutation({
    mutationFn: (id: string) => api(`/notifications/${id}/read`, { method: 'POST' }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: keys.notifications }),
  });
  const markAll = useMutation({
    mutationFn: () => api('/notifications/read-all', { method: 'POST' }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: keys.notifications }),
  });

  if (inbox.isError) return <ErrorState error={inbox.error} onRetry={() => void inbox.refetch()} />;
  if (!inbox.data) return <Skeleton className="h-64" />;
  if (!inbox.data.items.length) {
    return (
      <EmptyState
        icon={Inbox}
        title="No messages yet"
        description="Order emails are simulated and delivered here by the background workers."
      />
    );
  }
  return (
    <div>
      <div className="mb-4 flex items-center justify-between gap-3">
        <p className="text-sm text-muted">Simulated emails · {inbox.data.unread} unread</p>
        {inbox.data.unread ? (
          <Button variant="ghost" size="sm" loading={markAll.isPending} onClick={() => markAll.mutate()}>
            Mark all as read
          </Button>
        ) : null}
      </div>
      <Card className="divide-y divide-line overflow-hidden">
        {inbox.data.items.map((n) => {
          const expanded = open === n.id;
          return (
            <div key={n.id}>
              <button
                type="button"
                aria-expanded={expanded}
                onClick={() => {
                  setOpen(expanded ? null : n.id);
                  if (!n.read) markRead.mutate(n.id);
                }}
                className="flex w-full items-start gap-3 px-5 py-4 text-left hover:bg-sand/50"
              >
                <span
                  className={cn('mt-2 size-2 shrink-0 rounded-full', n.read ? 'bg-transparent' : 'bg-accent')}
                  aria-label={n.read ? undefined : 'Unread'}
                />
                <span className="min-w-0 flex-1">
                  <span
                    className={cn('block truncate text-sm', n.read ? 'text-ink-2' : 'font-semibold text-ink')}
                  >
                    {n.subject}
                  </span>
                  <span className="text-xs text-subtle">{relativeTime(n.deliveredAt)}</span>
                </span>
              </button>
              {expanded ? (
                <div className="px-10 pb-5 text-sm whitespace-pre-line text-ink-2">
                  {n.body}
                  {n.orderId ? (
                    <Link
                      to={`/orders/${n.orderId}`}
                      className="mt-3 block font-medium text-accent hover:underline"
                    >
                      View order
                    </Link>
                  ) : null}
                </div>
              ) : null}
            </div>
          );
        })}
      </Card>
    </div>
  );
}

function SecurityTab() {
  const [form, setForm] = useState({ currentPassword: '', newPassword: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const change = useMutation({
    mutationFn: (input: typeof form) =>
      api<{ ok: boolean; revokedSessions: number }>('/auth/password', { method: 'POST', body: input }),
    onSuccess: (r) => {
      setForm({ currentPassword: '', newPassword: '' });
      toast.success('Password changed', {
        description: r.revokedSessions ? `Signed out ${r.revokedSessions} other session(s).` : undefined,
      });
    },
    onError: (err) => {
      if (err instanceof ApiError && err.code === 'WRONG_PASSWORD')
        setErrors({ currentPassword: err.message });
      else if (err instanceof ApiError && err.status === 400) setErrors(err.fieldErrors());
      else toast.error(errorMessage(err));
    },
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const parsed = changePasswordSchema.safeParse(form);
    if (!parsed.success) return setErrors(issuesToErrors(parsed.error.issues));
    setErrors({});
    change.mutate(parsed.data);
  };
  return (
    <Card className="p-6">
      <form onSubmit={submit} noValidate className="grid max-w-md gap-4">
        <Field label="Current password" error={errors.currentPassword}>
          {(p) => (
            <Input
              {...p}
              type="password"
              autoComplete="current-password"
              value={form.currentPassword}
              onChange={(e) => setForm((f) => ({ ...f, currentPassword: e.target.value }))}
            />
          )}
        </Field>
        <Field
          label="New password"
          error={errors.newPassword}
          hint="At least 8 characters with a letter and a number"
        >
          {(p) => (
            <Input
              {...p}
              type="password"
              autoComplete="new-password"
              value={form.newPassword}
              onChange={(e) => setForm((f) => ({ ...f, newPassword: e.target.value }))}
            />
          )}
        </Field>
        <p className="text-xs text-subtle">Changing your password signs out your other devices.</p>
        <div>
          <Button type="submit" loading={change.isPending}>
            Change password
          </Button>
        </div>
      </form>
    </Card>
  );
}

export default function AccountPage() {
  const [params, setParams] = useSearchParams();
  const tab: Tab = TABS.some((t) => t.id === params.get('tab')) ? (params.get('tab') as Tab) : 'profile';
  return (
    <div>
      <PageHeader title="Your account" />
      <div className="grid gap-8 md:grid-cols-[200px_1fr]">
        <nav aria-label="Account sections" className="flex gap-1 overflow-x-auto md:flex-col">
          {TABS.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => setParams(id === 'profile' ? {} : { tab: id })}
              aria-current={tab === id ? 'page' : undefined}
              className={cn(
                'flex items-center gap-2.5 rounded-xl px-3.5 py-2.5 text-sm whitespace-nowrap transition',
                tab === id ? 'bg-surface font-medium text-ink shadow-card' : 'text-ink-2 hover:bg-sand',
              )}
            >
              <Icon className="size-4" /> {label}
            </button>
          ))}
        </nav>
        <div>
          {tab === 'profile' ? <ProfileTab /> : null}
          {tab === 'addresses' ? <AddressesTab /> : null}
          {tab === 'inbox' ? <InboxTab /> : null}
          {tab === 'security' ? <SecurityTab /> : null}
        </div>
      </div>
    </div>
  );
}

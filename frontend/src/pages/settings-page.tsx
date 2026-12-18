import { useEffect } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Check, KeyRound, LogOut, ShieldCheck, User, X } from 'lucide-react';
import { toast } from 'sonner';
import type { z } from 'zod';
import {
  PERMISSIONS,
  ROLES,
  can,
  changePasswordSchema,
  updateProfileSchema,
  type Permission,
} from '@sentinel/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { Field, Input } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { useLogout, useSession } from '@/hooks/use-session';
import { ApiError, errorMessage } from '@/services/api';
import { endpoints, queryKeys } from '@/services/endpoints';
import { formatDateTime } from '@/utils/format';
import { cn } from '@/utils/cn';

const PERMISSION_LABELS: Record<Permission, string> = {
  'project:read': 'View projects, metrics and incidents',
  'project:create': 'Create projects',
  'project:update': 'Edit projects',
  'project:delete': 'Delete projects',
  'incident:read': 'Read incidents',
  'incident:acknowledge': 'Acknowledge incidents',
  'simulation:control': 'Start and stop simulations',
  'recovery:approve': 'Approve simulated recovery',
  'integration:read': 'View SDK ingestion keys (masked)',
  'integration:manage': 'Create, rotate and revoke ingestion keys',
};

function ProfileForm() {
  const { data: session } = useSession();
  const qc = useQueryClient();
  const form = useForm<z.input<typeof updateProfileSchema>, unknown, z.output<typeof updateProfileSchema>>({
    resolver: zodResolver(updateProfileSchema),
    defaultValues: { name: session?.user.name ?? '' },
  });
  useEffect(() => form.reset({ name: session?.user.name ?? '' }), [session?.user.name, form]);
  const save = useMutation({
    mutationFn: endpoints.updateProfile,
    onSuccess: (s) => {
      qc.setQueryData(queryKeys.session, s);
      toast.success('Profile updated');
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <form onSubmit={form.handleSubmit((v) => save.mutate(v))} className="space-y-4" noValidate>
      <Field id="profile-name" label="Name" error={form.formState.errors.name?.message}>
        <Input
          id="profile-name"
          autoComplete="name"
          aria-invalid={!!form.formState.errors.name}
          {...form.register('name')}
        />
      </Field>
      <Field id="profile-email" label="Email" hint="Email changes are not supported in this version.">
        <Input id="profile-email" value={session?.user.email ?? ''} readOnly disabled />
      </Field>
      <div className="flex justify-end">
        <Button type="submit" variant="primary" loading={save.isPending} disabled={!form.formState.isDirty}>
          Save profile
        </Button>
      </div>
    </form>
  );
}

function PasswordForm() {
  const form = useForm<z.input<typeof changePasswordSchema>, unknown, z.output<typeof changePasswordSchema>>({
    resolver: zodResolver(changePasswordSchema),
    defaultValues: { currentPassword: '', newPassword: '' },
  });
  const change = useMutation({
    mutationFn: endpoints.changePassword,
    onSuccess: (r) => {
      form.reset();
      toast.success('Password changed', {
        description: r.revokedSessions ? `${r.revokedSessions} other session(s) were signed out.` : undefined,
      });
    },
    onError: (e) => {
      if (e instanceof ApiError) {
        Object.entries(e.fieldErrors()).forEach(([k, message]) =>
          form.setError(k as 'currentPassword' | 'newPassword', { message }),
        );
      }
      toast.error(errorMessage(e));
    },
  });
  const { errors } = form.formState;
  return (
    <form onSubmit={form.handleSubmit((v) => change.mutate(v))} className="space-y-4" noValidate>
      <Field id="current-password" label="Current password" error={errors.currentPassword?.message}>
        <Input
          id="current-password"
          type="password"
          autoComplete="current-password"
          aria-invalid={!!errors.currentPassword}
          {...form.register('currentPassword')}
        />
      </Field>
      <Field
        id="new-password"
        label="New password"
        error={errors.newPassword?.message}
        hint="At least 10 characters with a letter and a number."
      >
        <Input
          id="new-password"
          type="password"
          autoComplete="new-password"
          aria-invalid={!!errors.newPassword}
          {...form.register('newPassword')}
        />
      </Field>
      <div className="flex justify-end">
        <Button type="submit" variant="primary" loading={change.isPending}>
          Change password
        </Button>
      </div>
    </form>
  );
}

export default function SettingsPage() {
  const { data: session } = useSession();
  const logout = useLogout();
  if (!session) return null;
  const activeOrg = session.memberships.find((m) => m.organizationId === session.activeOrganizationId);

  return (
    <>
      <PageHeader
        title="Settings"
        description="Your profile, password, session and role in the current organization."
      />
      <div className="grid gap-4 xl:grid-cols-2">
        <Card>
          <CardHeader icon={<User />} title="Profile" />
          <CardContent>
            <ProfileForm />
          </CardContent>
        </Card>
        <Card>
          <CardHeader
            icon={<KeyRound />}
            title="Password"
            description="Changing it signs out your other sessions."
          />
          <CardContent>
            <PasswordForm />
          </CardContent>
        </Card>
        <Card>
          <CardHeader icon={<ShieldCheck />} title="Session" />
          <CardContent className="space-y-4">
            <dl className="divide-y divide-border/60 text-[13px]">
              <div className="flex justify-between py-2 first:pt-0">
                <dt className="text-muted">Organization</dt>
                <dd>{activeOrg?.organizationName ?? '—'}</dd>
              </div>
              <div className="flex justify-between py-2">
                <dt className="text-muted">Role</dt>
                <dd>
                  <Badge tone="info" mono>
                    {session.role ?? 'none'}
                  </Badge>
                </dd>
              </div>
              <div className="flex justify-between py-2">
                <dt className="text-muted">Session expires</dt>
                <dd className="font-mono text-[12px]">{formatDateTime(session.expiresAt)}</dd>
              </div>
              <div className="flex justify-between py-2">
                <dt className="text-muted">Storage</dt>
                <dd className="text-right text-[12px] text-muted">
                  HttpOnly cookie, not readable by scripts
                </dd>
              </div>
            </dl>
            <Button variant="danger" onClick={() => logout.mutate()} loading={logout.isPending}>
              <LogOut className="size-4" /> Sign out of this device
            </Button>
          </CardContent>
        </Card>
        <Card>
          <CardHeader title="Role permissions" description="Enforced by the API on every request" />
          <CardContent>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[440px] text-[12.5px]">
                <thead className="font-mono text-[10.5px] tracking-wider text-subtle uppercase">
                  <tr className="border-b border-border">
                    <th scope="col" className="py-2 text-left font-medium">
                      Permission
                    </th>
                    {ROLES.map((r) => (
                      <th
                        key={r}
                        scope="col"
                        className={cn('py-2 text-center font-medium', r === session.role && 'text-accent')}
                      >
                        {r}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/60">
                  {(Object.keys(PERMISSIONS) as Permission[]).map((p) => (
                    <tr key={p}>
                      <td className="py-2 text-muted">{PERMISSION_LABELS[p]}</td>
                      {ROLES.map((r) => (
                        <td
                          key={r}
                          className={cn('py-2 text-center', r === session.role && 'bg-accent/[0.04]')}
                        >
                          {can(r, p) ? (
                            <Check className="mx-auto size-3.5 text-accent" aria-label="allowed" />
                          ) : (
                            <X className="mx-auto size-3.5 text-subtle" aria-label="not allowed" />
                          )}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      </div>
    </>
  );
}

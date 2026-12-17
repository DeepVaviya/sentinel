import { useState, type FormEvent, type ReactNode } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router';
import { motion } from 'motion/react';
import { toast } from 'sonner';
import { registerSchema } from '@shopsphere/shared';
import { ApiError, errorMessage, safeNext } from '@/lib/api';
import { useRegister, useSession } from '@/hooks/session';
import { Button, Card, Field, Input } from '@/components/ui';

export function AuthShell({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle: string;
  children: ReactNode;
}) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      className="mx-auto max-w-md py-6"
    >
      <h1 className="text-center font-display text-4xl text-ink sm:text-5xl">{title}</h1>
      <p className="mt-2 mb-8 text-center text-muted">{subtitle}</p>
      <Card className="p-6 sm:p-8">{children}</Card>
    </motion.div>
  );
}

export default function RegisterPage() {
  const { user } = useSession();
  const register = useRegister();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const next = safeNext(params.get('next'));
  const [form, setForm] = useState({ name: '', email: '', password: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});

  if (user && !register.isPending) return <Navigate to={next} replace />;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const parsed = registerSchema.safeParse(form);
    if (!parsed.success) {
      const out: Record<string, string> = {};
      for (const i of parsed.error.issues) out[i.path.join('.')] ??= i.message;
      setErrors(out);
      return;
    }
    setErrors({});
    register.mutate(parsed.data, {
      onSuccess: () => {
        toast.success('Account created');
        navigate(next, { replace: true });
      },
      onError: (err) => {
        if (err instanceof ApiError && err.status === 400) setErrors(err.fieldErrors());
        if (err instanceof ApiError && err.code === 'EMAIL_TAKEN') setErrors({ email: err.message });
      },
    });
  };
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));
  const showBanner =
    register.isError &&
    !(
      register.error instanceof ApiError &&
      (register.error.status === 400 || register.error.code === 'EMAIL_TAKEN')
    );

  return (
    <AuthShell title="Create your account" subtitle="Save a cart, track orders and keep a wishlist.">
      <form onSubmit={submit} noValidate className="space-y-4">
        {showBanner ? (
          <p role="alert" className="rounded-xl bg-bad-soft px-4 py-3 text-sm text-bad">
            {errorMessage(register.error)}
          </p>
        ) : null}
        <Field label="Full name" error={errors.name}>
          {(p) => <Input {...p} autoComplete="name" value={form.name} onChange={set('name')} />}
        </Field>
        <Field label="Email" error={errors.email}>
          {(p) => (
            <Input {...p} type="email" autoComplete="email" value={form.email} onChange={set('email')} />
          )}
        </Field>
        <Field
          label="Password"
          error={errors.password}
          hint="At least 8 characters with a letter and a number"
        >
          {(p) => (
            <Input
              {...p}
              type="password"
              autoComplete="new-password"
              value={form.password}
              onChange={set('password')}
            />
          )}
        </Field>
        <Button type="submit" size="lg" className="w-full" loading={register.isPending}>
          Create account
        </Button>
      </form>
      <p className="mt-6 text-center text-sm text-muted">
        Already have an account?{' '}
        <Link
          to={`/login${next !== '/' ? `?next=${encodeURIComponent(next)}` : ''}`}
          className="font-medium text-ink underline underline-offset-4"
        >
          Sign in
        </Link>
      </p>
    </AuthShell>
  );
}

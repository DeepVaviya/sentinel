import { useState, type FormEvent } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router';
import { toast } from 'sonner';
import { loginSchema } from '@shopsphere/shared';
import { ApiError, errorMessage, safeNext } from '@/lib/api';
import { useLogin, useSession } from '@/hooks/session';
import { AuthShell } from './register';
import { Button, Field, Input } from '@/components/ui';

export default function LoginPage() {
  const { user } = useSession();
  const login = useLogin();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const next = safeNext(params.get('next'));
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});

  if (user && !login.isPending) return <Navigate to={user.role === 'admin' ? '/admin' : next} replace />;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const parsed = loginSchema.safeParse({ email, password });
    if (!parsed.success) {
      const out: Record<string, string> = {};
      for (const i of parsed.error.issues) out[i.path.join('.')] ??= i.message;
      setErrors(out);
      return;
    }
    setErrors({});
    login.mutate(parsed.data, {
      onSuccess: ({ user: u }) => {
        toast.success(`Welcome back, ${u.name.split(' ')[0]}`);
        navigate(u.role === 'admin' ? '/admin' : next, { replace: true });
      },
      onError: (err) => {
        if (err instanceof ApiError && err.status === 400) setErrors(err.fieldErrors());
      },
    });
  };

  return (
    <AuthShell title="Welcome back" subtitle="Sign in to see your cart, orders and wishlist.">
      <form onSubmit={submit} noValidate className="space-y-4">
        {login.isError && !(login.error instanceof ApiError && login.error.status === 400) ? (
          <p role="alert" className="rounded-xl bg-bad-soft px-4 py-3 text-sm text-bad">
            {errorMessage(login.error)}
          </p>
        ) : null}
        <Field label="Email" error={errors.email}>
          {(p) => (
            <Input
              {...p}
              type="email"
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          )}
        </Field>
        <Field label="Password" error={errors.password}>
          {(p) => (
            <Input
              {...p}
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          )}
        </Field>
        <Button type="submit" size="lg" className="w-full" loading={login.isPending}>
          Sign in
        </Button>
      </form>
      <p className="mt-6 text-center text-sm text-muted">
        New to ShopSphere?{' '}
        <Link
          to={`/register${next !== '/' ? `?next=${encodeURIComponent(next)}` : ''}`}
          className="font-medium text-ink underline underline-offset-4"
        >
          Create an account
        </Link>
      </p>
      <p className="mt-3 text-center text-xs text-subtle">
        Demo account passwords are printed by npm run shop:seed and saved to shopsphere/.demo-credentials.
      </p>
    </AuthShell>
  );
}
